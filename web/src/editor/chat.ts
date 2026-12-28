// A conversa escrita com o Draw (#561): as falas, o pedido em curso, a mudança aplicada e o "desfaz". Vive enquanto o desenho
// está aberto e não é guardada em lugar nenhum. Sem React nem canvas: o motor e o servidor entram por parâmetro, e os testes
// rodam isto no Node.

import { chatErrorText, plainName, previewLines, type AiFailure } from "../ai.ts";
import { citeSelection } from "../dsl/cite.ts";
import { metaOf, readDoc } from "../dsl/decompile.ts";
import { codeFromScene, compileDiagram, drawParsed, parseCode, printDsl, type Diagram, type DrawTarget, type ModelElement, type Preview, type SceneElement } from "../dsl/index.ts";
import { keepHand } from "../dsl/keepHand.ts";
import { rebaseOps, revertDiagram } from "../dsl/merge.ts";
import { emptyDiagram, type Shape } from "../dsl/model.ts";
import { iconWord, shapeWord } from "../dsl/vocab.ts";
import { recordChange, snapshot, undoPlan, wasRedrawn, type ChatChange } from "./chatUndo.ts";

/** Uma coisa que a resposta faz no desenho, como o servidor a mediu: o de antes contra o de depois. */
export interface Effect {
  action: "remove" | "change" | "add";
  /** `order`: a ordem das mensagens de uma sequência. */
  kind: "node" | "group" | "edge" | "note" | "order";
  text: string;
  /** Em "change": o campo, e o valor de antes e o novo; vazio é não ter nenhum. */
  field?: "label" | "caption" | "role" | "icon" | "shape" | "group" | "line";
  from?: string;
  to?: string;
}

export interface ChatAnswer {
  say: string;
  undo?: boolean;
  created?: boolean;
  dsl?: string;
  ops?: unknown[];
  preview?: Preview;
  /** Tudo o que a resposta faz, quando nem tudo é o que a fala diz: a pessoa confere antes. */
  confirm?: Effect[];
}

export interface ChatRequest {
  message: string;
  dsl: string;
  selection: { nodes: string[]; groups: string[]; edges: number[]; loose: number };
  turns: { who: "person" | "draw"; text: string }[];
}

/** A parte do motor que a conversa usa. */
export interface ChatEngine extends DrawTarget {
  appState(): { selectedElementIds: Record<string, unknown> };
  select(ids: string[]): void;
  patchElements(patches: ReadonlyMap<string, Record<string, unknown>>, files: never[], rebind?: readonly string[]): void;
}

export interface ChatEntry {
  id: number;
  who: "person" | "draw";
  text: string;
  /** Aviso de que algo não deu certo. */
  failed?: boolean;
  /** O que mudou no desenho, uma linha por item. */
  lines?: string[];
  /** A mudança desta fala foi desfeita. */
  undone?: boolean;
  /** À espera de a pessoa dizer se aplica: a resposta tira ou muda o que ela não pediu. */
  asks?: boolean;
}

export interface ChatState {
  entries: readonly ChatEntry[];
  busy: boolean;
  /** Elementos que a última mudança trouxe: a tela os destaca. */
  marks: readonly string[];
  /** A fala cuja mudança "Desfazer" volta. */
  last: number | null;
}

export interface ChatDeps {
  engine: () => ChatEngine | null;
  ask: (body: ChatRequest) => Promise<ChatAnswer>;
  /** Busca as figuras do time que o código cita. */
  prepare?: (icons: (string | undefined)[]) => Promise<void>;
  /** Faz a troca dos elementos com a transição da tela. */
  motion?: (change: () => void) => void;
  /** O desenho mudou por uma fala. */
  onChanged?: (info: { created: boolean; marks: readonly string[] }) => void;
}

