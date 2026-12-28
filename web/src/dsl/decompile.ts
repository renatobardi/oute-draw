// Desenho → diagrama: lê os elementos do canvas (formato do desenho) que vieram do código, mais
// as setas feitas à mão entre nós do diagrama. Posições não contam: o layout é automático.

import type { DslDocument, DslMeta } from "./compile.ts";
import { isIconId } from "./icons.ts";
import { DSL_LIMITS, type Diagram, type DiagramEdge, type DiagramHighlight, type DiagramNode, type DiagramNote, type Role, type Shape } from "./model.ts";

export interface SceneElement {
  id: string;
  type: string;
  x?: unknown;
  y?: unknown;
  width?: unknown;
  height?: unknown;
  isDeleted?: boolean;
  text?: unknown;
  originalText?: unknown;
  groupIds?: unknown;
  containerId?: unknown;
  strokeStyle?: unknown;
  strokeWidth?: unknown;
  fillStyle?: unknown;
  strokeColor?: unknown;
  startBinding?: unknown;
  endBinding?: unknown;
  startArrowhead?: unknown;
  endArrowhead?: unknown;
  fileId?: unknown;
  updated?: unknown;
  customData?: Record<string, unknown>;
}

export interface Decompiled {
  diagram: Diagram;
  /** Código guardado no desenho, se houver. */
  source: string;
  /** Elementos que o código representa: são os que "Aplicar" troca. O resto fica como está. */
  owned: string[];
  /** Elemento do desenho → nó do código a que ele pertence, e → posição da conexão (a partir de 0). */
  nodeOf: ReadonlyMap<string, string>;
  edgeOf: ReadonlyMap<string, number>;
}

export const ROLE_IDS: Role[] = ["externo", "servico", "seguranca", "dados", "mensageria", "destaque", "pessoa", "ia"];

/** Os metadados vêm do arquivo, que pode ser de fora: só passa o que tem a forma esperada. */
export const metaOf = (el: SceneElement): DslMeta | null => {
  const m = el.customData?.dsl as Record<string, unknown> | undefined;
  if (!m || typeof m !== "object") return null;
  const str = (k: string) => typeof m[k] === "string" && (m[k] as string).length > 0;
  switch (m.k) {
    case "node":
    case "nlabel":
    case "ncaption":
    case "icon":
      return str("id") ? (m as unknown as DslMeta) : null;
    case "group":
    case "gpill":
    case "gname":
      return str("gid") ? (m as unknown as DslMeta) : null;
    case "edge":
      return m as unknown as DslMeta;
    case "msg":
      return Number.isInteger(m.i) && str("from") && str("to") ? (m as unknown as DslMeta) : null;
    case "life":
      return str("id") ? (m as unknown as DslMeta) : null;
    case "nside":
      return str("id") && (m.part === "left" || m.part === "right" || m.part === "body") ? (m as unknown as DslMeta) : null;
    case "epill":
    case "elabel":
      return str("edge") ? (m as unknown as DslMeta) : null;
    case "title":
      return m as unknown as DslMeta;
    case "note":
    case "ntext":
    case "nline":
    case "mark":
    case "mpill":
    case "mlabel":
      return Number.isInteger(m.i) ? (m as unknown as DslMeta) : null;
    default:
      return null;
  }
};

const ANNOTATIONS = new Set(["title", "note", "ntext", "nline", "mark", "mpill", "mlabel"]);

/** Título, nota ou destaque: fica em volta do diagrama e não diz onde ele começa. */
export const isAnnotation = (el: { customData?: unknown }): boolean => ANNOTATIONS.has(metaOf(el as SceneElement)?.k ?? "");

const content = (el: SceneElement) => {
  const raw = typeof el.originalText === "string" ? el.originalText : el.text;
  return typeof raw === "string" ? raw.replace(/\s+/g, " ").trim() : "";
};

const inner = (el: SceneElement) => (Array.isArray(el.groupIds) ? (el.groupIds[0] as string | undefined) : undefined);

/** O papel escrito no código: o declarado, ou o que a pessoa escolheu depois no desenho. */
const roleNow = (el: SceneElement, meta: { declared?: Role; eff: Role }) => {
  const now = el.customData?.role;
  if (typeof now === "string" && ROLE_IDS.includes(now as Role) && now !== meta.eff) return now as Role;
  return ROLE_IDS.includes(meta.declared as Role) ? meta.declared : undefined;
};

