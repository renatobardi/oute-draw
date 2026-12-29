// Tabela (#440): entidades com campos e relações, ou uma tabela simples de colunas e linhas.
//
// Sem ELK: cada entidade fica numa célula (linha × coluna) e as relações só andam nos corredores entre as células, então
// nenhuma passa sobre uma entidade. As contas são sobre índices, então o mesmo código dá o mesmo desenho.

import { HAND_TEXT_MAX, NODE_TEXT_MAX, TILE, atOrigin, labelSize, returnEdges, textWidth, type Layout } from "./layout.ts";
import type { Cardinality, Diagram, DiagramField, DiagramNode, DiagramTable } from "./model.ts";
import { simplify, type Point } from "./route.ts";
import { columnsOf } from "./swimlane.ts";

/** O id do quadro da tabela simples no desenho: ela não tem nós. */
export const TABLE_ID = "tabela";
/** Altura de um campo ou de uma célula: cabe o maior texto do estilo, porque trocar o estilo não refaz o layout. */
export const ROW = 28;
/** Altura do nome da entidade. */
export const HEADER = 34;
export const PAD = 12;
/** Texto da marca de chave (PK, FK), do tamanho das etiquetas de grupo. */
export const KEY_TEXT = 10;
const BOTTOM = 6;
const MIN_WIDTH = 140;

// ---------------------------------------------------------------- pontas

/**
 * A ponta do canvas de cada cardinalidade. O canvas desta versão tem pé de galinha para um, muitos, e um ou muitos; não
 * tem o par "círculo e traço" nem "círculo e pé": `0..1` é o círculo e `0..*`, o pé sem traço. As quatro se distinguem.
 */
export const HEAD_OF: Record<Cardinality, string> = { "1": "crowfoot_one", "0..1": "circle_outline", "1..*": "crowfoot_one_or_many", "0..*": "crowfoot_many", "*": "crowfoot_many" };

const CARD_OF = new Map<unknown, Cardinality>([
  ["crowfoot_one", "1"],
  ["bar", "1"],
  ["circle_outline", "0..1"],
  ["circle", "0..1"],
  ["dot", "0..1"],
  ["crowfoot_one_or_many", "1..*"],
  ["crowfoot_many", "0..*"],
]);

/** A cardinalidade que a ponta do desenho diz: a escrita, se ainda é ela; senão a da ponta que a pessoa escolheu. */
export const cardinalityOf = (head: unknown, written: unknown): Cardinality | undefined =>
  typeof written === "string" && HEAD_OF[written as Cardinality] === head ? (written as Cardinality) : CARD_OF.get(head);

/** Vão entre a ponta e a entidade: o círculo é pintado em volta da ponta e entraria nela. */
export const gapOf = (c: Cardinality | undefined) => (c === "0..1" ? 4 : 1);

// ---------------------------------------------------------------- tamanhos

/** A largura de um texto em qualquer tipo e tamanho do estilo. */
export const reserved = (text: string) => Math.max(textWidth(text, NODE_TEXT_MAX), textWidth(text, NODE_TEXT_MAX, true), textWidth(text, HAND_TEXT_MAX));

/** O campo como o desenho o mostra: a chave vai numa marca à parte. */
export const fieldText = (f: Pick<DiagramField, "name" | "type">) => (f.type ? `${f.name}: ${f.type}` : f.name);
export const keyText = (f: Pick<DiagramField, "key" | "ref">) => [f.key && "PK", f.ref && "FK"].filter(Boolean).join(" ");

/** Largura da coluna das marcas de chave; sem nenhuma, 0. */
export const keyWidth = (n: DiagramNode) => {
  const widest = Math.max(0, ...(n.fields ?? []).map((f) => (f.key || f.ref ? textWidth(keyText(f), KEY_TEXT, true) : 0)));
  return widest && widest + 8;
};

const entitySize = (n: DiagramNode) => {
  const fields = n.fields ?? [];
  let text = reserved(n.label);
  const keys = keyWidth(n);
  for (const f of fields) text = Math.max(text, keys + reserved(fieldText(f)));
  return { width: Math.max(MIN_WIDTH, text + 2 * PAD), height: fields.length ? HEADER + fields.length * ROW + BOTTOM : TILE };
};