/** As falas que vão no pedido: o servidor corta de novo pelo próprio teto. */
const TURNS = 12;
const TURN_TEXT = 400;
/** Quantas vezes a mudança é refeita sobre o desenho novo antes de desistir. */
const TRIES = 4;

const CHANGED = "O desenho mudou enquanto a IA respondia, e a resposta não vale para ele. Nada foi aplicado: mande de novo.";
const REFUSED = "Não foi possível aplicar a resposta da IA. O desenho não mudou: escreva de outro jeito.";
const NOTHING = "Não há mudança desta conversa para desfazer.";
const ALREADY = "A última mudança da conversa já não está no desenho. Nada mudou agora.";
const OTHER_KIND = "Depois desta fala o desenho virou outro tipo de diagrama, e ela não se desfaz nele. Nada mudou.";

/**
 * "Desfaz", sozinho ou no começo da frase ("Desfaz. Agora agrupa…"): é da tela, sem IA. "Desfaz a ligação entre A e B" é um
 * pedido como outro qualquer.
 */
const UNDO = /^\s*(?:desfaz|desfa[çc]a|desfazer|undo)(?:\s+(?:isso|isto|essa|esta|a\s+[úu]ltima(?:\s+mudan[çc]a)?))?\s*(?:$|[.!;,…]+\s*|\s+e\s+)/iu;

export const readUndo = (message: string): { undo: boolean; rest: string } => {
  const found = UNDO.exec(message);
  return found ? { undo: true, rest: message.slice(found[0].length).trim() } : { undo: false, rest: message.trim() };
};

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

const createdText = (d: Diagram) =>
  `Desenhei ${plural(d.nodes.length, "nó", "nós")}${d.edges.length ? ` e ${plural(d.edges.length, "ligação", "ligações")}` : ""}. Diga o que mudar.`;

const KINDS = { node: "nó", group: "grupo", edge: "ligação", note: "nota" } as const;
const FIELDS = { label: "nome", caption: "legenda", role: "papel", icon: "ícone", shape: "forma", group: "grupo", line: "linha" } as const;
/** Os papéis com o acento que o código não tem. */
const ROLES: Record<string, string> = { servico: "serviço", seguranca: "segurança" };

/** Tudo o que a resposta faz, uma linha por item: "Nó “Pix”: papel, de serviço para externo". */
export const effectLines = (list: readonly Effect[]): string[] =>
  list.map(({ action, kind, text, field, from = "", to = "" }) => {
    if (kind === "order") return "Mudar a ordem das mensagens";
    const name = `“${plainName(text)}”`;
    if (action !== "change" || !field) return `${{ remove: "Tirar", add: "Acrescentar", change: "Mudar" }[action]} ${kind === "edge" || kind === "note" ? "a" : "o"} ${KINDS[kind]} ${name}`;
    const value = (v: string) => {
      if (!v) return "nenhum";
      if (field === "role") return ROLES[v] ?? v;
      if (field === "shape") return shapeWord(v as Shape, "pt");
      if (field === "icon") return iconWord(v, "pt");
      return field === "line" ? v : `“${plainName(v)}”`;
    };
    return `${kind === "node" ? "Nó" : kind === "group" ? "Grupo" : "Ligação"} ${name}: ${FIELDS[field]}, de ${value(from)} para ${value(to)}`;
  });

/** Os elementos do que a mudança trouxe: os nós, grupos e ligações novos; sem nenhum, os que mudaram. */
export const marksOf = (preview: Preview, elements: readonly SceneElement[]): string[] => {
  const items = preview.added.length ? preview.added : preview.changed;
  const nodes = new Set(items.filter((i) => i.kind === "node").map((i) => i.id));
  const groups = new Set(items.filter((i) => i.kind === "group").map((i) => i.text));
  const edges = new Set(items.filter((i) => i.kind === "edge").map((i) => i.id));
  return elements.flatMap((el) => {
    const m = el.isDeleted ? null : metaOf(el);
    const hit = m?.k === "node" ? nodes.has(m.id) : m?.k === "group" ? groups.has(m.name) : m?.k === "edge" || m?.k === "msg" ? edges.has(`${m.from} → ${m.to}`) : false;
    return hit ? [el.id] : [];
  });
};

