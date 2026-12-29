// Desvio das ligações de volta: um índice de caixas e de trechos, e uma grade única por diagrama
// onde a busca (A* guloso) acha caminhos ortogonais. Sem relógio e sem sorteio: o mesmo código dá
// o mesmo desenho. O servidor roda isto num interpretador lento, então nada aqui é refeito a cada
// ligação.

import type { Box } from "./layout.ts";

export type Point = [number, number];
export type Segment = [Point, Point];
export type Side = "top" | "right" | "bottom" | "left";
export interface Port {
  side: Side;
  /** No quadrado ou na borda do nó. */
  at: Point;
  /** Já fora da caixa. */
  out: Point;
}

const BEND_COST = 24;
const SIDE_COST = 48;
/**
 * A segunda busca, a que tenta não usar a ponta de uma linha entre os mesmos dois nós, só roda em
 * grade de até `TWIN_MAX_POINTS` pontos: o diagrama grande já chega perto do tempo do servidor e
 * não paga por ela. Os outros dois tetos são o de cada ligação e o do diagrama, em estados.
 */
export const TWIN_MAX_POINTS = 40_000;
const TWIN_WORK = 2_000;
const TWIN_DIAGRAM_WORK = 10_000;
/** Andar em cima de outra linha custa este tanto a mais por px; rente a uma caixa, o seguinte. */
const SHARED_COST = 1;
const NEAR_COST = 0.5;
/** Peso da distância que falta: acima de 1 a busca vai mais direto à chegada e visita bem menos. */
const GREED = 2.5;
/** A linha passa a pelo menos `CLEAR` de cada caixa, e prefere passar a `ROOMY`. */
export const CLEAR = 2;
export const ROOMY = 10;
/** Distância máxima entre duas linhas da grade: sempre há uma entre dois nomes afastados. */
const PITCH = 16;
/**
 * Acima do teto de memória a grade engrossa: o vão máximo dobra até caber (#125). As linhas das
 * caixas e dos pontos ficam; só as de enchimento rareiam.
 */
const COARSE_PITCHES = [PITCH, 2 * PITCH, 4 * PITCH, 8 * PITCH, 16 * PITCH];

/** O segmento (ortogonal) passa por dentro da caixa; encostar na borda não conta. */
export const crosses = ([p, q]: Segment, b: Box) =>
  Math.min(p[0], q[0]) < b.x + b.width && Math.max(p[0], q[0]) > b.x && Math.min(p[1], q[1]) < b.y + b.height && Math.max(p[1], q[1]) > b.y;

export const overlapping = (a: Box, b: Box) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

export const segments = (points: Point[]): Segment[] => points.slice(1).map((p, i) => [points[i], p]);

const CELL = 128;
/** Acima disto, o que é enorme (ou está longe demais) não se espalha pelos ladrilhos: seriam milhões por peça. */
const MANY_CELLS = 1024;

/** Índice por ladrilhos: acha o que está perto de um retângulo sem olhar o diagrama inteiro. */
export const spatial = <T>() => {
  const cells = new Map<number, T[]>();
  const all: T[] = [];
  /** Os enormes, conferidos um a um em toda pergunta. */
  const huge: T[] = [];
  const span = (from: number, to: number) => Math.floor(to / CELL) - Math.floor(from / CELL) + 1;
  const wide = (x1: number, y1: number, x2: number, y2: number) => span(x1, x2) * span(y1, y2) > MANY_CELLS || ![x1, y1, x2, y2].every(Number.isFinite);
  const each = (x1: number, y1: number, x2: number, y2: number, visit: (key: number) => boolean) => {
    for (let i = Math.floor(x1 / CELL); i <= Math.floor(x2 / CELL); i++) {
      for (let j = Math.floor(y1 / CELL); j <= Math.floor(y2 / CELL); j++) if (visit(i * 100_003 + j)) return true;
    }
    return false;
  };
  return {
    add(item: T, x1: number, y1: number, x2: number, y2: number) {
      all.push(item);
      if (wide(x1, y1, x2, y2)) {
        huge.push(item);
        return;
      }
      each(x1, y1, x2, y2, (key) => {
        const list = cells.get(key);
        if (list) list.push(item);
        else cells.set(key, [item]);
        return false;
      });
    },
    /** Algum item dos ladrilhos do retângulo, ou um dos enormes, passa no teste. */
    some(x1: number, y1: number, x2: number, y2: number, test: (item: T) => boolean) {
      if (wide(x1, y1, x2, y2)) return all.some(test);
      return huge.some(test) || each(x1, y1, x2, y2, (key) => cells.get(key)?.some(test) ?? false);
    },
  };
};