// ---------------------------------------------------------------- tabela simples

const layoutGrid = (t: DiagramTable): NonNullable<Layout["grid"]> => {
  const xs = [0];
  t.columns.forEach((name, c) => {
    let widest = reserved(name);
    for (const r of t.rows) widest = Math.max(widest, reserved(r[c]));
    xs.push(xs[c] + Math.max(64, widest + 2 * PAD));
  });
  const ys = [0, HEADER, ...t.rows.map((_, r) => HEADER + ROW * (r + 1))];
  return { box: { x: 0, y: 0, width: xs[xs.length - 1], height: ys[ys.length - 1] }, xs, ys };
};

// ---------------------------------------------------------------- entidades

/** Distância entre duas pontas do mesmo lado: o pé de galinha tem 17 px e o nome da relação, 20. */
export const PITCH = 24;
/** A primeira ponta, a partir do alto da entidade. */
const FIRST = HEADER / 2;
/** Trecho reto entre a entidade e a primeira curva: o pé de galinha só sai inteiro com 40 px, fora o canto arredondado. */
const FOOT = 46;
/** Distância entre duas linhas paralelas de um corredor. */
const TRACK = 12;
const COLUMN_GAP = 96;
const ROW_GAP = 40;
/** Folga dos dois lados do nome de uma relação. */
const LABEL_PAD = 6;

interface Cell {
  row: number;
  column: number;
}

/** Trecho em pé, no corredor à esquerda da coluna `gutter`. */
interface Upright {
  gutter: number;
  from: number;
  to: number;
  track: number;
}

/** Trecho deitado, no corredor em cima da linha `channel`, de um corredor em pé a outro. */
interface Flat {
  channel: number;
  from: number;
  to: number;
  track: number;
}

/** Uma ponta de relação: o corredor em que sai, o lado e a posição na altura da entidade. */
interface End {
  node: string;
  gutter: number;
  row: number;
  /** A entidade fica à esquerda do corredor. */
  left: boolean;
  slot: number;
  /** Para que linha vai: as que sobem saem mais em cima. */
  towards: number;
}

const push = <K, V>(map: Map<K, V[]>, key: K, value: V) => {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
};

/**
 * A célula de cada entidade: a coluna vem da ordem das relações, como na raia, e uma coluna comprida se divide. As
 * entidades sem relação ficam no fim. Para baixo e para cima, linhas e colunas trocam de papel.
 */
const place = (d: Diagram): Map<string, Cell> => {
  const near = new Map<string, string[]>();
  for (const e of d.edges) {
    if (e.from === e.to) continue;
    push(near, e.from, e.to);
    push(near, e.to, e.from);
  }
  const column = columnsOf(d, returnEdges(d));
  const layers = new Map<number, DiagramNode[]>();
  for (const n of d.nodes) push(layers, near.has(n.id) ? column.get(n.id)! : Infinity, n);
  const tall = Math.max(3, Math.ceil(Math.sqrt(d.nodes.length)));
  const at = new Map<string, [number, number]>();
  let main = 0;
  for (const key of [...layers.keys()].sort((a, b) => a - b)) {
    // Perto da média das linhas dos vizinhos já postos; empate, a ordem do código.
    const mean = new Map(
      layers.get(key)!.map((n) => {
        const placed = (near.get(n.id) ?? []).flatMap((id) => (at.has(id) ? [at.get(id)![1]] : []));
        return [n.id, placed.length ? placed.reduce((a, b) => a + b, 0) / placed.length : 0];
      }),
    );
    const sorted = [...layers.get(key)!].sort((a, b) => mean.get(a.id)! - mean.get(b.id)! || a.order - b.order);
    sorted.forEach((n, i) => at.set(n.id, [main + Math.floor(i / tall), i % tall]));
    main += Math.ceil(sorted.length / tall);
  }
  const direction = d.style.direction ?? "right";
  const across = direction === "right" || direction === "left";
  const mirrored = direction === "left" || direction === "up";
  const cells = new Map<string, Cell>();
  for (const [id, [m, c]] of at) {
    const along = mirrored ? main - 1 - m : m;
    cells.set(id, across ? { row: c, column: along } : { row: along, column: c });
  }
  return cells;
};