export class Conversation {
  private state: ChatState = { entries: [], busy: false, marks: [], last: null };
  private listeners = new Set<() => void>();
  private changes: { entry: number; change: ChatChange }[] = [];
  private pending: { entry: number; asked: string; answer: ChatAnswer } | null = null;
  private ids = 0;
  /** O que o último código desenha, sem nada da mão: poupa um layout na fala seguinte. */
  private drawn: { code: string; elements: readonly ModelElement[] } | null = null;
  /** O pedido em curso; outro valor quer dizer que a pessoa desistiu dele. */
  private run = 0;

  private deps: ChatDeps;

  constructor(deps: ChatDeps) {
    this.deps = deps;
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };
  get = () => this.state;

  private set(patch: Partial<ChatState>) {
    this.state = { ...this.state, ...patch };
    for (const l of this.listeners) l();
  }
  private add(entry: Omit<ChatEntry, "id">): number {
    const id = ++this.ids;
    this.set({ entries: [...this.state.entries, { ...entry, id }] });
    return id;
  }
  private edit(id: number, patch: Partial<ChatEntry>) {
    this.set({ entries: this.state.entries.map((e) => (e.id === id ? { ...e, ...patch } : e)) });
  }
  private fail(text: string) {
    this.add({ who: "draw", text, failed: true });
    return false;
  }

  /** Desiste do pedido em curso: a resposta que chegar não entra no desenho. */
  stop(text = "Parei. O desenho não mudou.") {
    if (!this.state.busy) return;
    this.run++;
    this.set({ busy: false });
    this.add({ who: "draw", text });
  }

  /** O painel fechou: o pedido em curso é deixado, e o destaque some. As falas ficam enquanto o desenho está aberto. */
  close() {
    this.stop("O painel foi fechado antes da resposta. O desenho não mudou.");
    this.set({ marks: [] });
  }

  /** `false`: a fala não teve efeito, e a tela a devolve ao campo. */
  async send(message: string): Promise<boolean> {
    if (this.state.busy || !message.trim()) return false;
    this.decline();
    const { undo, rest } = readUndo(message);
    // As falas de antes desta: ela vai no próprio pedido.
    const turns = this.turns();
    this.add({ who: "person", text: message.trim() });
    if (!undo) return this.request(rest, turns);
    const run = this.begin();
    const undone = await this.undoLast(() => run === this.run);
    if (run !== this.run) return true;
    this.set({ busy: false });
    return undone && rest ? this.request(rest, turns) : undone;
  }

  private begin() {
    this.set({ busy: true, marks: [] });
    return ++this.run;
  }

  private turns(): ChatRequest["turns"] {
    return this.state.entries
      .filter((e) => !e.failed)
      .slice(-TURNS)
      .map((e) => {
        const did = e.undone ? " (desfeito depois)" : e.lines?.length ? ` (${e.lines.join("; ")})` : "";
        return { who: e.who, text: `${e.text}${did}`.slice(0, TURN_TEXT) };
      });
  }

  private async request(message: string, turns: ChatRequest["turns"]): Promise<boolean> {
    const engine = this.deps.engine();
    if (!engine) return this.fail("O desenho ainda está abrindo. Tente de novo em instantes.");
    const run = this.begin();
    const elements = engine.elements();
    const asked = codeFromScene(elements) ?? "";
    const cited = citeSelection(elements, new Set(Object.keys(engine.appState().selectedElementIds)));
    const selection = { nodes: cited.nodes.map((n) => n.id), groups: cited.groups.map((g) => g.key), edges: cited.edges.map((e) => e.at), loose: cited.loose };
    let answer: ChatAnswer;
    try {
      answer = await this.deps.ask({ message, dsl: asked, selection, turns });
    } catch (e) {
      if (run !== this.run) return true;
      this.set({ busy: false });
      return this.fail(chatErrorText(e as AiFailure));
    }
    if (run !== this.run) return true;
    const ok = await this.take(asked, answer, () => run === this.run);
    if (run === this.run) this.set({ busy: false });
    return ok;
  }