/** O documento do diagrama e o elemento que o guarda. */
export const readDoc = (elements: readonly SceneElement[]): { doc: DslDocument; el: SceneElement } | null => {
  let best: { doc: DslDocument; el: SceneElement; live: boolean; updated: number } | null = null;
  for (const el of elements) {
    const meta = metaOf(el);
    const doc = meta && (meta.k === "node" || meta.k === "group") ? meta.doc : undefined;
    if (!doc || typeof doc.source !== "string" || typeof doc.style !== "object" || doc.style === null) continue;
    const found = { doc, el, live: !el.isDeleted, updated: Number(el.updated) || 0 };
    // Vale o do elemento vivo; entre iguais, o mais novo.
    if (!best || (found.live && !best.live) || (found.live === best.live && found.updated > best.updated)) best = found;
  }
  return best;
};

/** A forma de um nó vem do que está no desenho: quem troca o losango por outra figura no editor muda o código. */
const FORM_OF = new Map<string, Shape>([["diamond", "decision"], ["ellipse", "terminal"]]);

const freeId = (wanted: string, used: Set<string>) => {
  const base = /^[\p{L}_][\p{L}\p{N}_-]*$/u.test(wanted) ? wanted : "no";
  let id = base;
  for (let n = 2; used.has(id); n++) id = `${base}_${n}`;
  used.add(id);
  return id;
};