const layoutEntities = (d: Diagram): Layout => {
  const cells = place(d);
  const rows = Math.max(0, ...[...cells.values()].map((c) => c.row + 1));
  const columns = Math.max(0, ...[...cells.values()].map((c) => c.column + 1));
  const sizes = new Map(d.nodes.map((n) => [n.id, entitySize(n)]));

  // Por que lado cada relação sai e chega: pelo que olha para a outra; na mesma coluna, os dois pela direita.
  const ends = d.edges.map((e): [End, End] => {
    const [a, b] = [cells.get(e.from)!, cells.get(e.to)!];
    const end = (node: string, at: Cell, other: Cell): End => {
      const right = other.column >= at.column;
      return { node, gutter: right ? at.column + 1 : at.column, row: at.row, left: right, slot: 0, towards: other.row };
    };
    return [end(e.from, a, b), end(e.to, b, a)];
  });

  // ---------------------------------------------------------------- altura das pontas

  // Cada ponta de um corredor, numa linha, tem uma altura só dela: assim o começo de uma relação não corre por cima do fim
  // de outra. As que ligam vizinhas da mesma linha usam uma altura só, e saem retas.
  const used = new Map<string, Set<number>>();
  const at = (e: End) => `${e.gutter} ${e.row}`;
  const free = (key: string) => {
    const taken = used.get(key) ?? used.set(key, new Set()).get(key)!;
    let slot = 0;
    while (taken.has(slot)) slot++;
    taken.add(slot);
    return slot;
  };
  const straight = ends.map(([a, b]) => a.node !== b.node && a.gutter === b.gutter && a.row === b.row && a.left !== b.left);
  const sides = new Map<string, End[]>();
  ends.forEach(([a, b], i) => {
    if (straight[i]) a.slot = b.slot = free(at(a));
    else for (const e of [a, b]) push(sides, `${e.node} ${e.left}`, e);
  });
  // Quem tem menos relações escolhe antes, para a altura de uma entidade pequena não crescer por causa da vizinha.
  for (const list of [...sides.values()].sort((a, b) => a.length - b.length)) {
    const slots = list.map((e) => free(at(e))).sort((a, b) => a - b);
    [...list].sort((a, b) => a.towards - b.towards).forEach((e, i) => (e.slot = slots[i]));
  }
  const heights = Array<number>(rows).fill(0);
  for (const e of ends.flat()) {
    const size = sizes.get(e.node)!;
    size.height = Math.max(size.height, FIRST + PITCH * e.slot + FIRST);
  }
  for (const [id, { row }] of cells) heights[row] = Math.max(heights[row], sizes.get(id)!.height);

  // ---------------------------------------------------------------- corredores

  const uprights: Upright[][] = Array.from({ length: columns + 1 }, () => []);
  const flats: Flat[][] = Array.from({ length: rows + 1 }, () => []);
  const flatOf = ends.map(([a, b]): Flat | undefined => {
    if (a.gutter === b.gutter) return undefined;
    // Ao lado da linha do destino, do lado de quem vem.
    const flat = { channel: b.row < a.row ? b.row + 1 : b.row, from: Math.min(a.gutter, b.gutter), to: Math.max(a.gutter, b.gutter), track: 0 };
    flats[flat.channel].push(flat);
    return flat;
  });
  const rowAt: number[] = [];
  const channelAt: number[] = [];
  let y = 0;
  flats.forEach((list, k) => {
    const taken: Flat[][] = [];
    for (const f of [...list].sort((a, b) => a.to - a.from - (b.to - b.from))) {
      let track = 0;
      while (taken[track]?.some((o) => o.from <= f.to && f.from <= o.to)) track++;
      (taken[track] ??= []).push(f);
      f.track = track;
    }
    channelAt.push(y);
    y += Math.max(ROW_GAP, (taken.length + 1) * TRACK);
    rowAt.push(y);
    y += heights[k] ?? 0;
  });
  const heightOf = (e: End) => rowAt[e.row] + FIRST + PITCH * e.slot;
  const flatAt = (f: Flat) => channelAt[f.channel] + TRACK * (f.track + 1);

  const upright = (gutter: number, from: number, to: number): Upright => {
    const u = { gutter, from, to, track: 0 };
    uprights[gutter].push(u);
    return u;
  };
  const turns = ends.map(([a, b], i): Upright[] => {
    if (straight[i]) return [];
    const flat = flatOf[i];
    if (!flat) return [upright(a.gutter, heightOf(a), heightOf(b))];
    return [upright(a.gutter, heightOf(a), flatAt(flat)), upright(b.gutter, flatAt(flat), heightOf(b))];
  });

  // O nome fica em cima da própria linha, no trecho que sai da origem: a altura dele é só dela.
  const names = d.edges.map((e) => (e.label ? labelSize(e.label) : undefined));
  const room = uprights.map(() => ({ left: 0, right: 0 }));
  names.forEach((size, i) => {
    if (!size) return;
    const [a] = ends[i];
    const side = a.left ? "left" : "right";
    room[a.gutter][side] = Math.max(room[a.gutter][side], size.width + 2 * LABEL_PAD);
  });

  const wide = Array<number>(columns).fill(0);
  for (const [id, { column }] of cells) wide[column] = Math.max(wide[column], sizes.get(id)!.width);
  const columnAt: number[] = [];
  const gutterAt: number[] = [];
  let x = 0;
  uprights.forEach((list, g) => {
    // Descendo, quem começa mais embaixo vira primeiro; subindo, quem começa mais em cima: assim menos linhas se cruzam.
    const down = (u: Upright) => u.to > u.from;
    list.sort((a, b) => Number(down(b)) - Number(down(a)) || (down(a) ? b.from - a.from : a.from - b.from));
    const placed: { lo: number; hi: number }[][] = [];
    for (const u of list) {
      const [lo, hi] = [Math.min(u.from, u.to) - LABEL_PAD, Math.max(u.from, u.to) + LABEL_PAD];
      let track = 0;
      while (placed[track]?.some((o) => o.lo <= hi && lo <= o.hi)) track++;
      (placed[track] ??= []).push({ lo, hi });
      u.track = track;
    }
    gutterAt.push(x);
    const need = 2 * FOOT + room[g].left + room[g].right + (placed.length ? (placed.length + 1) * TRACK : 0);
    x += g === 0 || g === columns ? need : Math.max(COLUMN_GAP, need);
    columnAt.push(x);
    x += wide[g] ?? 0;
  });
  const turnAt = (u: Upright) => gutterAt[u.gutter] + FOOT + room[u.gutter].left + TRACK * (u.track + 1);

  // ---------------------------------------------------------------- coordenadas

  const out: Layout = { nodes: {}, groups: {}, edges: [] };
  for (const n of d.nodes) {
    const { row, column } = cells.get(n.id)!;
    const size = sizes.get(n.id)!;
    out.nodes[n.id] = { x: columnAt[column] + (wide[column] - size.width) / 2, y: rowAt[row], ...size };
  }
  const tip = (e: End, c: Cardinality | undefined): Point => {
    const box = out.nodes[e.node];
    const away = c === "0..1" ? gapOf(c) : 0;
    return [e.left ? box.x + box.width + away : box.x - away, heightOf(e)];
  };
  out.edges = d.edges.map((e, i) => {
    const [a, b] = ends[i];
    const points: Point[] = [tip(a, e.ends?.from)];
    for (const u of turns[i]) points.push([turnAt(u), u.from], [turnAt(u), u.to]);
    points.push(tip(b, e.ends?.to));
    const size = names[i];
    if (!size) return { points: simplify(points) };
    const start = a.left ? gutterAt[a.gutter] + FOOT + LABEL_PAD : columnAt[a.gutter] - FOOT - LABEL_PAD - size.width;
    return { points: simplify(points), label: { x: start, y: heightOf(a) - size.height / 2, ...size } };
  });
  return atOrigin(out);
};

export const layoutTable = (d: Diagram): Layout => (d.table ? { nodes: {}, groups: {}, edges: [], grid: layoutGrid(d.table) } : layoutEntities(d));