  private async take(asked: string, answer: ChatAnswer, alive: () => boolean): Promise<boolean> {
    if (answer.undo) return this.undoLast(alive);
    if (!answer.dsl) {
      this.add({ who: "draw", text: answer.say });
      return true;
    }
    if (answer.confirm?.length) {
      const entry = this.add({ who: "draw", text: "A resposta faz tudo isto, e não é só o que a sua fala diz. Nada mudou ainda.", lines: effectLines(answer.confirm), asks: true });
      this.pending = { entry, asked, answer };
      return true;
    }
    return this.apply(asked, answer, alive);
  }

  /** A resposta de "Aplicar assim mesmo?". */
  async answer(yes: boolean): Promise<void> {
    const p = this.pending;
    if (!p || this.state.busy) return;
    if (!yes) return this.decline();
    this.pending = null;
    this.edit(p.entry, { asks: false });
    const run = this.begin();
    await this.apply(p.asked, p.answer, () => run === this.run);
    if (run === this.run) this.set({ busy: false });
  }

  private decline() {
    if (!this.pending) return;
    this.edit(this.pending.entry, { asks: false, text: "Não apliquei. O desenho não mudou." });
    this.pending = null;
  }

  /** Põe a resposta no desenho de agora, conferida sobre ele: as operações da IA valem para o que ela viu. */
  private async apply(asked: string, answer: ChatAnswer, alive: () => boolean): Promise<boolean> {
    let preview: Preview | undefined;
    let made: Diagram | undefined;
    const done = await this.redraw(alive, (now) => {
      if (answer.created) {
        // Do que a IA escreveu entra o diagrama: comentário dela no código não vai para o desenho.
        if (now !== null) return CHANGED;
        const read = parseCode(answer.dsl!);
        made = read.diagram;
        return read.errors.length ? REFUSED : read.diagram;
      }
      if (now === null) return CHANGED;
      const next = rebaseOps(parseCode(asked).diagram, parseCode(now).diagram, { ops: answer.ops });
      if (!next.ok) return next.why === "changed" ? CHANGED : REFUSED;
      preview = next.preview;
      return next.diagram;
    });
    if (!alive()) return true;
    if (typeof done === "string") return this.fail(done);
    const marks = made ? [] : marksOf(preview!, this.deps.engine()!.elements());
    const entry = this.add({
      who: "draw",
      text: made ? createdText(made) : answer.say || "Pronto.",
      lines: made ? undefined : previewLines(preview!).map((l) => `${l.sign} ${l.text}`),
    });
    this.changes.push({ entry, change: done });
    this.set({ marks, last: entry });
    this.deps.onChanged?.({ created: !!made, marks });
    return true;
  }