/** Índice de caixas. */
export const boxIndex = (initial: Box[] = []) => {
  const index = spatial<Box>();
  const add = (b: Box) => index.add(b, b.x, b.y, b.x + b.width, b.y + b.height);
  initial.forEach(add);
  return {
    add,
    /** A primeira pergunta de quem coloca um nome: a caixa (com folga `room`) encosta em outra? */
    overlaps(b: Box, room = 0, but?: Box) {
      const grown = { x: b.x - room, y: b.y - room, width: b.width + 2 * room, height: b.height + 2 * room };
      return index.some(grown.x, grown.y, grown.x + grown.width, grown.y + grown.height, (o) => o !== but && overlapping(grown, o));
    },
    crossed(s: Segment, but: Box[] = []) {
      const [[x1, y1], [x2, y2]] = s;
      return index.some(Math.min(x1, x2), Math.min(y1, y2), Math.max(x1, x2), Math.max(y1, y2), (o) => !but.includes(o) && crosses(s, o));
    },
  };
};
export type BoxIndex = ReturnType<typeof boxIndex>;

/** Índice de trechos de linha. */
export const lineIndex = () => {
  const index = spatial<Segment>();
  return {
    add(points: Point[]) {
      for (const s of segments(points)) {
        const [[x1, y1], [x2, y2]] = s;
        index.add(s, Math.min(x1, x2), Math.min(y1, y2), Math.max(x1, x2), Math.max(y1, y2));
      }
    },
    crosses: (b: Box) => index.some(b.x, b.y, b.x + b.width, b.y + b.height, (s) => crosses(s, b)),
  };
};

/** Primeiro índice de `list` (crescente) com valor maior que `value`. */
const after = (list: number[], value: number) => {
  let lo = 0;
  let hi = list.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (list[mid] <= value) lo = mid + 1;
    else hi = mid;
  }
  return lo;
};

/** Ordena, tira os repetidos e enche os vãos maiores que `pitch`. */
const lines = (sorted: number[], pitch: number) => {
  const out: number[] = [];
  for (const v of sorted) {
    const last = out[out.length - 1];
    if (last === v) continue;
    if (last !== undefined) {
      const parts = Math.ceil((v - last) / pitch);
      for (let i = 1; i < parts; i++) out.push(last + ((v - last) * i) / parts);
    }
    out.push(v);
  }
  return out;
};

/** Fila de prioridade mínima (heap binário), em duas listas para não criar um par por entrada. */
const heap = () => {
  const costs: number[] = [];
  const items: number[] = [];
  return {
    clear() {
      costs.length = 0;
      items.length = 0;
    },
    push(cost: number, item: number) {
      let i = costs.length;
      while (i > 0) {
        const up = (i - 1) >> 1;
        if (costs[up] <= cost) break;
        costs[i] = costs[up];
        items[i] = items[up];
        i = up;
      }
      costs[i] = cost;
      items[i] = item;
    },
    pop() {
      const top = items[0];
      const cost = costs.pop()!;
      const item = items.pop()!;
      const size = costs.length;
      if (size) {
        let i = 0;
        for (;;) {
          let child = 2 * i + 1;
          if (child >= size) break;
          if (child + 1 < size && costs[child + 1] < costs[child]) child++;
          if (costs[child] >= cost) break;
          costs[i] = costs[child];
          items[i] = items[child];
          i = child;
        }
        costs[i] = cost;
        items[i] = item;
      }
      return top;
    },
    get size() {
      return costs.length;
    },
  };
};

/** Tira os pontos repetidos e os do meio de um trecho reto. */
export const simplify = (points: Point[]) => {
  const out: Point[] = [];
  for (const p of points) {
    const last = out[out.length - 1];
    if (last && last[0] === p[0] && last[1] === p[1]) continue;
    const before = out[out.length - 2];
    if (before && ((before[0] === last[0] && last[0] === p[0]) || (before[1] === last[1] && last[1] === p[1]))) out[out.length - 1] = p;
    else out.push(p);
  }
  return out;
};

// Direções na grade: leste, sul, oeste, norte.
const STEPS = [[1, 0], [0, 1], [-1, 0], [0, -1]] as const;
const OUTWARD: Record<Side, number> = { right: 0, bottom: 1, left: 2, top: 3 };

const BLOCKED = 1;
const NEAR = 2;
const USED = 4;

/** Saldo de trabalho, em estados visitados pela busca. */
export type Meter = { left: number };

/** Por ponto da grade: dois bytes de passos, e por direção de chegada um Float64 e três Int32. */
const POINT_BYTES = 2 + 4 * (8 + 3 * 4);
/**
 * Teto de memória da grade (#115). Ela cresce com largura × altura do desenho, o limite de tempo do
 * servidor não a segura, e há duas vagas de layout num LXC de 512 MiB. O sorteio de 300 nós e 600
 * ligações usa até 14,6 MiB.
 */
