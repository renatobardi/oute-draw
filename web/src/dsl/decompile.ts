// Desenho → diagrama: lê os elementos do canvas (formato do desenho) que vieram do código, mais
// as setas feitas à mão entre nós do diagrama. Posições não contam: o layout é automático.

import type { DslDocument, DslMeta } from "./compile.ts";
import { isIconId } from "./icons.ts";
import { parseFieldText } from "./parser.ts";
import { cardinalityOf, fieldText, keyText } from "./table.ts";
import { DSL_LIMITS, trackCount, type Diagram, type DiagramBoard, type DiagramCell, type DiagramField, type DiagramTable, type DiagramEdge, type DiagramHighlight, type DiagramNode, type DiagramNote, type Role, type Shape } from "./model.ts";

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
  backgroundColor?: unknown;
  strokeWidth?: unknown;
  fillStyle?: unknown;
  angle?: unknown;
  points?: unknown;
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

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** A caixa de um elemento, se os números são de verdade (o arquivo pode ser de fora). */
const boxOf = (el: SceneElement): Box | null => {
  const [x, y, width, height] = [el.x, el.y, el.width, el.height];
  return [x, y, width, height].every((n) => typeof n === "number" && Number.isFinite(n)) ? ({ x, y, width, height } as Box) : null;
};

const KINDS = ["sequence", "swimlane", "table", "grid"];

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
    case "nrule":
      return str("id") ? (m as unknown as DslMeta) : null;
    case "nfield":
    case "nkey":
      return str("id") && Number.isInteger(m.i) ? (m as unknown as DslMeta) : null;
    case "cell":
      return str("id") && Number.isInteger(m.r) && Number.isInteger(m.c) ? (m as unknown as DslMeta) : null;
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
    case "board":
      return m as unknown as DslMeta;
    case "bname":
      return (m.of === "column" || m.of === "row" || m.of === "axis") && Number.isInteger(m.i) ? (m as unknown as DslMeta) : null;
    case "brule":
      return (m.of === "column" || m.of === "row") && Number.isInteger(m.i) ? (m as unknown as DslMeta) : null;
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

/** O que faz parte de um nó, além do quadrado. */
const PARTS = new Set<string>(["nlabel", "ncaption", "icon", "nfield", "nkey", "nrule"]);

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

/**
 * O elemento tem o id que o desenho do código dá (`dsl-…`). Quem cola um diagrama no desenho recebe cópias com ids novos: o
 * original é o que guarda esse id.
 */
const native = (el: SceneElement) => typeof el.id === "string" && el.id.startsWith("dsl-");

/**
 * O documento do diagrama e o elemento que o guarda. Com mais de um (um diagrama colado em outro), vale o do elemento vivo;
 * depois o que tem o id do código, que é o que já estava no desenho e não uma cópia colada; entre iguais, o mais novo.
 */
