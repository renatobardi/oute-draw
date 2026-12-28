// "Desfaz" da conversa (#561): volta a última mudança que a própria conversa fez, e não o último passo do histórico, que
// pode ser de outra coisa. Compara três retratos dos elementos trocados: antes da mudança, depois dela e agora. O campo que
// ainda está como a mudança o deixou volta; o que alguém mexeu no meio fica. Sem React nem canvas: roda no Node.

import { parseCode, printDsl, type SceneElement } from "../dsl/index.ts";
import { metaOf, readDoc } from "../dsl/decompile.ts";

type El = SceneElement & Record<string, unknown>;

/** Um elemento que a mudança trocou. `before` é nulo quando ele não existia. */
export interface Touched {
  before: El | null;
  after: El;
}

export interface ChatChange {
  touched: Map<string, Touched>;
  /** O código do desenho antes (nulo: não havia diagrama) e depois. */
  codeBefore: string | null;
  codeAfter: string;
}

/** Cópia dos elementos com esses ids: o motor muda os dele no lugar. */
export const snapshot = (elements: readonly SceneElement[], ids: ReadonlySet<string>): Map<string, El> =>
  new Map(elements.filter((el) => ids.has(el.id)).map((el) => [el.id, JSON.parse(JSON.stringify(el)) as El]));

export const recordChange = (before: Map<string, El>, after: Map<string, El>, codeBefore: string | null, codeAfter: string): ChatChange => ({
  touched: new Map([...after].map(([id, el]) => [id, { before: before.get(id) ?? null, after: el }])),
  codeBefore,
  codeAfter,
});

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** Mudam a cada gravação, sem dizer nada do desenho. */
const BOOKKEEPING = new Set(["version", "versionNonce", "updated", "seed"]);
/** Onde o elemento está e o tamanho dele: volta tudo junto, ou nada. */
const PLACE = ["x", "y", "width", "height", "points", "angle"];

const placeSame = (a: El, b: El) => PLACE.every((f) => same(a[f], b[f]));
/** Desvio, em px, que o próprio canvas faz na ponta de uma seta ao recalculá-la; não é mudança de ninguém. */
const DRIFT = 2;
const near = (a: unknown, b: unknown): boolean =>
  Array.isArray(a) && Array.isArray(b) ? a.length === b.length && a.every((v, i) => near(v, b[i])) : typeof a === "number" && typeof b === "number" ? Math.abs(a - b) <= DRIFT : same(a, b);
const lineSame = (a: El, b: El) => PLACE.every((f) => near(a[f], b[f]));
const num = (v: unknown) => (typeof v === "number" ? v : 0);

/** A forma que leva este elemento junto: o quadrado do nó, a caixa do grupo ou a seta. */
const carrier = (el: El): string | null => {
  const m = metaOf(el);
  if (!m) return null;
  if (m.k === "nlabel" || m.k === "ncaption" || m.k === "icon" || m.k === "nside") return `node ${m.id}`;
  if (m.k === "gpill" || m.k === "gname") return `group ${m.gid}`;
  if (m.k === "epill" || m.k === "elabel") return `edge ${m.edge}`;
  return null;
};
const carrierName = (el: El): string | null => {
  const m = metaOf(el);
  return m?.k === "node" ? `node ${m.id}` : m?.k === "group" ? `group ${m.gid}` : m?.k === "edge" || m?.k === "msg" ? `edge ${el.id}` : null;
};

/** O código sem o que é só pintura: quando muda, alguém refez o layout do diagrama. */
const shapeOfCode = (source: string) => {
  const { diagram } = parseCode(source);
  return printDsl({ ...diagram, style: { direction: diagram.style.direction, view: diagram.style.view } });
};

/** O diagrama foi trocado inteiro depois da mudança (alguém aplicou código, ou outra conversa)? */
export const wasRedrawn = (change: ChatChange, now: readonly SceneElement[]): boolean => {
  const source = readDoc(now)?.doc.source;
  return source === undefined || shapeOfCode(source) !== shapeOfCode(change.codeAfter);
};

export interface UndoPlan {
  patches: Map<string, Record<string, unknown>>;
  /** Formas cujas setas presas têm de ser recalculadas: a ponta ficou onde a forma não está. */
  rebind: string[];
}