  /**
   * Troca o diagrama pelo que `next` calcula a partir do código de agora. O layout leva um tempo: se alguém muda o desenho
   * nesse meio, a conta é refeita sobre o novo, em vez de passar por cima dele. Um texto é por que não deu.
   */
  private async redraw(alive: () => boolean, next: (now: string | null) => Diagram | string): Promise<ChatChange | string> {
    const engine = this.deps.engine();
    if (!engine) return REFUSED;
    for (let i = 0; i < TRIES; i++) {
      const now = codeFromScene(engine.elements());
      const wanted = next(now);
      if (typeof wanted === "string") return wanted;
      const code = printDsl(wanted);
      const read = parseCode(code);
      if (read.errors.length) return `Assim o diagrama passa do que o Draw desenha. Nada mudou: ${read.errors[0].message}`;
      // A paleta escolhida no painel mora no desenho, não no código.
      const palette = readDoc(engine.elements())?.doc.style.palette;
      if (palette) read.diagram.style.palette = palette;
      const here = now === null ? null : parseCode(now).diagram;
      if (here && palette) here.style.palette = palette;
      let change: ChatChange | undefined;
      let base: readonly ModelElement[] = [];
      const target: DrawTarget = {
        elements: () => engine.elements(),
        applyDiagram: (fresh, files, remove) => {
          this.drawn = { code, elements: fresh as readonly ModelElement[] };
          // Link, cor, cadeado… que alguém pôs à mão não estão no código, e a fala não os pediu de volta.
          const model = here ? keepHand(engine.elements(), here, base, read.diagram, fresh as readonly ModelElement[]) : fresh;
          const ids = new Set([...remove, ...model.map((el) => (el as { id: string }).id)]);
          const before = snapshot(engine.elements(), ids);
          const selected = Object.keys(engine.appState().selectedElementIds);
          const swap = () => engine.applyDiagram(model, files, remove);
          if (this.deps.motion) this.deps.motion(swap);
          else swap();
          change = recordChange(before, snapshot(engine.elements(), ids), now, code);
          // "Este" continua valendo na próxima fala.
          const live = new Set(engine.elements().filter((el) => !el.isDeleted).map((el) => el.id));
          if (selected.some((id) => live.has(id))) engine.select(selected.filter((id) => live.has(id)));
        },
      };
      try {
        if (here && now) base = this.drawn?.code === now ? this.drawn.elements : (await compileDiagram(here, now)).elements;
        await drawParsed(target, read.diagram, code, this.deps.prepare, () => alive() && codeFromScene(engine.elements()) === now);
      } catch {
        return "Não foi possível montar o desenho com esta resposta. Nada mudou: escreva de outro jeito.";
      }
      if (change) return change;
      if (!alive()) return REFUSED;
    }
    return CHANGED;
  }

  /** O botão "Desfazer" da última mudança. */
  async undo(): Promise<void> {
    if (this.state.busy) return;
    this.decline();
    const run = this.begin();
    await this.undoLast(() => run === this.run);
    if (run === this.run) this.set({ busy: false });
  }

  private async undoLast(alive: () => boolean): Promise<boolean> {
    const engine = this.deps.engine();
    const last = this.changes.at(-1);
    if (!engine || !last) return this.fail(NOTHING);
    const { change } = last;
    let gone = false;
    const plan = wasRedrawn(change, engine.elements()) ? null : undoPlan(change, engine.elements());
    if (plan) {
      gone = !plan.patches.size;
      const swap = () => engine.patchElements(plan.patches, [], plan.rebind);
      if (!gone) {
        if (this.deps.motion) this.deps.motion(swap);
        else swap();
      }
    } else {
      // Alguém refez o diagrama depois: as posições e as setas são outras, e a conta é pelo código.
      const parsed = (code: string | null) => (code === null ? emptyDiagram() : parseCode(code).diagram);
      const done = await this.redraw(alive, (now) => {
        const [here, after] = [parsed(now), parsed(change.codeAfter)];
        // Outro modo (tabela, raia, sequência…): a conta misturaria os dois, num código que não se desenha (#585).
        if (now !== null && here.kind !== after.kind) return OTHER_KIND;
        const back = revertDiagram(parsed(change.codeBefore), after, here);
        gone = printDsl(back) === printDsl(here);
        return gone ? ALREADY : back;
      });
      if (!alive()) return true;
      if (typeof done === "string" && !gone) return this.fail(done);
    }
    this.changes.pop();
    this.edit(last.entry, { undone: true });
    this.set({ marks: [], last: this.changes.at(-1)?.entry ?? null });
    this.add({ who: "draw", text: gone ? ALREADY : "Desfiz a última mudança." });
    return true;
  }
}
