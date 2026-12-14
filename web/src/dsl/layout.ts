// Posições automáticas (ELK, camadas com arestas ortogonais). Entra o diagrama, saem caixas e
// pontos em coordenadas absolutas, a partir de (0, 0). Determinístico: o mesmo código dá o mesmo
// desenho.

import type { ElkExtendedEdge, ElkNode } from "elkjs/lib/elk-api.js";

import type { Diagram, DiagramNode } from "./model.ts";

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Layout {
  /** Caixa de cada nó, por id, com o rótulo incluído. */
  nodes: Record<string, Box>;
  /** Por chave de grupo. */
  groups: Record<string, Box>;
  /** Na ordem de `diagram.edges`. */
  edges: { points: [number, number][]; label?: Box }[];
}

export const TILE = 44;
export const NODE_TEXT = 13;
/** O maior nome de nó que o estilo desenha: G em Inter e em mono, e G na manuscrita (4 px a mais). */
const NODE_TEXT_MAX = 17;
const HAND_TEXT_MAX = NODE_TEXT_MAX + 4;
export const EDGE_TEXT = 11;
export const PILL_TEXT = 10;
export const LABEL_GAP = 6;
export const LINE = 1.3;
export const CAPTION_TEXT = 11;
export const CAPTION_HEIGHT = Math.round(CAPTION_TEXT * LINE * 10) / 10;

/**
 * Largura estimada de um texto, sem medir a fonte: o layout precisa dar o mesmo resultado no
 * navegador e nos testes. Folga para cima, porque o texto é centrado na caixa.
 */
export const textWidth = (text: string, size: number, mono = false) => {
  if (mono) return Math.ceil(text.length * size * 0.62) + 2;
  let em = 0;
  for (const c of text) {
    if ("iIjl.,:;|!'()[] ".includes(c)) em += 0.32;
    else if ("mwMW@".includes(c)) em += 0.9;
    else if (c !== c.toLowerCase()) em += 0.7;
    else em += 0.58;
  }
  return Math.ceil(em * size) + 4;
};

/**
 * O tamanho reservado para um nó vale para qualquer tipo e tamanho de texto do estilo, porque
 * trocar o estilo não refaz o layout: o nome nunca passa da caixa nem alcança o vizinho.
 */
export const nodeSize = (n: DiagramNode) => {
  const widest = Math.max(textWidth(n.label, NODE_TEXT_MAX), textWidth(n.label, NODE_TEXT_MAX, true), textWidth(n.label, HAND_TEXT_MAX));
  const caption = n.caption ? textWidth(n.caption, CAPTION_TEXT) : 0;
  return n.icon
    ? { width: Math.max(TILE, widest, caption), height: TILE + LABEL_GAP + Math.ceil(HAND_TEXT_MAX * LINE) + Math.ceil(n.caption ? CAPTION_HEIGHT : 0) }
    : { width: Math.max(120, textWidth(n.label, NODE_TEXT) + 32, widest + 16, caption + 24), height: TILE };
};

export const pillWidth = (name: string) => textWidth(name.toUpperCase(), PILL_TEXT, true) + 16;

const DIRECTION = { right: "RIGHT", left: "LEFT", down: "DOWN", up: "UP" } as const;
// Lado por onde a conexão sai e por onde chega, na direção do desenho.
const SIDES = { right: ["EAST", "WEST"], left: ["WEST", "EAST"], down: ["SOUTH", "NORTH"], up: ["NORTH", "SOUTH"] } as const;

/**
 * Conexões de volta (o destino já leva à origem pelas anteriores). Elas ficam fora do ELK, que as
 * faria dar a volta no diagrama: passam por cima (ou pela direita, quando o desenho desce).
 */