export const readDoc = (elements: readonly SceneElement[]): { doc: DslDocument; el: SceneElement } | null => {
  let best: { doc: DslDocument; el: SceneElement; live: boolean; native: boolean; updated: number } | null = null;
  for (const el of elements) {
    const meta = metaOf(el);
    const doc = meta && (meta.k === "node" || meta.k === "group" || meta.k === "board") ? meta.doc : undefined;
    if (!doc || typeof doc.source !== "string" || typeof doc.style !== "object" || doc.style === null) continue;
    const found = { doc, el, live: !el.isDeleted, native: native(el), updated: Number(el.updated) || 0 };
    const wins = !best || (found.live !== best.live ? found.live : found.native !== best.native ? found.native : found.updated > best.updated);
    if (wins) best = found;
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

type NodeMeta = Extract<DslMeta, { k: "node" }>;

/**
 * O campo de uma entidade (#440), do texto que está no desenho. O que não mudou vale como foi escrito, e o que não se lê como
 * campo também. A chave vem da marca ao lado, ou da palavra escrita no próprio campo.
 */
const fieldNow = (el: SceneElement, badge: SceneElement | undefined): DiagramField | null => {
  const shown = content(el);
  if (!shown) return null;
  const m = metaOf(el) as unknown as DiagramField;
  const text = (v: unknown) => (typeof v === "string" ? v : undefined);
  const was: DiagramField = { name: text(m.name) ?? "", type: text(m.type), key: m.key === true, ref: m.ref === true };
  const read = shown === fieldText(was) ? null : parseFieldText(shown);
  // Um arquivo de fora pode trazer um nome que a linguagem não lê.
  const base = read ?? parseFieldText(was.name);
  if (!base) return null;
  const mark = badge ? content(badge) : "";
  const known = mark === "" || /^(PK|FK|PK FK)$/.test(mark) ? mark : keyText(was);
  const [key, ref] = [read?.key || known.includes("PK"), read?.ref || known.includes("FK")];
  const type = (read ? read.type : was.type)?.replace(/\s+/g, " ").trim();
  return { name: base.name, ...(type ? { type } : {}), ...(key ? { key } : {}), ...(ref ? { ref } : {}) };
};

/** As células de uma tabela simples (#440). `null`: o quadro não diz um tamanho que a linguagem aceita. */
const tableNow = (frame: SceneElement, cells: readonly SceneElement[]): DiagramTable | null => {
  const grid = (metaOf(frame) as NodeMeta).grid as unknown;
  if (!Array.isArray(grid) || grid.length !== 2) return null;
  const [wide, tall] = grid as unknown[];
  if (!Number.isInteger(wide) || !Number.isInteger(tall)) return null;
  const [columns, rows] = [wide as number, tall as number];
  if (columns < 1 || rows < 0 || columns * (rows + 1) > DSL_LIMITS.fields) return null;
  const all = Array.from({ length: rows + 1 }, () => Array<string>(columns).fill(""));
  for (const el of cells) {
    const { r, c } = metaOf(el) as { r: number; c: number };
    if (r >= 0 && r <= rows && c >= 0 && c < columns) all[r][c] = content(el);
  }
  return { columns: all[0], rows: all.slice(1) };
};

/**
 * As colunas, as linhas e os eixos de uma grade (#441), com o nome que está no desenho. Um nome apagado, ou trocado por um que
 * já existe, vale como estava no código. `null`: o arquivo não diz uma grade que a linguagem aceita.
 */
const boardNow = (frame: SceneElement, names: readonly SceneElement[]): DiagramBoard | null => {
  const m = metaOf(frame) as unknown as Record<"columns" | "rows" | "axes", unknown>;
  const typed = (of: string) => {
    const out = new Map<number, string>();
    for (const el of names) {
      const n = metaOf(el) as { of: string; i: number };
      if (n.of === of && !out.has(n.i)) out.set(n.i, content(el));
    }
    return out;
  };
  const read = (raw: unknown, of: string, max: number, unique = true): string[] | number | null => {
    if (!Array.isArray(raw)) return Number.isInteger(raw) && (raw as number) >= 1 && (raw as number) <= max ? (raw as number) : null;
    if (raw.length < 1 || raw.length > max || !raw.every((n) => typeof n === "string")) return null;
    const was = (raw as string[]).map((n, i) => n.replace(/\s+/g, " ").trim() || String(i + 1));
    const now = typed(of);
    const list = was.map((n, i) => now.get(i) || n);
    if (!unique) return list;
    const times = new Map<string, number>();
    for (const n of list) times.set(n, (times.get(n) ?? 0) + 1);
    const used = new Set<string>();
    return list.map((n, i) => {
      const base = times.get(n)! > 1 ? was[i] : n;
      let name = base;
      for (let k = 2; used.has(name) || (name !== n && times.has(name)); k++) name = `${base} ${k}`;
      used.add(name);
      return name;
    });
  };
  const columns = read(m.columns, "column", DSL_LIMITS.tracks);
  const rows = m.rows === undefined ? undefined : read(m.rows, "row", DSL_LIMITS.tracks);
  const axes = Array.isArray(m.axes) ? read(m.axes, "axis", 2, false) : undefined;
  if (columns === null || rows === null) return null;
  return { columns, ...(rows !== undefined ? { rows } : {}), ...(Array.isArray(axes) ? { axes } : {}) };
};

/** A célula de um cartão. `null`: não é um cartão, ou é de uma célula que esta grade não tem. */
const cellNow = (el: SceneElement, board: DiagramBoard): DiagramCell | null => {
  const at = (metaOf(el) as { at?: unknown }).at;
  if (!Array.isArray(at) || at.length !== 3 || !at.every((n) => Number.isInteger(n) && n >= 0)) return null;
  const [column, row, span] = at as number[];
  const wide = trackCount(board.columns);
  return column < wide && row < trackCount(board.rows) ? { column, row, span: Math.min(Math.max(1, span), wide - column) } : null;
};

export const decompile = (elements: readonly SceneElement[]): Decompiled | null => {
  const live = elements.filter((el) => !el.isDeleted);
  const held = readDoc(elements);
  const doc = held?.doc;
  const owned = new Set<string>();

  // Grupos apagados ainda dizem quem era o pai: o que estava neles sobe um nível.
  const parents = new Map<string, string | null>();
  for (const el of elements) {
    const m = metaOf(el);
    if (m?.k === "group") parents.set(m.gid, m.parent);
  }

  const boundOf = new Map<unknown, SceneElement>();
  for (const el of live) if (el.type === "text" && el.containerId && !boundOf.has(el.containerId)) boundOf.set(el.containerId, el);
  const byInner = new Map<string, SceneElement[]>();
  for (const el of live) {
    const g = inner(el);
    if (g !== undefined) (byInner.get(g) ?? byInner.set(g, []).get(g)!).push(el);
  }
  // Tabela (#440): o quadro que guarda o documento é o de uma tabela simples, ou os nós são entidades. O que é de outro modo
  // (colado de outro desenho) não cabe no código e fica como está.
  const together = (el: SceneElement) => byInner.get(inner(el) ?? "") ?? [el];
  const frame = doc?.kind === "table" && held && !held.el.isDeleted && (metaOf(held.el) as NodeMeta).grid ? held.el : undefined;
  const grid = frame ? tableNow(frame, together(frame).filter((el) => metaOf(el)?.k === "cell")) : null;
  const entity = (el: SceneElement) => metaOf(el)?.k === "node" && (metaOf(el) as NodeMeta).table === 1;
  // Grade (#441): vale o quadro que guarda o documento. Sem ele, um cartão é um nó comum; com um quadro de outro desenho, é dele.
  const boardEl = doc?.kind === "grid" && held && !held.el.isDeleted && metaOf(held.el)?.k === "board" ? held.el : undefined;
  const board = boardEl ? boardNow(boardEl, together(boardEl).filter((el) => metaOf(el)?.k === "bname")) : null;
  const foreignBoard = !board && live.some((el) => metaOf(el)?.k === "board");
  const table = !grid && !board && (doc ? doc.kind === "table" : true) && live.some(entity);
  /** O que é do código de outro desenho: não entra no código nem é trocado por "Aplicar". */
  const strays = new Set<string>();
  const kindsOf = (el: SceneElement) => metaOf(el)?.k ?? "";
  if (foreignBoard) for (const el of live) if (["board", "bname", "brule"].includes(kindsOf(el))) strays.add(el.id);
  // Duas grades no desenho (uma colada na outra): só o quadro que guarda o documento é lido. O outro, os nomes e os traços dele
  // ficam fora, e o cartão que está sobre ele (e não sobre este) também.
  const otherBoards: Box[] = [];
  if (board && boardEl) {
    const mine = new Set([boardEl.id, ...together(boardEl).map((el) => el.id)]);
    for (const el of live) {
      if (!["board", "bname", "brule"].includes(kindsOf(el)) || mine.has(el.id)) continue;
      strays.add(el.id);
      const box = boxOf(el);
      // Um desenho de fora pode trazer milhares: só os primeiros contam para dizer de quem é um cartão.
      if (kindsOf(el) === "board" && box && otherBoards.length < 16) otherBoards.push(box);
    }
  }
  const mineBox = boardEl ? boxOf(boardEl) : null;
  /** O cartão que está sobre outro quadro e não sobre o desse documento: é da grade colada. */
  const onOtherBoard = (el: SceneElement) => {
    if (!otherBoards.length) return false;
    const at = boxOf(el);
    const within = (box: Box | null) => !!at && !!box && at.x >= box.x && at.y >= box.y && at.x + at.width <= box.x + box.width && at.y + at.height <= box.y + box.height;
    if (!otherBoards.some(within)) return false;
    // Sobre os dois (as grades se cobrem): o cartão com o id do código é desta, e o de id novo é da colada.
    return within(mineBox) ? !!boardEl && native(boardEl) && !native(el) : true;
  };

  // Sequência (#382): vale o que o documento diz. Se ele não diz o modo (ou diz um que não existe), a mensagem decide, mas só se
  // nada mais diz de que diagrama é o desenho (grupo, título, nota ou destaque).
  const messages = live.filter((el) => el.type === "arrow" && kindsOf(el) === "msg");
  const lifeAt = new Map<string, number[]>();
  for (const el of live) {
    if (kindsOf(el) !== "life") continue;
    const id = (metaOf(el) as { id: string }).id;
    lifeAt.set(id, [...(lifeAt.get(id) ?? []), Number(el.x)]);
  }
  const flowTie = live.some((el) => (el.type === "arrow" && kindsOf(el) === "edge") || kindsOf(el) === "group");
  const bare = messages.length > 0 && !board && !live.some((el) => kindsOf(el) === "group") && !live.some(isAnnotation);
  // Um documento forjado que diz "sequência" num desenho de fluxo, sem mensagem nem linha de vida, não o torna sequência.
  const sequence = (() => {
    if (!doc) return bare;
    if (doc.kind === "sequence") return !flowTie || messages.length > 0 || lifeAt.size > 0;
    // Sem `kind` é um fluxo: a mensagem colada nele fica de fora. Um `kind` que não existe não diz nada.
    return doc.kind !== undefined && !KINDS.includes(doc.kind as string) && bare;
  })();
  /**
   * O que um modo traz e o outro não lê: a mensagem e a linha de vida só valem na sequência; a conexão, o grupo e as anotações,
   * fora dela. Um nó não diz de que modo é, mas a linha de vida de um participante está embaixo dele: com os dois modos no
   * desenho, o nó sobre uma linha de vida é da sequência e o outro é do fluxo.
   */
  const foreignMode = (el: SceneElement) => {
    const k = kindsOf(el);
    // A célula só vale na tabela simples, e o campo de entidade na de entidades: no resto, vieram de fora.
    if (doc && k === "cell" && (doc.kind !== "table" || table)) return true;
    if (doc && ["nfield", "nkey"].includes(k) && (doc.kind !== "table" || grid)) return true;
    if (doc && k === "nrule" && doc.kind !== "table") return true;
    if (sequence) return ["group", "gpill", "gname", "title", "note", "ntext", "nline", "mark", "mpill", "mlabel"].includes(k) || (k === "edge" && el.type === "arrow");
    return k === "msg" || k === "life";
  };
  const partakes = (el: SceneElement) => {
    const m = metaOf(el) as NodeMeta;
    const cx = (Number(el.x) || 0) + (Number(el.width) || 0) / 2;
    const under = (lifeAt.get(m.id) ?? []).some((x) => Math.abs(x - cx) <= 2);
    return sequence ? under || !flowTie : !under;
  };
  const swept = new Set<string>();
  for (const el of live) {
    if (!foreignMode(el)) continue;
    strays.add(el.id);
    // Um grupo grande entra uma vez só, por maior que seja.
    const g = inner(el);
    if (g !== undefined && swept.has(g)) continue;
    if (g !== undefined) swept.add(g);
    for (const p of together(el)) strays.add(p.id);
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
    if (table || grid || board || sequence) {
      for (const p of [el, ...together(el)]) strays.add(p.id);
      continue;
    }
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
  const parts = new Map<string, SceneElement[]>();
  for (const el of live) {
    const m = metaOf(el);
    if (!m || !PARTS.has(m.k)) continue;
    const { id } = m as { id: string };
    (parts.get(id) ?? parts.set(id, []).get(id)!).push(el);
  }
  /**
   * Na raia, o passo cuja faixa foi apagada sai do código com ela; o colado de outro desenho, sem faixa aqui, fica como está.
   * Na tabela, só entidade; fora dela, só o que não é. Na grade, só cartão de uma célula que ela tem.
   */
  const inLane = (el: SceneElement) => {
    const m = metaOf(el) as NodeMeta;
    if (el === frame && grid) return false;
    if (grid || m.grid || entity(el) !== table || (board ? !cellNow(el, board) || onOtherBoard(el) : foreignBoard && m.at) || (!table && !board && !partakes(el))) {
      for (const p of [el, ...together(el)]) strays.add(p.id);
      return false;
    }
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
    const mine = (parts.get(m.id) ?? []).filter((p) => !partOf.has(p.id));
    const sameGroup = mine.filter((p) => inner(p) === inner(el));
    const own = sameGroup.length ? sameGroup : mine;
    const id = freeId(m.id, used);
    if (!finalId.has(m.id)) finalId.set(m.id, id);
    const bound = boundOf.get(el.id);
    const labelEl = bound ?? own.find((p) => metaOf(p)!.k === "nlabel");
    const icon = own.find((p) => metaOf(p)!.k === "icon");
    // Bloco (#447): o cilindro não tem a figura do ícone, é ele; a forma do código não muda o desenho e vem do metadado.
    const kept = m.iso ? (icon || el.type === "ellipse") && isIconId(m.icon) : icon && isIconId(m.icon);
    const captionEl = own.find((p) => metaOf(p)!.k === "ncaption");
    const caption = captionEl ? content(captionEl) : "";
    let fields: DiagramField[] = [];
    if (table) {
      const badges = new Map(own.filter((p) => metaOf(p)!.k === "nkey").map((p) => [(metaOf(p) as { i: number }).i, p]));
      fields = own
        .filter((p) => metaOf(p)!.k === "nfield")
        .sort((a, b) => (metaOf(a) as { i: number }).i - (metaOf(b) as { i: number }).i)
        .flatMap((p) => fieldNow(p, badges.get((metaOf(p) as { i: number }).i)) ?? []);
    }
    nodes.push({
      id,
      ...(caption ? { caption } : {}),
      label: (labelEl ? content(labelEl) : "") || id,
      icon: kept ? m.icon : undefined,
      ...(m.iso ? (!kept && (m.shape === "decision" || m.shape === "terminal") ? { shape: m.shape } : {}) : !kept && FORM_OF.has(el.type) ? { shape: FORM_OF.get(el.type) } : {}),
      role: roleNow(el, m),
      group: alive(m.group),
      order: Number(m.order) || 0,
      ...(fields.length ? { fields } : {}),
      ...(board ? { cell: cellNow(el, board)! } : {}),
    });
    for (const p of [el, ...own, ...(bound ? [bound] : [])]) {
      partOf.set(p.id, id);
      owned.add(p.id);
    }
  }

  /** Ids, como foram compilados, dos nós que ainda existem. */
  const codeIds = new Set(tiles.map((el) => (metaOf(el) as { id: string }).id));
  // Uma conexão colada junto dos nós dela fica com eles, e o rótulo dela não vale por outra.
  if (strays.size) {
    const stray = (b: unknown) => strays.has(String((b as { elementId?: unknown } | null)?.elementId ?? ""));
    for (const el of live) if (el.type === "arrow" && stray(el.startBinding) && stray(el.endBinding)) for (const p of [el, ...together(el)]) strays.add(p.id);
  }
  const edgeParts = new Map<string, SceneElement[]>();
  for (const el of live) {
    const m = metaOf(el);
    if ((m?.k !== "epill" && m?.k !== "elabel") || strays.has(el.id)) continue;
    (edgeParts.get(m.edge) ?? edgeParts.set(m.edge, []).get(m.edge)!).push(el);
  }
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
    if (strays.has(el.id)) continue;
    // Na grade nada se liga: a seta feita à mão entre dois cartões é só desenho.
    if (board) {
      loose.add(el.id);
      continue;
    }
    if (!from || !to) {
      // Seta do código cujo nó foi apagado sai no próximo "Aplicar". Solta à mão (os dois nós
      // ainda existem) ou feita à mão: fica no desenho, fora do código.
      const orphan = (meta?.k === "edge" || meta?.k === "msg") && !(codeIds.has(meta.from) && codeIds.has(meta.to));
      if (orphan) {
        owned.add(el.id);
        for (const p of edgeParts.get(el.id) ?? []) owned.add(p.id);
      } else loose.add(el.id);
      continue;
    }
    const written = table && meta?.k === "edge" ? meta.ends : undefined;
    const [near, far] = table ? [cardinalityOf(el.startArrowhead, written?.from), cardinalityOf(el.endArrowhead, written?.to)] : [];
    // Na tabela a ponta diz quantos, não o sentido: só uma seta comum feita à mão se lê ao contrário.
    if (meta?.k !== "msg" && !near && !(table && meta) && el.startArrowhead && !el.endArrowhead) [from, to] = [to, from];
    const mine = edgeParts.get(el.id) ?? [];
    const bound = boundOf.get(el.id);
    const labelEl = bound ?? mine.find((p) => metaOf(p)!.k === "elabel");
    const label = labelEl ? content(labelEl) : "";
    edges.push({ from, to, async: (el.strokeStyle ?? "solid") !== "solid", ...(label ? { label } : {}), ...(near || far ? { ends: { ...(near ? { from: near } : {}), ...(far ? { to: far } : {}) } } : {}) });
    for (const p of [el, ...mine, ...(bound ? [bound] : [])]) edgeOf.set(p.id, edges.length - 1);
    if (meta?.k === "edge" || meta?.k === "msg" || meta === null) owned.add(el.id);
    for (const p of [...mine, ...(bound ? [bound] : [])]) owned.add(p.id);
  }

  if (!nodes.length && !groups.length && !grid && !board) return null;

  // Anotações: a que perdeu o alvo sai no próximo "Aplicar", como a conexão de um nó apagado.
  const texts = (k: "ntext" | "mlabel", el: SceneElement, i: number) => {
    const all = live.filter((t) => metaOf(t)?.k === k && (metaOf(t) as { i: number }).i === i);
    return all.find((t) => inner(t) === inner(el)) ?? all[0];
  };
  const byIndex = (k: "note" | "mark") =>
    live.flatMap((el) => (metaOf(el)?.k === k ? [{ el, m: metaOf(el) as unknown as Record<string, unknown> & { i: number } }] : [])).sort((a, b) => a.m.i - b.m.i);
  const cut = (s: string, max: number) => s.slice(0, max).trim();
  const listed = (v: unknown, has: (s: string) => boolean) => (Array.isArray(v) ? v.filter((s): s is string => typeof s === "string" && has(s)) : []);
  const titleEl = sequence ? undefined : live.find((el) => metaOf(el)?.k === "title");
  const title = titleEl ? cut(content(titleEl), DSL_LIMITS.title) : "";
  const notes: DiagramNote[] = (sequence ? [] : byIndex("note")).flatMap(({ el, m }) => {
    const textEl = texts("ntext", el, m.i);
    const text = textEl ? cut(content(textEl), DSL_LIMITS.note) : "";
    if (!text || (m.node !== undefined && !used.has(String(m.node))) || (m.gid !== undefined && !keys.has(String(m.gid)))) return [];
    return [{ text, ...(m.node !== undefined ? { node: String(m.node) } : m.gid !== undefined ? { group: String(m.gid) } : {}) }];
  });
  const highlights: DiagramHighlight[] = (sequence ? [] : byIndex("mark")).flatMap(({ el, m }) => {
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

  return {
    diagram: { lang: doc?.lang === "en" ? "en" : "pt", ...(sequence ? { kind: "sequence" as const } : swimlane ? { kind: "swimlane" as const } : table || grid ? { kind: "table" as const, ...(grid ? { table: grid } : {}) } : board ? { kind: "grid" as const, board } : {}), style: doc?.style ?? {},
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