export const decompile = (elements: readonly SceneElement[]): Decompiled | null => {
  const live = elements.filter((el) => !el.isDeleted);
  const doc = readDoc(elements)?.doc;
  const owned = new Set<string>();

  // Grupos apagados ainda dizem quem era o pai: o que estava neles sobe um nível.
  const parents = new Map<string, string | null>();
  for (const el of elements) {
    const m = metaOf(el);
    if (m?.k === "group") parents.set(m.gid, m.parent);
  }

  const groups: Diagram["groups"] = [];
  const nameTexts = new Map<string, SceneElement>();
  for (const el of live) {
    const m = metaOf(el);
    if (m?.k === "gname") nameTexts.set(m.gid, el);
  }
  const keys = new Set<string>();
  for (const el of live) {
    const m = metaOf(el);
    if (m?.k !== "group" || keys.has(m.gid)) continue;
    keys.add(m.gid);
    const typed = nameTexts.get(m.gid);
    const shown = typed ? content(typed) : "";
    // A etiqueta aparece em caixa-alta; sem mudança, vale o nome como foi escrito.
    const name = !shown || shown === String(m.name).toUpperCase() ? String(m.name) : shown;
    groups.push({ key: m.gid, name, role: roleNow(el, m), parent: m.parent, order: Number(m.order) || 0 });
    owned.add(el.id);
  }
  const alive = (key: string | null) => {
    const seen = new Set<string>();
    let k = key;
    while (k && !keys.has(k) && !seen.has(k)) {
      seen.add(k);
      k = parents.get(k) ?? null;
    }
    return k && keys.has(k) ? k : null;
  };
  for (const g of groups) g.parent = alive(g.parent);
  // Raia (#439): cada grupo é uma faixa. Um arquivo que diz o modo e traz faixa dentro de faixa se lê como diagrama comum
  // (o código sairia com um erro), e sem faixa nenhuma também.
  const swimlane = doc?.kind === "swimlane" && groups.length > 0 && groups.every((g) => g.parent === null);

  const nodes: DiagramNode[] = [];
  const used = new Set<string>();
  /** Id no desenho (o do código) → id do nó, que só muda se dois quadrados trouxerem o mesmo. */
  const finalId = new Map<string, string>();
  /** Id de qualquer parte de um nó → id do nó no código. */
  const partOf = new Map<string, string>();
  const parts = live.filter((el) => ["nlabel", "ncaption", "icon"].includes(metaOf(el)?.k ?? ""));
  /** Na raia, o passo cuja faixa foi apagada sai do código com ela; o colado de outro desenho, sem faixa aqui, fica como está. */
  const strays = new Set<string>();
  const inLane = (el: SceneElement) => {
    const m = metaOf(el) as Extract<DslMeta, { k: "node" }>;
    if (!swimlane || alive(m.group)) return true;
    if (m.group === null || !parents.has(m.group)) {
      for (const p of live) if (p === el || (inner(el) !== undefined && inner(p) === inner(el))) strays.add(p.id);
    }
    return false;
  };
  const tiles = live
    .filter((el) => metaOf(el)?.k === "node" && inLane(el))
    .sort((a, b) => Number((metaOf(a) as { order: number }).order) - Number((metaOf(b) as { order: number }).order));
  for (const el of tiles) {
    const m = metaOf(el) as Extract<DslMeta, { k: "node" }>;
    const mine = parts.filter((p) => !partOf.has(p.id) && (metaOf(p) as { id: string }).id === m.id);
    const sameGroup = mine.filter((p) => inner(p) === inner(el));
    const own = sameGroup.length ? sameGroup : mine;
    const id = freeId(m.id, used);
    if (!finalId.has(m.id)) finalId.set(m.id, id);
    const bound = live.find((t) => t.type === "text" && t.containerId === el.id);
    const labelEl = bound ?? own.find((p) => metaOf(p)!.k === "nlabel");
    const icon = own.find((p) => metaOf(p)!.k === "icon");
    // Bloco (#447): o cilindro não tem a figura do ícone, é ele; a forma do código não muda o desenho e vem do metadado.
    const kept = m.iso ? (icon || el.type === "ellipse") && isIconId(m.icon) : icon && isIconId(m.icon);
    const captionEl = own.find((p) => metaOf(p)!.k === "ncaption");
    const caption = captionEl ? content(captionEl) : "";
    nodes.push({
      id,
      ...(caption ? { caption } : {}),
      label: (labelEl ? content(labelEl) : "") || id,
      icon: kept ? m.icon : undefined,
      ...(m.iso ? (!kept && (m.shape === "decision" || m.shape === "terminal") ? { shape: m.shape } : {}) : !kept && FORM_OF.has(el.type) ? { shape: FORM_OF.get(el.type) } : {}),
      role: roleNow(el, m),
      group: alive(m.group),
      order: Number(m.order) || 0,
    });
    for (const p of [el, ...own, ...(bound ? [bound] : [])]) {
      partOf.set(p.id, id);
      owned.add(p.id);
    }
  }

  /** Ids, como foram compilados, dos nós que ainda existem. */
  const codeIds = new Set(tiles.map((el) => (metaOf(el) as { id: string }).id));
  const edgeParts = live.filter((el) => ["epill", "elabel"].includes(metaOf(el)?.k ?? ""));
  const rank = ({ el, meta }: { el: SceneElement; meta: DslMeta | null }) =>
    meta?.k === "msg" ? Math.round((Number(el.y) || 0) * 10) : meta?.k === "edge" ? Number(meta.i) : 1e9;
  const arrows = live
    .filter((el) => el.type === "arrow")
    // As do código na ordem do código; as feitas à mão depois.
    .map((el) => ({ el, meta: metaOf(el) }))
    // A mensagem de uma sequência vale pelo lugar onde está, de cima para baixo: arrastar uma mensagem para outra
    // altura troca a ordem no código. Na mesma altura, vale a ordem em que foi escrita.
    .sort((a, b) => rank(a) - rank(b) || Number(a.meta?.k === "msg" ? a.meta.i : 0) - Number(b.meta?.k === "msg" ? b.meta.i : 0));
  const edges: DiagramEdge[] = [];
  const edgeOf = new Map<string, number>();
  const bindingTo = (b: unknown) => partOf.get(String((b as { elementId?: unknown } | null)?.elementId ?? ""));
  const loose = new Set<string>();
  for (const { el, meta } of arrows) {
    // A mensagem de uma sequência diz de onde a onde pelo próprio metadado, não pelo que está preso a ela.
    let from = meta?.k === "msg" ? finalId.get(meta.from) : bindingTo(el.startBinding);
    let to = meta?.k === "msg" ? finalId.get(meta.to) : bindingTo(el.endBinding);
    if (!from || !to) {
      // Seta do código cujo nó foi apagado sai no próximo "Aplicar". Solta à mão (os dois nós
      // ainda existem) ou feita à mão: fica no desenho, fora do código.
      const orphan = (meta?.k === "edge" || meta?.k === "msg") && !(codeIds.has(meta.from) && codeIds.has(meta.to));
      if (orphan) {
        owned.add(el.id);
        for (const p of edgeParts) if ((metaOf(p) as { edge: string }).edge === el.id) owned.add(p.id);
      } else loose.add(el.id);
      continue;
    }
    if (meta?.k !== "msg" && el.startArrowhead && !el.endArrowhead) [from, to] = [to, from];
    const mine = edgeParts.filter((p) => (metaOf(p) as { edge: string }).edge === el.id);
    const bound = live.find((t) => t.type === "text" && t.containerId === el.id);
    const labelEl = bound ?? mine.find((p) => metaOf(p)!.k === "elabel");
    const label = labelEl ? content(labelEl) : "";
    edges.push({ from, to, async: (el.strokeStyle ?? "solid") !== "solid", ...(label ? { label } : {}) });
    for (const p of [el, ...mine, ...(bound ? [bound] : [])]) edgeOf.set(p.id, edges.length - 1);
    if (meta?.k === "edge" || meta?.k === "msg" || meta === null) owned.add(el.id);
    for (const p of [...mine, ...(bound ? [bound] : [])]) owned.add(p.id);
  }

  if (!nodes.length && !groups.length) return null;

  // Anotações: a que perdeu o alvo sai no próximo "Aplicar", como a conexão de um nó apagado.
  const texts = (k: "ntext" | "mlabel", el: SceneElement, i: number) => {
    const all = live.filter((t) => metaOf(t)?.k === k && (metaOf(t) as { i: number }).i === i);
    return all.find((t) => inner(t) === inner(el)) ?? all[0];
  };
  const byIndex = (k: "note" | "mark") =>
    live.flatMap((el) => (metaOf(el)?.k === k ? [{ el, m: metaOf(el) as unknown as Record<string, unknown> & { i: number } }] : [])).sort((a, b) => a.m.i - b.m.i);
  const cut = (s: string, max: number) => s.slice(0, max).trim();
  const listed = (v: unknown, has: (s: string) => boolean) => (Array.isArray(v) ? v.filter((s): s is string => typeof s === "string" && has(s)) : []);
  const titleEl = live.find((el) => metaOf(el)?.k === "title");
  const title = titleEl ? cut(content(titleEl), DSL_LIMITS.title) : "";
  const notes: DiagramNote[] = byIndex("note").flatMap(({ el, m }) => {
    const textEl = texts("ntext", el, m.i);
    const text = textEl ? cut(content(textEl), DSL_LIMITS.note) : "";
    if (!text || (m.node !== undefined && !used.has(String(m.node))) || (m.gid !== undefined && !keys.has(String(m.gid)))) return [];
    return [{ text, ...(m.node !== undefined ? { node: String(m.node) } : m.gid !== undefined ? { group: String(m.gid) } : {}) }];
  });
  const highlights: DiagramHighlight[] = byIndex("mark").flatMap(({ el, m }) => {
    const around = { nodes: listed(m.nodes, (s) => used.has(s)), groups: listed(m.gids, (s) => keys.has(s)) };
    const labelEl = texts("mlabel", el, m.i);
    const label = labelEl ? cut(content(labelEl), DSL_LIMITS.label) : "";
    return around.nodes.length || around.groups.length ? [{ ...around, ...(label ? { label } : {}) }] : [];
  });

  // Sobras do diagrama (rótulo de nó apagado, etiqueta de grupo apagado) saem no próximo "Aplicar".
  for (const el of live) {
    const m = metaOf(el);
    if (!m || owned.has(el.id) || strays.has(el.id) || m.k === "edge" || m.k === "msg") continue;
    if ((m.k === "epill" || m.k === "elabel") && loose.has(m.edge)) continue;
    owned.add(el.id);
  }

  // Sequência não tem grupo, título, nota nem destaque: um metadado de mensagem plantado num desenho que tem algum deles
  // não o transforma em sequência (o código sairia com `sequencia` e `grupo`, que o leitor recusa).
  const plainOnly = !groups.length && !title && !notes.length && !highlights.length;
  const sequence = plainOnly && (doc?.kind === "sequence" || arrows.some((a) => a.meta?.k === "msg"));
  return {
    diagram: { lang: doc?.lang === "en" ? "en" : "pt", ...(sequence ? { kind: "sequence" as const } : swimlane ? { kind: "swimlane" as const } : {}), style: doc?.style ?? {},
      ...(title ? { title } : {}),
      ...(notes.length ? { notes: notes.slice(0, DSL_LIMITS.notes) } : {}),
      ...(highlights.length ? { highlights: highlights.slice(0, DSL_LIMITS.highlights) } : {}),
      nodes, groups, edges },
    source: doc?.source ?? "",
    owned: [...owned],
    nodeOf: partOf,
    edgeOf,
  };
};