export const returnEdges = (d: Diagram): boolean[] => {
  const next = new Map<string, string[]>();
  const reaches = (from: string, to: string) => {
    const seen = new Set([from]);
    const queue = [from];
    while (queue.length) {
      const at = queue.pop()!;
      if (at === to) return true;
      for (const id of next.get(at) ?? []) {
        if (!seen.has(id)) {
          seen.add(id);
          queue.push(id);
        }
      }
    }
    return false;
  };
  return d.edges.map((e) => {
    if (e.from === e.to || reaches(e.to, e.from)) return true;
    next.set(e.from, [...(next.get(e.from) ?? []), e.to]);
    return false;
  });
};

const labelSize = (label: string) => ({ width: textWidth(label, EDGE_TEXT) + 12, height: 20 });

type Point = [number, number];
type Segment = [Point, Point];
type Side = "top" | "right" | "bottom" | "left";

/** Folga entre a linha de volta e o que ela contorna; a menor só vale se a maior não deixar passar. */
const CLEARANCE = [10, 2];
const BEND_COST = 24;
const SIDE_COST = 48;
/** Andar em cima de outra conexão custa este tanto a mais por px. */
const SHARED_COST = 4;

/** O segmento (ortogonal) passa por dentro da caixa; encostar na borda não conta. */
const crosses = ([p, q]: Segment, b: Box) =>
  Math.min(p[0], q[0]) < b.x + b.width && Math.max(p[0], q[0]) > b.x && Math.min(p[1], q[1]) < b.y + b.height && Math.max(p[1], q[1]) > b.y;

const overlapping = (a: Box, b: Box) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

const segments = (points: Point[]): Segment[] => points.slice(1).map((p, i) => [points[i], p]);

/** A etiqueta com o nome do grupo, em cima da borda. */
export const groupPill = (box: Box, name: string): Box => ({ x: box.x + 16, y: box.y - 10, width: pillWidth(name), height: 20 });

/** Por onde a linha pode sair de um nó (ou chegar nele): o ponto no quadrado e o ponto já fora da caixa. */
const ports = (b: Box, icon: boolean, clear: number) => {
  const half = (icon ? TILE : b.width) / 2;
  const cx = b.x + b.width / 2;
  const cy = b.y + (icon ? TILE : b.height) / 2;
  const all: { side: Side; at: Point; out: Point }[] = [
    { side: "top", at: [cx, b.y], out: [cx, b.y - clear] },
    { side: "right", at: [cx + half, cy], out: [b.x + b.width + clear, cy] },
    { side: "left", at: [cx - half, cy], out: [b.x - clear, cy] },
    // Com ícone, embaixo fica o nome.
    ...(icon ? [] : [{ side: "bottom" as const, at: [cx, b.y + b.height] as Point, out: [cx, b.y + b.height + clear] as Point }]),
  ];
  return all;
};
type Port = ReturnType<typeof ports>[number];

// Direções na grade: leste, sul, oeste, norte.
const STEPS = [[1, 0], [0, 1], [-1, 0], [0, -1]] as const;
const OUTWARD: Record<Side, number> = { right: 0, bottom: 1, left: 2, top: 3 };

/** Fila de prioridade mínima (heap binário) de `[custo, item]`. */
const heap = () => {
  const items: [number, number][] = [];
  return {
    push(cost: number, item: number) {
      let i = items.length;
      items.push([cost, item]);
      while (i > 0) {
        const up = (i - 1) >> 1;
        if (items[up][0] <= cost) break;
        items[i] = items[up];
        i = up;
      }
      items[i] = [cost, item];
    },
    pop() {
      const top = items[0];
      const last = items.pop()!;
      if (items.length) {
        let i = 0;
        for (;;) {
          let child = 2 * i + 1;
          if (child >= items.length) break;
          if (child + 1 < items.length && items[child + 1][0] < items[child][0]) child++;
          if (items[child][0] >= last[0]) break;
          items[i] = items[child];
          i = child;
        }
        items[i] = last;
      }
      return top;
    },
    get size() {
      return items.length;
    },
  };
};