export const MAX_GRID_BYTES = 32 * 2 ** 20;

/**
 * A grade do diagrama. `obstacles` e `points` dão as linhas; depois disso `block` e `use` só marcam
 * passos, sem refazer nada. `null` quando ela passaria de `MAX_GRID_BYTES`: nada é alocado.
 */
export const routeGrid = (obstacles: Box[], points: Point[]) => {
  const xs: number[] = [];
  const ys: number[] = [];
  for (const b of obstacles) {
    for (const clear of [CLEAR, ROOMY]) {
      xs.push(b.x - clear, b.x + b.width + clear);
      ys.push(b.y - clear, b.y + b.height + clear);
    }
  }
  for (const [x, y] of points) {
    xs.push(x);
    ys.push(y);
  }
  // Uma faixa por fora de tudo.
  const rim = (list: number[]) => list.push(list.reduce((a, b) => Math.min(a, b), Infinity) - 3 * PITCH, list.reduce((a, b) => Math.max(a, b), -Infinity) + 3 * PITCH);
  rim(xs);
  rim(ys);
  xs.sort((a, b) => a - b);
  ys.sort((a, b) => a - b);
  let gx: number[] = [];
  let gy: number[] = [];
  for (const pitch of COARSE_PITCHES) {
    gx = lines(xs, pitch);
    gy = lines(ys, pitch);
    if (gx.length * gy.length * POINT_BYTES <= MAX_GRID_BYTES) break;
  }
  const width = gx.length;
  const size = width * gy.length;
  if (size * POINT_BYTES > MAX_GRID_BYTES) return null;
  // Passos: do ponto para o leste e do ponto para o sul.
  const east = new Uint8Array(size);
  const south = new Uint8Array(size);

  const mark = (b: Box, by: number, flag: number) => {
    const left = b.x - by;
    const right = b.x + b.width + by;
    const top = b.y - by;
    const bottom = b.y + b.height + by;
    for (let j = after(gy, top); j < gy.length && gy[j] < bottom; j++) {
      for (let i = Math.max(after(gx, left) - 1, 0); i < width && gx[i] < right; i++) east[j * width + i] |= flag;
    }
    for (let i = after(gx, left); i < width && gx[i] < right; i++) {
      for (let j = Math.max(after(gy, top) - 1, 0); j < gy.length && gy[j] < bottom; j++) south[j * width + i] |= flag;
    }
  };
  const block = (b: Box) => {
    mark(b, CLEAR, BLOCKED);
    mark(b, ROOMY, NEAR);
  };
  obstacles.forEach(block);

  const column = (x: number) => after(gx, x - 0.001);
  const row = (y: number) => after(gy, y - 0.001);
  const node = ([x, y]: Point) => row(y) * width + column(x);

  /** De cada ponta de linha já desenhada às pontas opostas, ao décimo de px (o layout arredonda assim). */
  const taken = new Map<string, Set<string>>();
  const spot = ([x, y]: Point) => `${Math.round(x * 10)},${Math.round(y * 10)}`;
  const link = (a: string, b: string) => {
    const far = taken.get(a);
    if (far) far.add(b);
    else taken.set(a, new Set([b]));
  };

  /** Marca os passos por onde uma linha já passa, e as duas pontas dela. */
  const use = (path: Point[]) => {
    if (path.length > 1) {
      const [a, b] = [spot(path[0]), spot(path[path.length - 1])];
      link(a, b);
      link(b, a);
    }
    for (const [p, q] of segments(path)) {
      if (p[1] === q[1]) {
        const j = row(p[1]);
        if (gy[j] !== p[1]) continue;
        for (let i = column(Math.min(p[0], q[0])); i < width - 1 && gx[i] < Math.max(p[0], q[0]); i++) east[j * width + i] |= USED;
      } else {
        const i = column(p[0]);
        if (gx[i] !== p[0]) continue;
        for (let j = row(Math.min(p[1], q[1])); j < gy.length - 1 && gy[j] < Math.max(p[1], q[1]); j++) south[j * width + i] |= USED;
      }
    }
  };

  // Estado: ponto da grade e direção de chegada. `seen` diz de que busca é o valor, para não zerar.
  const best = new Float64Array(size * 4);
  const from = new Int32Array(size * 4);
  const seen = new Int32Array(size * 4);
  const done = new Int32Array(size * 4);
  const queue = heap();
  let round = 0;

  /** Caminho barato de uma das saídas a uma das chegadas; `null` quando não há, ou sem saldo. */
  const search = (open: Port[], closed: Port[], preferred: Side, meter: Meter): Point[] | null => {
    if (!open.length || !closed.length || meter.left <= 0) return null;
    round++;
    queue.clear();
    const extra = (p: Port) => (p.side === preferred ? 0 : SIDE_COST);
    const ends = new Map(closed.map((p) => [node(p.out), p]));
    const tx = closed.map((p) => p.out[0]);
    const ty = closed.map((p) => p.out[1]);
    const remaining = (i: number, j: number) => {
      let least = Infinity;
      for (let k = 0; k < tx.length; k++) {
        const d = Math.abs(tx[k] - gx[i]) + Math.abs(ty[k] - gy[j]);
        if (d < least) least = d;
      }
      return least;
    };
    const first = new Map<number, Port>();
    const finish = new Map<number, { cost: number; state: number }>();
    const offer = (state: number, cost: number, previous: number, i: number, j: number) => {
      if (seen[state] === round && cost >= best[state]) return;
      seen[state] = round;
      best[state] = cost;
      from[state] = previous;
      queue.push(cost + remaining(i, j) * GREED, state);
    };
    for (const p of open) {
      const n = node(p.out);
      const state = n * 4 + OUTWARD[p.side];
      first.set(state, p);
      offer(state, extra(p), state, n % width, Math.floor(n / width));
    }

    const trace = (n: number) => {
      let at = finish.get(n)!.state;
      const path: Point[] = [ends.get(n)!.at];
      for (;;) {
        const m = at >> 2;
        path.push([gx[m % width], gy[Math.floor(m / width)]]);
        if (from[at] === at) break;
        at = from[at];
      }
      path.push(first.get(at)!.at);
      return simplify(path.reverse());
    };

    while (queue.size && meter.left > 0) {
      meter.left--;
      const state = queue.pop();
      if (state < 0) return trace(-state - 1);
      if (done[state] === round) continue;
      done[state] = round;
      const n = state >> 2;
      const heading = state & 3;
      const end = ends.get(n);
      // Chegar indo para fora do nó obrigaria a linha a voltar sobre si.
      if (end && heading !== OUTWARD[end.side]) {
        const cost = best[state] + extra(end) + (heading === (OUTWARD[end.side] + 2) % 4 ? 0 : BEND_COST);
        if (cost < (finish.get(n)?.cost ?? Infinity)) {
          finish.set(n, { cost, state });
          queue.push(cost, -n - 1);
        }
      }
      const i = n % width;
      const j = (n - i) / width;
      for (let to = 0; to < 4; to++) {
        if (to === (heading ^ 2)) continue;
        const ni = i + STEPS[to][0];
        const nj = j + STEPS[to][1];
        if (ni < 0 || nj < 0 || ni >= width || nj >= gy.length) continue;
        const next = nj * width + ni;
        const flags = to & 1 ? south[n < next ? n : next] : east[n < next ? n : next];
        if (flags & BLOCKED) continue;
        const length = Math.abs(gx[ni] - gx[i]) + Math.abs(gy[nj] - gy[j]);
        const weight = 1 + (flags & USED ? SHARED_COST : 0) + (flags & NEAR ? NEAR_COST : 0);
        offer(next * 4 + to, best[state] + length * weight + (to === heading ? 0 : BEND_COST), state, ni, nj);
      }
    }
    return null;
  };

  /**
   * `search`, evitando o ponto por onde uma ligação entre os mesmos dois nós já sai ou chega: por
   * ele, as duas linhas correriam uma por cima da outra (#108). Sem outro caminho barato, fica o primeiro.
   */
  let twinLeft = size <= TWIN_MAX_POINTS ? TWIN_DIAGRAM_WORK : 0;
  const route = (open: Port[], closed: Port[], preferred: Side, meter: Meter): Point[] | null => {
    const found = search(open, closed, preferred, meter);
    if (!found || twinLeft <= 0) return found;
    const twin = (p: Port, others: Port[]) => {
      const far = taken.get(spot(p.at));
      return !!far && others.some((o) => far.has(spot(o.at)));
    };
    const starts = open.filter((p) => !twin(p, closed));
    const goals = closed.filter((p) => !twin(p, open));
    const kept = (ports: Port[], at: Point) => ports.some((p) => spot(p.at) === spot(at));
    if (kept(starts, found[0]) && kept(goals, found[found.length - 1])) return found;
    const share = Math.min(TWIN_WORK, twinLeft, meter.left);
    const retry = { left: share };
    const other = search(starts, goals, preferred, retry);
    twinLeft -= share - retry.left;
    meter.left -= share - retry.left;
    return other ?? found;
  };

  return { block, use, route };
};
export type RouteGrid = NonNullable<ReturnType<typeof routeGrid>>;