/** Nulo: falta no desenho um elemento que precisa voltar, e a conta tem de ser feita pelo código. */
export const undoPlan = (change: ChatChange, elements: readonly SceneElement[]): UndoPlan | null => {
  const now = new Map(elements.filter((el) => change.touched.has(el.id)).map((el) => [el.id, el as El]));
  const patches = new Map<string, Record<string, unknown>>();
  /** O que só volta de um desvio do canvas: vai junto com a mudança, e sozinho não é uma. */
  const drifts = new Map<string, Record<string, unknown>>();
  const carriers = new Map<string, Touched & { now: El }>();
  for (const [id, t] of change.touched) {
    const here = now.get(id);
    const name = t.before && !t.before.isDeleted && here ? carrierName(t.after) : null;
    if (name) carriers.set(name, { ...t, now: here! });
  }
  // A camada volta com todos ou com nenhum: o canvas renumera alguns quando chega elemento de outra pessoa, e voltar só os
  // outros poria um quadrado por cima do ícone dele.
  const layersStay = [...change.touched].some(([id, t]) => t.before && !t.before.isDeleted && now.has(id) && !same(now.get(id)!.index, t.after.index));
  const rebind = new Set<string>();

  for (const [id, { before, after }] of change.touched) {
    const here = now.get(id);
    if (!before || before.isDeleted) {
      if (!after.isDeleted && here && !here.isDeleted) patches.set(id, { isDeleted: true });
      continue;
    }
    if (!here) return null;
    const patch: Record<string, unknown> = {};
    for (const field of new Set([...Object.keys(before), ...Object.keys(after)])) {
      if (BOOKKEEPING.has(field) || PLACE.includes(field) || (field === "index" && layersStay) || same(before[field], after[field])) continue;
      if (field === "boundElements") {
        const list = (v: unknown) => (Array.isArray(v) ? (v as { id: string }[]) : []);
        const [b, a] = [list(before[field]), list(after[field])];
        const extra = list(here[field]).filter((x) => !a.some((y) => y.id === x.id) && !b.some((y) => y.id === x.id));
        const next = [...b, ...extra];
        if (!same(next, here[field])) patch[field] = next.length ? next : before[field];
      } else if (field === "startBinding" || field === "endBinding") {
        // Mover um nó recalcula a ponta da seta sem trocar a quem ela está presa.
        const to = (v: unknown) => (v as { elementId?: string } | null | undefined)?.elementId;
        if (to(here[field]) === to(after[field]) && !same(here[field], before[field])) patch[field] = before[field];
      } else if (same(here[field], after[field])) patch[field] = before[field] ?? null;
    }

    if (!placeSame(before, after) || (Array.isArray(after.points) && !placeSame(here, after))) {
      const by = carriers.get(carrier(after) ?? "");
      const byMoved = by && !placeSame(by.now, by.after);
      // A linha volta inteira ou não volta; nas formas e nos textos o tamanho volta à parte do lugar.
      const line = Array.isArray(after.points);
      const sizeStays = !same([here.width, here.height], [after.width, after.height]);
      const spotStays = line ? !lineSame(here, after) : !same([here.x, here.y, here.angle], [after.x, after.y, after.angle]);
      const back = (fields: readonly string[]) => {
        for (const f of fields) if (!same(before[f], after[f])) patch[f] = before[f];
      };
      if (line) {
        // Também o que só se desviou volta ao traçado de antes.
        if (!spotStays) for (const f of PLACE) if (!same(before[f], here[f])) patch[f] = before[f];
      } else {
        if (!sizeStays) back(["width", "height"]);
        if (!spotStays && !byMoved) back(["x", "y", "angle"]);
        // Quem mudou só o texto deixou a caixa dele com outra largura: ela acompanha a forma.
        else if (spotStays && by && !byMoved) {
          patch.x = num(here.x) + num(by.before!.x) - num(by.after.x) + (sizeStays ? 0 : (num(after.width) - num(before.width)) / 2);
          patch.y = num(here.y) + num(by.before!.y) - num(by.after.y);
        }
      }
    }
    if (Object.keys(patch).length) (placeSame(before, after) && Object.keys(patch).every((f) => PLACE.includes(f)) ? drifts : patches).set(id, patch);
  }

  if (!patches.size) return { patches, rebind: [] };
  for (const [id, patch] of drifts) patches.set(id, patch);

  // Um nó que alguém moveu não volta ao lugar, e as setas que voltam têm de ir até ele; e a seta que alguém ligou a um nó que volta.
  const mended = (id: string): El | undefined => {
    const el = now.get(id);
    return el && ({ ...el, ...patches.get(id) } as El);
  };
  for (const [id, { before, after }] of change.touched) {
    if (!before || before.isDeleted) continue;
    const kind = metaOf(after)?.k;
    const end = mended(id);
    if (!end || end.isDeleted) continue;
    if (kind === "node") {
      if (!placeSame(end, before)) rebind.add(id);
      const mine = (el: El) => (Array.isArray(el.boundElements) ? (el.boundElements as { id: string; type?: string }[]) : []);
      const foreign = mine(end).some((b) => !change.touched.has(b.id) && !mine(before).some((x) => x.id === b.id));
      if (foreign && !placeSame(end, now.get(id)!)) rebind.add(id);
    } else if (kind === "edge" && !lineSame(end, before)) {
      for (const b of [end.startBinding, end.endBinding]) {
        const to = (b as { elementId?: string } | null)?.elementId;
        if (to) rebind.add(to);
      }
    }
  }
  return { patches, rebind: [...rebind] };
};
