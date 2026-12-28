// Layout da raia (#439): uma faixa por grupo, na ordem do código, e os passos em colunas, na ordem das conexões. Sem
// ELK: cada passo fica numa célula (linha da faixa × coluna) e as linhas só andam nos corredores entre as células, então
// nenhuma seta passa sobre um passo. As contas são sobre índices, então o mesmo código dá o mesmo desenho.
//
// Tudo é calculado em dois eixos: `main` é o do processo (a ordem dos passos) e `cross`, o das faixas. Na horizontal
// (`direita`, `esquerda`) `main` é o x; na vertical (`baixo`, `cima`), o y. `esquerda` e `cima` espelham só o `main`.

import { TILE, atOrigin, labelSize, nodeSize, pillWidth, placeLabel, returnEdges, scene, type Box, type Layout } from "./layout.ts";
import type { Diagram, DiagramNode } from "./model.ts";
import { simplify, type Point } from "./route.ts";

/** Espaço entre duas faixas. */
const LANE_GAP = 12;
/** Folga entre a borda da faixa e o primeiro passo dela. */
const LANE_PAD = 16;
/** Espaço entre dois passos empilhados na mesma faixa e coluna. */
const ROW_GAP = 24;
/** Espaço mínimo entre duas colunas. */
const COLUMN_GAP = 40;
/** Distância entre duas linhas paralelas de um corredor. */
const TRACK = 12;
/** Folga dos dois lados do rótulo de uma seta, no corredor. */
const LABEL_PAD = 8;
/** Do traço ao rótulo. */
const LABEL_AWAY = 4;
const PILL_HEIGHT = 20;

/** Um passo nos dois eixos. */
interface Step {
  row: number;
  column: number;
  main: number;
  /** Da linha de centro da célula às duas bordas da caixa. */
  before: number;
  after: number;
  /** Do lado da caixa ao quadrado, por onde a linha entra e sai (o nome pode ser mais largo que o ícone). */
  inset: number;
  /** Lado de cima (à esquerda, na vertical): onde fica o meio do quadrado, e a que distância da linha de centro. */
  top: { main: number; reach: number };
}

/** Trecho que atravessa faixas, num corredor entre colunas. */
interface Vertical {
  gutter: number;
  /** De onde a onde, em ordinais de `cross`. */
  ends: [number, number];
  /** Linhas em que chega pela esquerda e em que sai pela direita: duas setas não podem se sobrepor nelas. */
  left?: number;
  right?: number;
  track: number;
}

/** Trecho que anda ao longo da faixa, num corredor entre linhas. */
interface Horizontal {
  channel: number;
  /** De onde a onde: `2g` é o corredor `g` e `2c + 1`, a coluna `c`. */
  from: number;
  to: number;
  /** O rótulo fica neste trecho: ele reserva lugar. */
  label?: { width: number; height: number };
  track: number;
}

/** O caminho de uma seta, antes de haver coordenadas. */
interface Path {
  /** Sai pelo lado de cima, e não pela frente. */
  up: boolean;
  /** Chega pelo lado de cima. */
  down: boolean;
  first?: Vertical;
  along?: Horizontal;
  last?: Vertical;
}

/**
 * Coluna de cada passo, a partir de 0: uma depois do mais à frente dos que chegam a ele. `back` são as conexões que
 * fechariam um ciclo, lidas na ordem do código: não empurram ninguém.
 */
export const columnsOf = (d: Diagram, back: boolean[]): Map<string, number> => {
  const next = new Map<string, string[]>(d.nodes.map((n) => [n.id, []]));
  const waiting = new Map<string, number>(d.nodes.map((n) => [n.id, 0]));
  d.edges.forEach((e, i) => {
    if (back[i]) return;
    next.get(e.from)!.push(e.to);
    waiting.set(e.to, waiting.get(e.to)! + 1);
  });
  const column = new Map<string, number>(d.nodes.map((n) => [n.id, 0]));
  const ready = d.nodes.filter((n) => !waiting.get(n.id)).map((n) => n.id);
  for (const id of ready) {
    for (const to of next.get(id)!) {
      column.set(to, Math.max(column.get(to)!, column.get(id)! + 1));
      waiting.set(to, waiting.get(to)! - 1);
      if (!waiting.get(to)) ready.push(to);
    }
  }
  return column;
};