/** Tira os pontos repetidos e os do meio de um trecho reto. */
const simplify = (points: Point[]) => {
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

/**
 * Teto de trabalho dos desvios, sem relógio (o mesmo código tem de dar o mesmo desenho). A unidade é
 * um estado visitado ou quatro pontos de grade alocados (alocar custa bem menos que visitar). O de cada ligação impede que uma só gaste tudo; o
 * do diagrama segura o tempo no servidor. Sem saldo, a ligação fica na raia de sempre.
 */
const EDGE_WORK = 40_000;
const DIAGRAM_WORK = 150_000;
/** Peso da distância que falta: acima de 1 a busca vai mais direto à chegada e visita bem menos. */
const GREED = 2.5;
type Meter = { left: number };

/** Degrau mais curto que isto vira um trecho reto, se couber. */
const JOG = 12;

/** Tira os degraus curtos levando um dos trechos vizinhos para a linha do outro; as pontas não saem do lugar. */
const straighten = (points: Point[], obstacles: Box[]): Point[] => {
  for (let k = 1; k + 2 < points.length; k++) {
    const [p, q] = [points[k], points[k + 1]];
    const axis = p[0] === q[0] ? 1 : 0;
    if (Math.abs(q[axis] - p[axis]) >= JOG) continue;
    // Leva o par de pontos depois do degrau para antes dele, ou o par de antes para depois.
    for (const [a, b, to] of [[k + 1, k + 2, p[axis]], [k, k - 1, q[axis]]]) {
      if (b < 1 || b > points.length - 2) continue;
      const moved = points.map((point): Point => [point[0], point[1]]);
      moved[a][axis] = to;
      moved[b][axis] = to;
      if (segments(moved).slice(1, -1).some((s) => obstacles.some((o) => crosses(s, o)))) continue;
      return straighten(simplify(moved), obstacles);
    }
  }
  return points;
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

/**
 * A grade que passa rente a cada obstáculo dentro da janela, com os passos que cruzam um deles já
 * marcados. `used` são as conexões já traçadas: ganham uma linha da grade de cada lado.
 */
const grid = (points: Point[], obstacles: Box[], used: Segment[], clear: number, window: Box | null) => {
  const inside = window ? obstacles.filter((b) => overlapping(b, window)) : obstacles;
  const xs = new Set<number>();
  const ys = new Set<number>();
  for (const b of inside) {
    xs.add(b.x - clear).add(b.x + b.width + clear);
    ys.add(b.y - clear).add(b.y + b.height + clear);
  }
  for (const [x, y] of points) {
    xs.add(x);
    ys.add(y);
  }
  for (const [p, q] of used) {
    if (window && !crosses([p, q], window)) continue;
    if (p[0] === q[0]) xs.add(p[0] - 8).add(p[0] + 8);
    else ys.add(p[1] - 8).add(p[1] + 8);
  }
  // Uma volta por fora de tudo (ou pela beira da janela).
  const axis = (set: Set<number>, start?: number, size?: number) => {
    if (start === undefined) set.add(Math.min(...set) - 16).add(Math.max(...set) + 16);
    else set.add(start).add(start + size!);
    const all = [...set].sort((a, b) => a - b);
    return start === undefined ? all : all.filter((v) => v >= start && v <= start + size!);
  };
  const gx = axis(xs, window?.x, window?.width);
  const gy = axis(ys, window?.y, window?.height);
  const width = gx.length;
  // Passos bloqueados: do ponto para o leste e do ponto para o sul.
  const east = new Uint8Array(width * gy.length);
  const south = new Uint8Array(width * gy.length);
  for (const b of inside) {
    const [left, right, top, bottom] = [b.x - clear, b.x + b.width + clear, b.y - clear, b.y + b.height + clear];
    for (let j = after(gy, top); j < gy.length && gy[j] < bottom; j++) {
      for (let i = Math.max(after(gx, left) - 1, 0); i < width && gx[i] < right; i++) east[j * width + i] = 1;
    }
    for (let i = after(gx, left); i < width && gx[i] < right; i++) {
      for (let j = Math.max(after(gy, top) - 1, 0); j < gy.length && gy[j] < bottom; j++) south[j * width + i] = 1;
    }
  }
  return { gx, gy, east, south };
};

/** Quanto de cada trecho já tem uma conexão em cima. */
const sharing = (used: Segment[]) => {
  const lines = [new Map<number, [number, number][]>(), new Map<number, [number, number][]>()];
  for (const [p, q] of used) {
    // Eixo ao longo do qual o trecho corre.
    const axis = p[1] === q[1] ? 0 : 1;
    const at = lines[axis].get(p[1 - axis]) ?? [];
    at.push([Math.min(p[axis], q[axis]), Math.max(p[axis], q[axis])]);
    lines[axis].set(p[1 - axis], at);
  }
  return (p: Point, q: Point) => {
    const axis = p[1] === q[1] ? 0 : 1;
    let total = 0;
    for (const [lo, hi] of lines[axis].get(p[1 - axis]) ?? []) total += Math.max(0, Math.min(Math.max(p[axis], q[axis]), hi) - Math.max(Math.min(p[axis], q[axis]), lo));
    return total;
  };
};

/** Caminho ortogonal barato (A* guloso) de uma das saídas a uma das chegadas. */
const search = (open: Port[], closed: Port[], preferred: Side, obstacles: Box[], used: Segment[], clear: number, window: Box | null, meter: Meter) => {
  if (!open.length || !closed.length || meter.left <= 0) return null;
  meter.left -= obstacles.length + used.length;
  const { gx, gy, east, south } = grid([...open, ...closed].map((p) => p.out), obstacles, used, clear, window);
  const width = gx.length;
  if ((width * gy.length) / 4 > meter.left) return null;
  meter.left -= (width * gy.length) / 4;
  const node = ([x, y]: Point) => after(gy, y - 0.001) * width + after(gx, x - 0.001);
  const point = (n: number): Point => [gx[n % width], gy[Math.floor(n / width)]];
  const shared = sharing(used);
  const extra = (p: Port) => (p.side === preferred ? 0 : SIDE_COST);
  const ends = new Map(closed.map((p) => [node(p.out), p]));
  const targets = closed.map((p) => p.out);
  const remaining = (n: number) => {
    const [x, y] = point(n);
    return Math.min(...targets.map((t) => Math.abs(t[0] - x) + Math.abs(t[1] - y)));
  };

  // Estado: ponto da grade e direção de chegada. Os negativos são o fim, um por chegada.
  const best = new Float64Array(width * gy.length * 4).fill(Infinity);
  const from = new Int32Array(best.length);
  const done = new Uint8Array(best.length);
  const finish = new Map<number, { cost: number; state: number }>();
  const first = new Map<number, Port>();
  const queue = heap();
  const offer = (state: number, cost: number, previous: number, guess: number) => {
    if (cost >= best[state]) return;
    best[state] = cost;
    from[state] = previous;
    queue.push(cost + guess * GREED, state);
  };
  for (const p of open) {
    const state = node(p.out) * 4 + OUTWARD[p.side];
    first.set(state, p);
    offer(state, extra(p), state, remaining(node(p.out)));
  }

  const arrive = (n: number, heading: number, state: number) => {
    const end = ends.get(n);
    // Chegar indo para fora do nó obrigaria a linha a voltar sobre si.
    if (!end || heading === OUTWARD[end.side]) return;
    const cost = best[state] + extra(end) + (heading === (OUTWARD[end.side] + 2) % 4 ? 0 : BEND_COST);
    if (cost >= (finish.get(n)?.cost ?? Infinity)) return;
    finish.set(n, { cost, state });
    queue.push(cost, -n - 1);
  };

  const trace = (n: number) => {
    let { state: at } = finish.get(n)!;
    const path: Point[] = [ends.get(n)!.at];
    for (;;) {
      path.push(point(at >> 2));
      if (from[at] === at) break;
      at = from[at];
    }
    path.push(first.get(at)!.at);
    return { points: simplify(path.reverse()), cost: finish.get(n)!.cost };
  };

  const step = (n: number, heading: number, state: number, to: number) => {
    const [dx, dy] = STEPS[to];
    const i = (n % width) + dx;
    const j = Math.floor(n / width) + dy;
    if (to === (heading + 2) % 4 || i < 0 || j < 0 || i >= width || j >= gy.length) return;
    const next = j * width + i;
    if ((dx ? east : south)[Math.min(n, next)]) return;
    const [p, q] = [point(n), point(next)];
    const length = Math.abs(q[0] - p[0]) + Math.abs(q[1] - p[1]);
    offer(next * 4 + to, best[state] + length + shared(p, q) * SHARED_COST + (to === heading ? 0 : BEND_COST), state, remaining(next));
  };

  while (queue.size && meter.left > 0) {
    meter.left--;
    const [, state] = queue.pop();
    if (state < 0) return trace(-state - 1);
    if (done[state]) continue;
    done[state] = 1;
    arrive(state >> 2, state % 4, state);
    for (let to = 0; to < 4; to++) step(state >> 2, state % 4, state, to);
  }
  return null;
};

/** Margens da janela de busca em volta das duas pontas; `null` é o diagrama inteiro. */
const WINDOWS = [160, 640, null];

/** O caminho que desvia de tudo; um laço sai por um lado e volta por outro. */
const around = (from: Box, to: Box, icons: [boolean, boolean], self: boolean, preferred: Side, obstacles: Box[], used: Segment[], meter: Meter) => {
  const x = Math.min(from.x, to.x);
  const y = Math.min(from.y, to.y);
  const width = Math.max(from.x + from.width, to.x + to.width) - x;
  const height = Math.max(from.y + from.height, to.y + to.height) - y;
  // O trecho entre o quadrado e a borda é da própria caixa; nenhuma outra, nem um nome nela encostado.
  const usable = (own: Box) => (p: Port) => !obstacles.some((b) => b !== own && crosses([p.at, p.out], b));
  for (const clear of CLEARANCE) {
    const starts = ports(from, icons[0], clear).filter(usable(from));
    const goals = ports(to, icons[1], clear).filter(usable(to));
    for (const pad of WINDOWS) {
      const window = pad === null ? null : { x: x - pad, y: y - pad, width: width + 2 * pad, height: height + 2 * pad };
      const run = (a: Port[], b: Port[]) => search(a, b, preferred, obstacles, used, clear, window, meter);
      const found = self ? starts.flatMap((p) => run([p], goals.filter((g) => g.side !== p.side)) ?? []) : [run(starts, goals) ?? []].flat();
      if (found.length) return straighten(found.reduce((a, b) => (b.cost < a.cost ? b : a)).points, obstacles);
      if (meter.left <= 0) return null;
    }
  }
  return null;
};

/**
 * Um lugar livre para o nome da linha: ao lado dos trechos mais compridos, afastando se preciso.
 * Primeiro longe de caixas e de linhas; sem lugar assim, longe pelo menos das caixas.
 */
const placeLabel = (points: Point[], size: { width: number; height: number }, taken: Box[], lines: Segment[], meter: Meter, preferred?: Box): Box => {
  const length = ([p, q]: Segment) => Math.abs(q[0] - p[0]) + Math.abs(q[1] - p[1]);
  const spots = preferred ? [preferred] : [];
  const sorted = segments(points).sort((a, b) => length(b) - length(a));
  for (const away of [4, 28, 52, 76, 100, 148, 196]) {
    for (const [p, q] of sorted) {
      for (const t of [0.5, 0.25, 0.75, 0, 1]) {
        const x = p[0] + (q[0] - p[0]) * t;
        const y = p[1] + (q[1] - p[1]) * t;
        if (p[1] === q[1]) spots.push({ x: x - size.width / 2, y: y - size.height - away, ...size }, { x: x - size.width / 2, y: y + away, ...size });
        else spots.push({ x: x + away + 2, y: y - size.height / 2, ...size }, { x: x - away - 2 - size.width, y: y - size.height / 2, ...size });
      }
    }
  }
  // Longe da linha, mas livre: acima de todas as caixas e linhas.
  const top = Math.min(...taken.map((b) => b.y), ...[...lines, ...segments(points)].flatMap(([p, q]) => [p[1], q[1]]));
  spots.push({ x: points[0][0] - size.width / 2, y: top - size.height - 4, ...size });
  // Conferir um lugar custa uma fração de ponto de grade por caixa e linha; sem saldo, o primeiro serve.
  const clear = (b: Box) => {
    if (meter.left <= 0) return true;
    meter.left -= (taken.length + lines.length) / 20;
    return !taken.some((t) => overlapping(b, t));
  };
  // Em cima de outra linha, ela passaria por dentro do nome.
  return spots.find((b) => clear(b) && (meter.left <= 0 || !lines.some((s) => crosses(s, b)))) ?? spots.find(clear) ?? spots[0];
};

/**
 * Caminho de uma conexão de volta, numa raia fora de tudo o que está entre as duas pontas. Quando
 * a raia cruzaria um nó ou um nome que não é das pontas, a linha desvia (`around`).
 */
const detour = (d: Diagram, out: Layout, from: string, to: string, lane: number, horizontal: boolean, total: Meter, label?: string) => {
  const hasIcon = (id: string) => !!d.nodes.find((n) => n.id === id)!.icon;
  // Meio do quadrado (nó com ícone) ou da caixa.
  const anchor = (id: string) => {
    const b = out.nodes[id];
    const icon = hasIcon(id);
    const half = (icon ? TILE : b.width) / 2;
    return { cx: b.x + b.width / 2, cy: b.y + (icon ? TILE : b.height) / 2, top: b.y, right: b.x + b.width / 2 + half };
  };
  const a = anchor(from);
  const z = anchor(to);
  const boxes = [...Object.values(out.nodes), ...Object.values(out.groups)];
  const overlaps = (start: number, size: number, p: number, q: number) => start <= Math.max(p, q) && start + size >= Math.min(p, q);
  const size = label ? labelSize(label) : null;
  const gap = 28 + lane * 32;
  // Um nó que liga a si mesmo precisa de largura para o laço aparecer.
  const self = from === to;
  let points: Point[];
  let at: Box | undefined;
  if (horizontal) {
    const y = Math.min(...boxes.filter((b) => overlaps(b.x, b.width, a.cx, z.cx)).map((b) => b.y)) - gap;
    points = self
      ? [[a.cx, a.top], [a.cx, y], [a.right + 24, y], [a.right + 24, a.cy], [a.right, a.cy]]
      : [[a.cx, a.top], [a.cx, y], [z.cx, y], [z.cx, z.top]];
    if (size) at = { x: (a.cx + z.cx) / 2 - size.width / 2, y: y - size.height - 4, ...size };
  } else {
    const x = Math.max(...boxes.filter((b) => overlaps(b.y, b.height, a.cy, z.cy)).map((b) => b.x + b.width)) + gap;
    points = self
      ? [[a.right, a.cy - 8], [x, a.cy - 8], [x, a.cy + 8], [a.right, a.cy + 8]]
      : [[a.right, a.cy], [x, a.cy], [x, z.cy], [z.right, z.cy]];
    if (size) at = { x: x + 6, y: (a.cy + z.cy) / 2 - size.height / 2, ...size };
  }

  // Sem saldo, fica a raia: montar as listas abaixo para cada ligação também custa.
  if (total.left <= 0) return { points, ...(at ? { label: at } : {}) };

  // Nomes que a linha não pode cruzar: nós, grupos e as outras conexões.
  const names = [
    ...d.groups.map((g) => groupPill(out.groups[g.key], g.name)),
    ...out.edges.flatMap((e) => (e?.label ? [e.label] : [])),
  ];
  const nodes = Object.entries(out.nodes);
  const blocked = [...nodes.filter(([id]) => id !== from && id !== to).map(([, b]) => b), ...names];
  const used = out.edges.flatMap((e) => (e ? segments(e.points) : []));
  const share = Math.min(EDGE_WORK, total.left);
  const meter = { left: share };
  if (segments(points).some((s) => blocked.some((b) => crosses(s, b)))) {
    const obstacles = [...nodes.map(([, b]) => b), ...names];
    const found = around(out.nodes[from], out.nodes[to], [hasIcon(from), hasIcon(to)], self, horizontal ? "top" : "right", obstacles, used, meter);
    points = found ?? points;
    if (found) at = undefined;
  }
  const placed = size ? { label: placeLabel(points, size, [...nodes.map(([, b]) => b), ...names], used, meter, at) } : {};
  total.left -= share - meter.left;
  return { points, ...placed };
};

/** Leva o canto de cima à esquerda para (0, 0): as raias de volta saem para cima. */
const atOrigin = (out: Layout): Layout => {
  const boxes = [...Object.values(out.nodes), ...Object.values(out.groups), ...out.edges.flatMap((e) => (e.label ? [e.label] : []))];
  const points = out.edges.flatMap((e) => e.points);
  if (!boxes.length && !points.length) return out;
  const dx = -Math.min(...boxes.map((b) => b.x), ...points.map((p) => p[0]));
  const dy = -Math.min(...boxes.map((b) => b.y), ...points.map((p) => p[1]));
  const round = (n: number) => Math.round(n * 10) / 10;
  for (const b of boxes) {
    b.x = round(b.x + dx);
    b.y = round(b.y + dy);
  }
  for (const e of out.edges) e.points = e.points.map(([x, y]) => [round(x + dx), round(y + dy)]);
  return out;
};

export const layoutDiagram = async (d: Diagram): Promise<Layout> => {
  const { default: Elk } = await import("elkjs/lib/elk.bundled.js");
  const direction = d.style.direction ?? "right";
  const horizontal = direction === "right" || direction === "left";
  const [outSide, inSide] = SIDES[direction];

  const port = (id: string, side: string, size: { width: number; height: number }, icon: boolean) => {
    // Com ícone, a linha encosta no quadrado, não no meio da caixa com o rótulo.
    const y = icon ? TILE / 2 : size.height / 2;
    const at = { EAST: [size.width, y], WEST: [0, y], NORTH: [size.width / 2, 0], SOUTH: [size.width / 2, size.height] }[side]!;
    return { id: `${id}:${side}`, x: at[0], y: at[1], width: 0, height: 0, layoutOptions: { "elk.port.side": side } };
  };

  const back = returnEdges(d);

  const children = (parent: string | null): ElkNode[] =>
    [
      ...d.nodes
        .filter((n) => n.group === parent)
        .map((n) => {
          const size = nodeSize(n);
          return {
            order: n.order,
            elk: {
              id: `n:${n.id}`,
              ...size,
              ports: [outSide, inSide].map((side) => port(`n:${n.id}`, side, size, !!n.icon)),
              layoutOptions: { "elk.portConstraints": "FIXED_POS" },
            } as ElkNode,
          };
        }),
      ...d.groups
        .filter((g) => g.parent === parent)
        .map((g) => ({
          order: g.order,
          elk: {
            id: `g:${g.key}`,
            children: children(g.key),
            layoutOptions: {
              "elk.padding": "[top=36,left=24,bottom=24,right=24]",
              "elk.nodeSize.constraints": "MINIMUM_SIZE",
              "elk.contentAlignment": "V_CENTER H_CENTER",
              "elk.nodeSize.minimum": `(${pillWidth(g.name) + 32}, 64)`,
            },
          } as ElkNode,
        })),
    ]
      .sort((a, b) => a.order - b.order)
      .map((i) => i.elk);

  const graph: ElkNode = {
    id: "root",
    layoutOptions: {
      "elk.algorithm": "layered",
      "elk.direction": DIRECTION[direction],
      "elk.hierarchyHandling": "INCLUDE_CHILDREN",
      "elk.edgeRouting": "ORTHOGONAL",
      "elk.json.edgeCoords": "ROOT",
      "elk.json.shapeCoords": "ROOT",
      "elk.padding": "[top=0,left=0,bottom=0,right=0]",
      "elk.spacing.nodeNode": "48",
      "elk.spacing.edgeNode": "24",
      "elk.spacing.edgeEdge": "16",
      "elk.spacing.edgeLabel": "6",
      "elk.layered.spacing.nodeNodeBetweenLayers": "64",
      "elk.layered.spacing.edgeNodeBetweenLayers": "24",
      // Respeita a ordem do código quando o resto empata.
      "elk.layered.considerModelOrder.strategy": "NODES_AND_EDGES",
      "elk.layered.cycleBreaking.strategy": "MODEL_ORDER",
    },
    children: children(null),
    edges: d.edges.flatMap((e, i) =>
      back[i]
        ? []
        : [
            {
              id: `e:${i}`,
              sources: [`n:${e.from}:${outSide}`],
              targets: [`n:${e.to}:${inSide}`],
              ...(e.label ? { labels: [{ text: e.label, ...labelSize(e.label) }] } : {}),
            },
          ],
    ),
  };

  const done = await new Elk().layout(graph);
  const out: Layout = { nodes: {}, groups: {}, edges: [] };
  const round = (n: number) => Math.round(n * 10) / 10;
  const box = (s: { x?: number; y?: number; width?: number; height?: number }): Box => ({
    x: round(s.x ?? 0),
    y: round(s.y ?? 0),
    width: round(s.width ?? 0),
    height: round(s.height ?? 0),
  });

  const walk = (n: ElkNode) => {
    if (n.id.startsWith("n:")) out.nodes[n.id.slice(2)] = box(n);
    else if (n.id.startsWith("g:")) out.groups[n.id.slice(2)] = box(n);
    for (const child of n.children ?? []) walk(child);
  };
  walk(done);

  const laid = new Map<string, ElkExtendedEdge>();
  const collect = (n: ElkNode) => {
    for (const e of n.edges ?? []) laid.set(e.id, e as ElkExtendedEdge);
    for (const child of n.children ?? []) collect(child);
  };
  collect(done);

  let lanes = 0;
  const work = { left: DIAGRAM_WORK };
  // As de volta vêm depois: desviam do que o ELK já pôs. Cada uma fica no lugar dela na lista.
  out.edges = new Array(d.edges.length);
  d.edges.forEach((e, i) => {
    if (back[i]) return;
    const edge = laid.get(`e:${i}`);
    const points: [number, number][] = [];
    for (const s of edge?.sections ?? []) {
      for (const p of [s.startPoint, ...(s.bendPoints ?? []), s.endPoint]) {
        const last = points[points.length - 1];
        const next: [number, number] = [round(p.x), round(p.y)];
        if (!last || last[0] !== next[0] || last[1] !== next[1]) points.push(next);
      }
    }
    // Nas direções horizontais a porta fica na borda da caixa; a linha avança até o quadrado.
    if (horizontal && points.length > 1) {
      for (const [index, id] of [[0, e.from], [points.length - 1, e.to]] as const) {
        const node = d.nodes.find((n) => n.id === id)!;
        const b = out.nodes[id];
        if (!node.icon || b.width <= TILE) continue;
        const inset = (b.width - TILE) / 2;
        if (Math.abs(points[index][0] - b.x) < 1) points[index][0] = round(b.x + inset);
        else if (Math.abs(points[index][0] - (b.x + b.width)) < 1) points[index][0] = round(b.x + b.width - inset);
      }
    }
    const label = edge?.labels?.[0];
    out.edges[i] = { points, ...(label ? { label: box(label) } : {}) };
  });
  d.edges.forEach((e, i) => {
    if (back[i]) out.edges[i] = detour(d, out, e.from, e.to, lanes++, horizontal, work, e.label);
  });
  return atOrigin(out);
};