const measure = (n: DiagramNode, horizontal: boolean, mirrored: boolean): Omit<Step, "row" | "column"> => {
  const { width, height } = nodeSize(n);
  const middle = n.icon ? TILE / 2 : height / 2;
  if (horizontal) return { main: width, before: middle, after: height - middle, inset: n.icon ? (width - TILE) / 2 : 0, top: { main: width / 2, reach: middle } };
  return { main: height, before: width / 2, after: width / 2, inset: 0, top: { main: mirrored ? height - middle : middle, reach: n.icon ? TILE / 2 : width / 2 } };
};

/** Ordem das linhas de um corredor entre colunas: quem vai mais longe vira primeiro, e assim menos linhas se cruzam. */
const byReach = (a: Vertical, b: Vertical) => {
  const [downA, downB] = [a.ends[1] > a.ends[0], b.ends[1] > b.ends[0]];
  if (downA !== downB) return downA ? -1 : 1;
  const sign = downA ? 1 : -1;
  return sign * (b.ends[1] - a.ends[1]) || sign * (b.ends[0] - a.ends[0]);
};

/**
 * Dá uma raia do corredor a cada trecho. Numa mesma linha, os que chegam pela esquerda viram antes dos que saem pela
 * direita: sem isso, o fim de uma seta correria por cima do começo de outra. Devolve quantas raias usou.
 */
const tracksOf = (verticals: Vertical[]): number => {
  const sorted = [...verticals].sort(byReach);
  const before = new Map<number, Vertical[]>();
  const blocked = new Map<number, number>();
  for (const v of sorted) {
    if (v.left === undefined) continue;
    before.set(v.left, [...(before.get(v.left) ?? []), v]);
    blocked.set(v.left, (blocked.get(v.left) ?? 0) + 1);
  }
  const taken: [number, number][][] = [];
  const waiting = new Set(sorted);
  while (waiting.size) {
    let placed = false;
    for (const v of waiting) {
      if (v.right !== undefined && (blocked.get(v.right) ?? 0) > (v.left === v.right ? 1 : 0)) continue;
      const from = v.right === undefined ? 0 : Math.max(0, ...(before.get(v.right) ?? []).filter((o) => o !== v).map((o) => o.track + 1));
      const [lo, hi] = [Math.min(...v.ends), Math.max(...v.ends)];
      let track = from;
      while (taken[track]?.some(([a, b]) => a <= hi && lo <= b)) track++;
      (taken[track] ??= []).push([lo, hi]);
      v.track = track;
      waiting.delete(v);
      if (v.left !== undefined) blocked.set(v.left, blocked.get(v.left)! - 1);
      placed = true;
      break;
    }
    // Não acontece: `layoutSwimlane` não deixa duas setas esperarem uma pela outra. Se acontecesse, a primeira iria.
    if (!placed) blocked.clear();
  }
  return taken.length;
};

export const layoutSwimlane = (d: Diagram): Layout => {
  const direction = d.style.direction ?? "right";
  const horizontal = direction === "right" || direction === "left";
  const mirrored = direction === "left" || direction === "up";
  const lanes = [...d.groups].sort((a, b) => a.order - b.order);
  const back = returnEdges(d);
  const column = columnsOf(d, back);
  const columns = Math.max(0, ...column.values()) + 1;

  // ---------------------------------------------------------------- células

  // Em cada faixa, um passo por linha e coluna. O passo continua na linha de quem chega a ele, se ela estiver livre.
  const source = new Map<string, string>();
  const groupOf = new Map(d.nodes.map((n) => [n.id, n.group]));
  d.edges.forEach((e, i) => {
    if (!back[i] && !source.has(e.to) && groupOf.get(e.from) === groupOf.get(e.to)) source.set(e.to, e.from);
  });
  const steps = new Map<string, Step>();
  const filled = new Set<number>();
  const cell = (row: number, col: number) => row * columns + col;
  /** Faixa de cada linha; os ordinais de `cross` da linha e dos corredores dos dois lados dela. */
  const rows: { lane: number; ordinal: number; above: number; below: number }[] = [];
  /** Por corredor entre linhas: a faixa e o ordinal; `last` é o de baixo da faixa. */
  const channels: { lane: number; ordinal: number; first: boolean; last: boolean }[] = [];
  let ordinal = 0;
  lanes.forEach((g, lane) => {
    const mine = d.nodes.filter((n) => n.group === g.key).sort((a, b) => column.get(a.id)! - column.get(b.id)! || a.order - b.order);
    const start = rows.length;
    let count = 1;
    for (const n of mine) {
      const col = column.get(n.id)!;
      const from = steps.get(source.get(n.id) ?? "");
      let row = from?.row ?? start;
      if (filled.has(cell(row, col))) for (row = start; filled.has(cell(row, col)); row++);
      filled.add(cell(row, col));
      steps.set(n.id, { row, column: col, ...measure(n, horizontal, mirrored) });
      count = Math.max(count, row - start + 1);
    }
    channels.push({ lane, ordinal: ordinal++, first: true, last: false });
    for (let r = 0; r < count; r++) {
      rows.push({ lane, ordinal: ordinal++, above: channels.length - 1, below: channels.length });
      channels.push({ lane, ordinal: ordinal++, first: false, last: r === count - 1 });
    }
  });

  // ---------------------------------------------------------------- caminhos

  const verticals: Vertical[][] = Array.from({ length: columns + 1 }, () => []);
  const horizontals: Horizontal[][] = channels.map(() => []);
  /** Por corredor: de que linha a que linha uma seta direta obriga outra a esperar. */
  const waits: Map<number, Set<number>>[] = verticals.map(() => new Map());
  const reaches = (g: number, from: number, to: number) => {
    const seen = new Set([from]);
    for (const at of seen) {
      if (at === to) return true;
      for (const n of waits[g].get(at) ?? []) seen.add(n);
    }
    return false;
  };
  const vertical = (gutter: number, ends: [number, number], left?: number, right?: number): Vertical => {
    const v: Vertical = { gutter, ends, left, right, track: 0 };
    verticals[gutter].push(v);
    return v;
  };
  /** Vai de uma linha a outra num trecho só, se nenhuma outra seta do corredor precisar do contrário. */
  const direct = (gutter: number, from: number, to: number): Vertical | undefined => {
    if (reaches(gutter, from, to)) return undefined;
    waits[gutter].set(to, (waits[gutter].get(to) ?? new Set()).add(from));
    return vertical(gutter, [rows[from].ordinal, rows[to].ordinal], from, to);
  };
  const along = (channel: number, from: number, to: number): Horizontal => {
    const h: Horizontal = { channel, from: Math.min(from, to), to: Math.max(from, to), track: 0 };
    horizontals[channel].push(h);
    return h;
  };
  /** As células vazias entre duas colunas, numa linha, ficam para uma seta só. */
  const claim = (row: number, from: number, to: number) => {
    for (let c = from; c < to; c++) if (filled.has(cell(row, c))) return false;
    for (let c = from; c < to; c++) filled.add(cell(row, c));
    return true;
  };
  const free = (row: number, from: number, to: number) => {
    for (let c = from; c < to; c++) if (filled.has(cell(row, c))) return false;
    return true;
  };
  const straight = new Set<string>();
  /** Passos de onde alguma seta de volta sai por cima: nenhuma outra chega por ali. */
  const leaving = new Set(d.edges.filter((_, i) => back[i]).map((e) => e.from));

  const paths = d.edges.map((e, i): Path => {
    const a = steps.get(e.from)!;
    const b = steps.get(e.to)!;
    if (back[i]) {
      // De volta: sai por cima e anda no corredor de cima da linha. Na mesma linha, desce no destino; senão entra pela frente dele.
      const channel = rows[a.row].above;
      if (a.row === b.row && e.from !== e.to && !leaving.has(e.to)) return { up: true, down: true, along: along(channel, 2 * a.column + 1, 2 * b.column + 1) };
      return { up: true, down: false, along: along(channel, 2 * a.column + 1, 2 * b.column), last: vertical(b.column, [channels[channel].ordinal, rows[b.row].ordinal], undefined, b.row) };
    }
    const plain = { up: false, down: false };
    const [out, into] = [a.column + 1, b.column];
    if (a.row === b.row) {
      const key = `${e.from} ${e.to}`;
      if (!straight.has(key) && claim(a.row, out, into)) {
        straight.add(key);
        return plain;
      }
    } else {
      // Pela linha da origem até a coluna do destino, ou pela do destino desde a coluna da origem.
      if (free(a.row, out, into)) {
        const v = direct(into, a.row, b.row);
        if (v) {
          claim(a.row, out, into);
          return { ...plain, first: v };
        }
      }
      if (into > out && free(b.row, out, into)) {
        const v = direct(out, a.row, b.row);
        if (v) {
          claim(b.row, out, into);
          return { ...plain, first: v };
        }
      }
    }
    // Com um passo no caminho: anda no corredor ao lado da linha do destino.
    const channel = b.row > a.row ? rows[b.row].above : rows[b.row].below;
    return {
      ...plain,
      first: vertical(out, [rows[a.row].ordinal, channels[channel].ordinal], a.row),
      along: along(channel, 2 * out, 2 * into),
      last: vertical(into, [channels[channel].ordinal, rows[b.row].ordinal], undefined, b.row),
    };
  });

  // ---------------------------------------------------------------- rótulos

  // O rótulo fica no trecho que é só daquela seta: junto do destino, ou da origem. Quando os dois são de várias, ele vai
  // para o corredor, com lugar reservado.
  const leaves = new Map<string, number>();
  const arrives = new Map<string, number>();
  const count = (map: Map<string, number>, id: string) => map.set(id, (map.get(id) ?? 0) + 1);
  d.edges.forEach((e, i) => {
    if (!paths[i].up) count(leaves, e.from);
    if (!paths[i].down) count(arrives, e.to);
  });
  const sizes = d.edges.map((e) => {
    if (!e.label) return undefined;
    const { width, height } = labelSize(e.label);
    return { width, height, main: horizontal ? width : height, cross: horizontal ? height : width };
  });
  /** Quanto cada corredor guarda para os rótulos, do lado de quem sai e do lado de quem chega. */
  const room = verticals.map(() => ({ out: 0, into: 0 }));
  const rowLabel = rows.map(() => 0);
  const spots = d.edges.map((e, i): "out" | "into" | undefined => {
    const size = sizes[i];
    if (!size) return undefined;
    const [a, b] = [steps.get(e.from)!, steps.get(e.to)!];
    const side = !paths[i].down && arrives.get(e.to) === 1 ? "into" : !paths[i].up && leaves.get(e.from) === 1 ? "out" : undefined;
    if (!side) {
      if (paths[i].along) paths[i].along!.label = { width: size.width, height: size.height };
      return undefined;
    }
    const [gutter, row] = side === "into" ? [b.column, b.row] : [a.column + 1, a.row];
    room[gutter][side] = Math.max(room[gutter][side], size.main + 2 * LABEL_PAD);
    rowLabel[row] = Math.max(rowLabel[row], size.cross + LABEL_AWAY + 2);
    return side;
  });

  // ---------------------------------------------------------------- coordenadas

  const pills = lanes.map((g) => pillWidth(g.name));
  const header = horizontal ? Math.max(0, ...pills) + 2 * LANE_PAD : PILL_HEIGHT + 2 * LANE_PAD;

  const wide = Array<number>(columns).fill(0);
  for (const s of steps.values()) wide[s.column] = Math.max(wide[s.column], s.main);
  /** Onde começa cada corredor e cada coluna, sem espelhar. */
  const gutterAt: number[] = [];
  const columnAt: number[] = [];
  let main = 0;
  for (let g = 0; g <= columns; g++) {
    gutterAt.push(main);
    const tracks = tracksOf(verticals[g]);
    const outer = g === 0 || g === columns;
    main += room[g].out + room[g].into + Math.max(outer ? LANE_PAD : COLUMN_GAP, (tracks + 1) * TRACK);
    columnAt.push(main);
    main += wide[g] ?? 0;
  }
  const length = main;

  // Corredor entre linhas: a mais curta mais perto da linha de passos. O de baixo da faixa cresce para baixo; os outros, para cima.
  const channelSize: number[] = [];
  const trackAt: number[][] = [];
  channels.forEach((c, k) => {
    const taken: { from: number; to: number }[][] = [];
    const extra: number[] = [];
    for (const h of [...horizontals[k]].sort((a, b) => a.to - a.from - (b.to - b.from))) {
      let track = 0;
      while (taken[track]?.some((o) => o.from <= h.to && h.from <= o.to)) track++;
      (taken[track] ??= []).push(h);
      h.track = track;
      extra[track] = Math.max(extra[track] ?? 0, h.label ? (horizontal ? h.label.height : h.label.width) + 2 * LABEL_AWAY : 0);
    }
    // Do lado da linha de passos para fora; o rótulo fica em cima do traço (à direita, na vertical).
    let used = 0;
    const at = extra.map((space) => {
      const inner = c.last === horizontal ? space : 0;
      const here = used + TRACK + inner;
      used = here + space - inner;
      return here;
    });
    channelSize.push(Math.max(c.first || c.last ? LANE_PAD : ROW_GAP, at.length ? used + TRACK : 0));
    trackAt.push(at);
  });

  const channelAt: number[] = [];
  const centre: number[] = [];
  const laneAt: { from: number; size: number }[] = [];
  let cross = 0;
  let k = 0;
  let r = 0;
  const before = rows.map(() => TILE / 2);
  const after = rows.map(() => TILE / 2);
  for (const s of steps.values()) {
    before[s.row] = Math.max(before[s.row], s.before);
    after[s.row] = Math.max(after[s.row], s.after);
  }
  rowLabel.forEach((size, row) => {
    const side = horizontal ? before : after;
    side[row] = Math.max(side[row], size);
  });
  lanes.forEach((_, lane) => {
    const from = cross;
    // Na vertical a etiqueta fica no alto da coluna: a faixa não pode ser mais estreita que ela.
    let need = 0;
    for (let i = k; channels[i]?.lane === lane; i++) need += channelSize[i];
    for (let i = r; rows[i]?.lane === lane; i++) need += before[i] + after[i];
    const spare = horizontal ? 0 : Math.max(0, pills[lane] + 2 * LANE_PAD - need) / 2;
    cross += spare;
    channelAt.push(cross);
    cross += channelSize[k++];
    for (; rows[r]?.lane === lane; r++) {
      centre.push(cross + before[r]);
      cross += before[r] + after[r];
      channelAt.push(cross);
      cross += channelSize[k++];
    }
    cross += spare;
    laneAt.push({ from, size: cross - from });
    cross += LANE_GAP;
  });

  const flip = (m: number) => header + (mirrored ? length - m : m);
  const point = (m: number, c: number): Point => (horizontal ? [flip(m), c] : [c, flip(m)]);
  const box = (m: number, c: number, size: { main: number; cross: number }): Box => {
    const m0 = mirrored ? flip(m + size.main) : flip(m);
    return horizontal ? { x: m0, y: c, width: size.main, height: size.cross } : { x: c, y: m0, width: size.cross, height: size.main };
  };
  const startOf = (s: Step) => columnAt[s.column] + (wide[s.column] - s.main) / 2;
  const mainOf = (v: Vertical) => gutterAt[v.gutter] + room[v.gutter].out + TRACK * (v.track + 1);
  const crossOf = (h: Horizontal) => (channels[h.channel].last ? channelAt[h.channel] + trackAt[h.channel][h.track] : channelAt[h.channel] + channelSize[h.channel] - trackAt[h.channel][h.track]);

  const out: Layout = { nodes: {}, groups: {}, edges: [], pills: {} };
  for (const n of d.nodes) {
    const s = steps.get(n.id)!;
    out.nodes[n.id] = box(startOf(s), centre[s.row] - s.before, { main: s.main, cross: s.before + s.after });
  }
  lanes.forEach((g, i) => {
    const { from, size } = laneAt[i];
    out.groups[g.key] = horizontal ? { x: 0, y: from, width: header + length, height: size } : { x: from, y: 0, width: size, height: header + length };
  });

  out.edges = d.edges.map((e, i) => {
    const [a, b] = [steps.get(e.from)!, steps.get(e.to)!];
    const { up, down, first, along: h, last } = paths[i];
    const points: Point[] = [];
    // Na vertical espelhada o meio do quadrado já veio contado do outro lado.
    const topOf = (s: Step) => startOf(s) + s.top.main;
    if (up) points.push(point(topOf(a), centre[a.row] - a.top.reach), point(topOf(a), crossOf(h!)));
    else points.push(point(startOf(a) + a.main - a.inset, centre[a.row]));
    if (first) points.push(point(mainOf(first), centre[a.row]), point(mainOf(first), h ? crossOf(h) : centre[b.row]));
    if (last) points.push(point(mainOf(last), crossOf(h!)), point(mainOf(last), centre[b.row]));
    if (down) points.push(point(topOf(b), crossOf(h!)), point(topOf(b), centre[b.row] - b.top.reach));
    else points.push(point(startOf(b) + b.inset, centre[b.row]));
    const size = sizes[i];
    const spot = spots[i];
    if (!size || !spot) return { points: simplify(points) };
    const [gutter, row] = spot === "into" ? [b.column, b.row] : [a.column + 1, a.row];
    const middle = spot === "into" ? columnAt[gutter] - room[gutter].into / 2 : gutterAt[gutter] + room[gutter].out / 2;
    const c = horizontal ? centre[row] - LABEL_AWAY - size.cross : centre[row] + LABEL_AWAY + 2;
    return { points: simplify(points), label: box(middle - size.main / 2, c, size) };
  });

  // Os rótulos que sobraram procuram lugar ao lado da própria linha, longe de passo, de outro rótulo e de outra linha.
  const pillOf = (key: string, i: number): Box => {
    const lane = out.groups[key];
    const x = horizontal ? lane.x + (header - pills[i]) / 2 : lane.x + (lane.width - pills[i]) / 2;
    return { x, y: horizontal ? lane.y + (lane.height - PILL_HEIGHT) / 2 : lane.y + LANE_PAD, width: pills[i], height: PILL_HEIGHT };
  };
  if (spots.some((s, i) => !s && sizes[i])) {
    const drawn = scene(Object.values(out.nodes));
    lanes.forEach((g, i) => drawn.name(pillOf(g.key, i)));
    for (const e of out.edges) {
      drawn.line(e.points);
      if (e.label) drawn.name(e.label);
    }
    out.edges.forEach((e, i) => {
      const size = sizes[i];
      if (!size || e.label) return;
      const h = paths[i].along;
      const at = h && crossOf(h);
      // No meio do trecho do corredor, onde o lugar foi reservado.
      const inner = at === undefined ? undefined : e.points.filter((p) => Math.abs((horizontal ? p[1] : p[0]) - at) < 0.01);
      const middle = inner?.length ? (horizontal ? (inner[0][0] + inner[inner.length - 1][0]) / 2 : (inner[0][1] + inner[inner.length - 1][1]) / 2) : 0;
      const preferred = at === undefined ? undefined : horizontal ? { x: middle - size.width / 2, y: at - LABEL_AWAY - size.height, width: size.width, height: size.height } : { x: at + LABEL_AWAY, y: middle - size.height / 2, width: size.width, height: size.height };
      e.label = placeLabel(e.points, { width: size.width, height: size.height }, drawn, preferred);
      drawn.name(e.label);
    });
  }
  atOrigin(out);
  lanes.forEach((g, i) => (out.pills![g.key] = pillOf(g.key, i)));
  return out;
};
