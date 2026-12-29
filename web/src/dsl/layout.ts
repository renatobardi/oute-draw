// Posições automáticas (ELK, camadas com arestas ortogonais). Entra o diagrama, saem caixas e
// pontos em coordenadas absolutas, a partir de (0, 0). Determinístico: o mesmo código dá o mesmo
// desenho.

import type { ElkExtendedEdge, ElkNode } from "elkjs/lib/elk-api.js";

import { BLOCK_H, MIN_SIDE, K, blockOf, edgePoints, floorBox, floorCorners, place, type IsoLayout } from "./iso.ts";
import type { Diagram, DiagramNode, Shape } from "./model.ts";
import { CLEAR, ROOMY, boxIndex, crosses, lineIndex, routeGrid, segments, simplify, type Meter, type Point, type Port, type RouteGrid, type Side } from "./route.ts";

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
  /** Só na sequência (#382): a linha de vida de cada participante, por id. */
  lifelines?: Record<string, Lifeline>;
  /** Só na raia (#439): a etiqueta de cada faixa, por chave de grupo. Sem isto, ela fica em cima da borda (`groupPill`). */
  pills?: Record<string, Box>;
  /** Só na tabela simples (#440): o quadro e as bordas das colunas e das linhas. */
  grid?: { box: Box; xs: number[]; ys: number[] };
  /**
   * Só na grade (#441): o quadro, as bordas das colunas e das linhas (com a dos nomes, se houver), o que o quadro ocupa com os
   * eixos, e onde vai o meio de cada nome.
   */
  board?: { box: Box; outer: Box; xs: number[]; ys: number[]; names: BoardName[] };
  /** Só na vista isométrica (#447): o plano de onde saiu a projeção. `nodes` e `groups` são as silhuetas na tela. */
  iso?: IsoLayout;
}

/** Um nome da grade: da coluna ou da linha `i`, ou do eixo horizontal (0) ou vertical (1). */
export interface BoardName {
  of: "column" | "row" | "axis";
  i: number;
  value: string;
  cx: number;
  cy: number;
}

/** Linha de vida: o x da coluna, e de onde a onde ela desce. */
export interface Lifeline {
  x: number;
  top: number;
  bottom: number;
}

export const TILE = 44;
export const NODE_TEXT = 13;
/** O maior nome de nó que o estilo desenha: G em Inter e em mono, e G na manuscrita (4 px a mais). */
export const NODE_TEXT_MAX = 17;
export const HAND_TEXT_MAX = NODE_TEXT_MAX + 4;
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

/** Altura mínima do losango e da elipse; a do texto dentro (nome e legenda) vem por cima. */
const DECISION_HEIGHT = 72;
const TERMINAL_HEIGHT = TILE + 8;

/**
 * Caixa de um nó com forma. O texto é um retângulo que tem de caber dentro do contorno, não só dentro
 * da caixa em volta: no losango, `w/W + h/H ≤ 1`; na elipse, `(w/W)² + (h/H)² ≤ 1`. A linha encosta na
 * borda da forma porque as portas ficam no meio de cada lado da caixa, e é aí que o contorno a toca.
 */
const shapeSize = (shape: Shape, widest: number, caption: number) => {
  const text = Math.max(widest, caption);
  const lines = Math.ceil(NODE_TEXT_MAX * LINE) + (caption ? CAPTION_HEIGHT : 0);
  if (shape === "decision") {
    const height = Math.max(DECISION_HEIGHT, Math.ceil(lines * 2.4));
    return { width: Math.max(140, Math.ceil(text / (1 - lines / height)) + 12), height };
  }
  const height = Math.max(TERMINAL_HEIGHT, Math.ceil(lines) + 26);
  return { width: Math.max(120, Math.ceil(text / Math.sqrt(1 - (lines / height) ** 2)) + 16), height };
};

/**
 * O tamanho reservado para um nó vale para qualquer tipo e tamanho de texto do estilo, porque
 * trocar o estilo não refaz o layout: o nome nunca passa da caixa nem alcança o vizinho.
 */
export const nodeSize = (n: DiagramNode) => {
  const widest = Math.max(textWidth(n.label, NODE_TEXT_MAX), textWidth(n.label, NODE_TEXT_MAX, true), textWidth(n.label, HAND_TEXT_MAX));
  const caption = n.caption ? textWidth(n.caption, CAPTION_TEXT) : 0;
  if (n.shape && !n.icon) return shapeSize(n.shape, widest, caption);
  return n.icon
    ? { width: Math.max(TILE, widest, caption), height: TILE + LABEL_GAP + Math.ceil(HAND_TEXT_MAX * LINE) + Math.ceil(n.caption ? CAPTION_HEIGHT : 0) }
    : { width: Math.max(120, textWidth(n.label, NODE_TEXT) + 32, widest + 16, caption + 24), height: TILE };
};

/**
 * Lado da pegada quadrada de um nó na vista isométrica (#447). O nome fica no losango do topo, que tem `2·K·lado` de
 * largura e `lado` de altura, e tem de caber dentro do contorno: `w/W + h/H ≤ 1`. Com ícone, ele fica em cima do nome.
 * Vale para qualquer tipo e tamanho de texto, como `nodeSize`.
 */
export const isoSide = (n: DiagramNode) => {
  const widest = Math.max(textWidth(n.label, NODE_TEXT_MAX), textWidth(n.label, NODE_TEXT_MAX, true), textWidth(n.label, HAND_TEXT_MAX));
  const lines = Math.ceil(HAND_TEXT_MAX * LINE) + (n.icon ? 28 : 0);
  return Math.max(MIN_SIDE, Math.ceil(widest / (2 * K) + lines) + 8);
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

/**
 * Quantas camadas as ligações atravessam além da primeira, numa camada por caminho mais longo. É
 * uma estimativa dos pontos auxiliares que o ELK cria, e com eles cresce o custo da ordenação pelo
 * código. `back` são as de volta: sem elas não há ciclo.
 */
export const longSpan = (d: Diagram, back: boolean[]): number => {
  const next = new Map<string, string[]>(d.nodes.map((n) => [n.id, []]));
  const waiting = new Map<string, number>(d.nodes.map((n) => [n.id, 0]));
  const forward = d.edges.filter((_, i) => !back[i]);
  for (const e of forward) {
    next.get(e.from)!.push(e.to);
    waiting.set(e.to, waiting.get(e.to)! + 1);
  }
  const layer = new Map<string, number>(d.nodes.map((n) => [n.id, 0]));
  const ready = d.nodes.filter((n) => !waiting.get(n.id)).map((n) => n.id);
  for (const id of ready) {
    for (const to of next.get(id)!) {
      layer.set(to, Math.max(layer.get(to)!, layer.get(id)! + 1));
      waiting.set(to, waiting.get(to)! - 1);
      if (!waiting.get(to)) ready.push(to);
    }
  }
  return forward.reduce((sum, e) => sum + layer.get(e.to)! - layer.get(e.from)! - 1, 0);
};

/**
 * Acima disto o ELK deixa de ordenar pelo código e faz o mínimo de tentativas contra cruzamento de
 * linhas (`thoroughness` 1, o menor valor): a ordenação sozinha era 85% do tempo no sorteio de 300
 * nós e 600 ligações, e o servidor tem 20 s (#114). Com o 3 de antes, o sorteio com nome nas ligações
 * levava de 19 a 33 s no `goja` e estourava o limite; com o 1, de 13 a 15 s (#139). Por volta daqui o
 * diagrama já chegava perto desse limite; abaixo, nada muda.
 *
 * É uma estimativa do custo, não o tempo: um diagrama que cabia nos 20 s também passa daqui e sai
 * desenhado sem a ordem do código (uma cadeia de 80 nós com 30 atalhos da ponta à ponta levava 4 s).
 * Troca aceita (#121): subir o limiar devolveria ao estouro os sorteios que ele tirou de lá.
 */
export const LONG_SPAN = 2_000;

export const ordering = (d: Diagram, back: boolean[]): Record<string, string> =>
  longSpan(d, back) > LONG_SPAN
    ? { "elk.layered.considerModelOrder.strategy": "NONE", "elk.layered.thoroughness": "1" }
    : { "elk.layered.considerModelOrder.strategy": "NODES_AND_EDGES" };

export const labelSize = (label: string) => ({ width: textWidth(label, EDGE_TEXT) + 12, height: 20 });

/** A etiqueta com o nome do grupo, em cima da borda. */
export const groupPill = (box: Box, name: string): Box => ({ x: box.x + 16, y: box.y - 10, width: pillWidth(name), height: 20 });

/** Por onde a linha pode sair de um nó (ou chegar nele): o ponto no quadrado e o ponto já fora da caixa. */
const ports = (b: Box, icon: boolean, clear: number): Port[] => {
  const half = (icon ? TILE : b.width) / 2;
  const cx = b.x + b.width / 2;
  const cy = b.y + (icon ? TILE : b.height) / 2;
  return [
    { side: "top", at: [cx, b.y], out: [cx, b.y - clear] },
    { side: "right", at: [cx + half, cy], out: [b.x + b.width + clear, cy] },
    { side: "left", at: [cx - half, cy], out: [b.x - clear, cy] },
    // Com ícone, embaixo fica o nome.
    ...(icon ? [] : [{ side: "bottom" as const, at: [cx, b.y + b.height] as Point, out: [cx, b.y + b.height + clear] as Point }]),
  ];
};

/**
 * Teto de trabalho dos desvios, sem relógio (o mesmo código tem de dar o mesmo desenho), em estados
 * visitados pela busca. O de cada ligação impede que uma só gaste tudo; o do diagrama segura o
 * tempo. Sem saldo, a ligação fica na raia de sempre.
 */
const EDGE_WORK = 60_000;
const DIAGRAM_WORK = 1_000_000;

/** Degrau mais curto que isto vira um trecho reto, se couber. */
const JOG = 12;

/** Tira os degraus curtos levando um dos trechos vizinhos para a linha do outro; as pontas não saem do lugar. */
const straighten = (points: Point[], blocked: (s: [Point, Point]) => boolean): Point[] => {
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
      if (segments(moved).slice(1, -1).some(blocked)) continue;
      return straighten(simplify(moved), blocked);
    }
  }
  return points;
};

/** Folga do nome: entre ele e um nó cabe a saída de uma linha; entre dois nomes, uma linha. */
const NODE_ROOM = ROOMY + 4;
const NAME_ROOM = 20;

/** O que já está no desenho: nós, nomes (de grupos e de ligações) e linhas. */
export const scene = (nodes: Box[]) => {
  const solid = boxIndex(nodes);
  const nodeBoxes = boxIndex(nodes);
  const names: Box[] = [];
  const nameBoxes = boxIndex();
  const paths: Point[][] = [];
  const lines = lineIndex();
  let top = Math.min(...nodes.map((b) => b.y));
  // `undefined` até alguma ligação precisar desviar; `null` quando a grade passaria do teto.
  let grid: RouteGrid | null | undefined;
  return {
    solid,
    lines,
    names,
    paths,
    get top() {
      return top;
    },
    name(b: Box) {
      names.push(b);
      solid.add(b);
      nameBoxes.add(b);
      grid?.block(b);
      top = Math.min(top, b.y);
    },
    line(points: Point[]) {
      paths.push(points);
      lines.add(points);
      grid?.use(points);
      for (const [, y] of points) top = Math.min(top, y);
    },
    /** A caixa fica livre: longe de nós e de nomes. */
    roomy: (b: Box) => !nodeBoxes.overlaps(b, NODE_ROOM) && !nameBoxes.overlaps(b, NAME_ROOM),
    /** A grade só é montada quando alguma ligação precisa desviar. */
    open(ends: Point[]) {
      if (grid === undefined) {
        grid = routeGrid([...nodes, ...names], ends);
        for (const points of paths) grid?.use(points);
      }
      return grid;
    },
  };
};
type Scene = ReturnType<typeof scene>;

/**
 * Um lugar livre para o nome da linha: ao lado dos trechos mais compridos, afastando se preciso.
 * Primeiro longe de caixas e de linhas, com folga para outra linha passar; sem lugar assim, só
 * sem encostar em nada.
 */
export const placeLabel = (points: Point[], size: { width: number; height: number }, drawn: Scene, preferred?: Box): Box => {
  const free = (b: Box) => !drawn.solid.overlaps(b);
  const clear = (b: Box) => !drawn.lines.crosses(b) && !segments(points).some((s) => crosses(s, b));
  if (preferred && free(preferred) && clear(preferred)) return preferred;
  const length = ([p, q]: [Point, Point]) => Math.abs(q[0] - p[0]) + Math.abs(q[1] - p[1]);
  const sorted = segments(points).sort((a, b) => length(b) - length(a));
  let found: Box | undefined;
  // O mais perto primeiro; na mesma distância, com folga para outra linha passar, se houver.
  for (const away of [4, 28, 52, 76, 100, 148, 196]) {
    const spots: Box[] = [];
    for (const [p, q] of sorted) {
      for (const t of [0.5, 0.25, 0.75, 0, 1]) {
        const x = p[0] + (q[0] - p[0]) * t;
        const y = p[1] + (q[1] - p[1]) * t;
        if (p[1] === q[1]) spots.push({ x: x - size.width / 2, y: y - size.height - away, ...size }, { x: x - size.width / 2, y: y + away, ...size });
        else spots.push({ x: x + away + 2, y: y - size.height / 2, ...size }, { x: x - away - 2 - size.width, y: y - size.height / 2, ...size });
      }
    }
    found = spots.find((b) => drawn.roomy(b) && clear(b)) ?? spots.find((b) => free(b) && clear(b));
    if (found) break;
  }
  // Sem lugar perto, vai para cima de todas as caixas e linhas: nunca em cima de outra linha.
  return found ?? { x: points[0][0] - size.width / 2, y: Math.min(drawn.top, ...points.map((p) => p[1])) - size.height - 4, ...size };
};

/** O caminho que desvia de tudo; um laço sai por um lado e volta por outro. */
const around = (from: Box, to: Box, icons: [boolean, boolean], self: boolean, preferred: Side, drawn: Scene, grid: RouteGrid, meter: Meter) => {
  // O trecho entre o quadrado e a borda é da própria caixa; nenhuma outra, nem um nome nela encostado.
  const usable = (own: Box, icon: boolean) =>
    ports(own, icon, ROOMY).flatMap((p) => {
      if (!drawn.solid.crossed([p.at, p.out], [own])) return [p];
      const near = ports(own, icon, CLEAR).find((q) => q.side === p.side)!;
      return drawn.solid.crossed([near.at, near.out], [own]) ? [] : [near];
    });
  const starts = usable(from, icons[0]);
  const goals = usable(to, icons[1]);
  let found: Point[] | null = null;
  if (!self) found = grid.route(starts, goals, preferred, meter);
  else {
    // Sai pelo lado preferido; só se não der, tenta os outros.
    for (const p of [...starts].sort((a, b) => Number(b.side === preferred) - Number(a.side === preferred))) {
      found = grid.route([p], goals.filter((g) => g.side !== p.side), preferred, meter);
      if (found) break;
    }
  }
  return found && straighten(found, (s) => drawn.solid.crossed(s));
};

/**
 * Caminho de uma conexão de volta, numa raia fora de tudo o que está entre as duas pontas. Quando
 * a raia cruzaria um nó ou um nome que não é das pontas, a linha desvia (`around`).
 */
const detour = (d: Diagram, out: Layout, drawn: Scene, ends: Point[], from: string, to: string, lane: number, horizontal: boolean, total: Meter, label?: string) => {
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

  const own = [out.nodes[from], out.nodes[to]];
  if (total.left > 0 && segments(points).some((s) => drawn.solid.crossed(s, own))) {
    const share = Math.min(EDGE_WORK, total.left);
    const meter = { left: share };
    const grid = drawn.open(ends);
    // Sem grade (passaria do teto de memória), a ligação fica na raia, como sem saldo.
    const found = grid && around(own[0], own[1], [hasIcon(from), hasIcon(to)], self, horizontal ? "top" : "right", drawn, grid, meter);
    total.left -= share - meter.left;
    if (found) {
      points = found;
      at = undefined;
    }
  }
  const placed = size ? placeLabel(points, size, drawn, at) : undefined;
  drawn.line(points);
  if (placed) drawn.name(placed);
  return { points, ...(placed ? { label: placed } : {}) };
};

/**
 * Leva o canto de cima à esquerda para (0, 0): as raias de volta saem para cima. `extra`: caixas que contam para o canto
 * mas não são mexidas (a etiqueta do grupo na vista isométrica). Devolve o quanto foi deslocado.
 */
const shiftToOrigin = (out: Layout, extra: Box[] = []): [number, number] => {
  const boxes = [...Object.values(out.nodes), ...Object.values(out.groups), ...out.edges.flatMap((e) => (e.label ? [e.label] : []))];
  const points = out.edges.flatMap((e) => e.points);
  if (!boxes.length && !points.length) return [0, 0];
  const dx = -Math.min(...boxes.map((b) => b.x), ...extra.map((b) => b.x), ...points.map((p) => p[0]));
  const dy = -Math.min(...boxes.map((b) => b.y), ...extra.map((b) => b.y), ...points.map((p) => p[1]));
  const round = (n: number) => Math.round(n * 10) / 10;
  for (const b of boxes) {
    b.x = round(b.x + dx);
    b.y = round(b.y + dy);
  }
  for (const e of out.edges) e.points = e.points.map(([x, y]) => [round(x + dx), round(y + dy)]);
  return [round(dx), round(dy)];
};

export const atOrigin = (out: Layout): Layout => {
  shiftToOrigin(out);
  return out;
};

type Size = { width: number; height: number };

export const layoutDiagram = async (d: Diagram): Promise<Layout> => {
  if (d.style.view !== "isometric" || d.kind === "sequence") return layoutPlane(d, nodeSize);
  // Cada nó reserva a pegada quadrada do bloco e perde o ícone no plano (o losango do topo é o que ele mostra); o
  // resultado é projetado (#447).
  const feet = new Map(d.nodes.map((n) => [n.id, n]));
  const plain: Diagram = { ...d, nodes: d.nodes.map((n) => ({ ...n, icon: undefined })) };
  const plane = await layoutPlane(
    plain,
    (n) => {
      const side = isoSide(feet.get(n.id)!);
      return { width: side, height: side };
    },
    ISO_ROOM,
  );
  return project(d, plane);
};

/** Leva a vista plana para a isométrica: nós em blocos, grupos em pisos, linhas na altura do topo. */
const project = (d: Diagram, plane: Layout): Layout => {
  const origin = { origin: [0, 0] as [number, number] };
  const iso: IsoLayout = { origin: origin.origin, feet: {}, floors: {} };
  const out: Layout = { nodes: {}, groups: {}, edges: [], iso };
  for (const n of d.nodes) {
    const b = plane.nodes[n.id];
    iso.feet[n.id] = { x: b.x, y: b.y, side: b.width, cylinder: n.icon === "database" };
    out.nodes[n.id] = blockOf(origin, iso.feet[n.id]).box;
  }
  for (const g of d.groups) {
    iso.floors[g.key] = { ...plane.groups[g.key] };
    out.groups[g.key] = floorBox(origin, iso.floors[g.key]);
  }
  out.edges = plane.edges.map((e) => {
    const points = edgePoints(origin, e.points);
    if (!e.label) return { points };
    const [cx, cy] = place(origin, e.label.x + e.label.width / 2, e.label.y + e.label.height / 2, BLOCK_H);
    return { points, label: { x: cx - e.label.width / 2, y: cy - e.label.height / 2, width: e.label.width, height: e.label.height } };
  });
  // A etiqueta do grupo fica em cima do canto de cima do piso: entra na conta do canto da tela.
  const pills = d.groups.map((g) => {
    const [x, y] = floorCorners(origin, iso.floors[g.key])[0];
    const width = pillWidth(g.name);
    return { x: x - width / 2, y: y - 24, width, height: 20 };
  });
  const [dx, dy] = shiftToOrigin(out, pills);
  iso.origin = [dx, dy];
  return out;
};

/**
 * Quanto o plano se afasta na vista isométrica: o losango do topo e a altura do bloco passam da pegada na tela, e blocos vizinhos
 * na diagonal se cobririam; com mais vão eles ficam lado a lado (`spacing` do ELK, em múltiplos do plano).
 */
const ISO_ROOM = 1.3;

const layoutPlane = async (d: Diagram, sizeOf: (n: DiagramNode) => Size, room = 1): Promise<Layout> => {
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
          const size = sizeOf(n);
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
              // O grupo tem as próprias distâncias (as do ELK, 20 px entre camadas): na vista isométrica, as mesmas do resto.
              ...(room !== 1 ? { "elk.spacing.nodeNode": String(Math.round(48 * room)), "elk.layered.spacing.nodeNodeBetweenLayers": String(Math.round(64 * room)) } : {}),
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
      "elk.spacing.nodeNode": String(Math.round(48 * room)),
      "elk.spacing.edgeNode": "24",
      "elk.spacing.edgeEdge": "16",
      "elk.spacing.edgeLabel": "6",
      "elk.layered.spacing.nodeNodeBetweenLayers": String(Math.round(64 * room)),
      "elk.layered.spacing.edgeNodeBetweenLayers": "24",
      // Respeita a ordem do código quando o resto empata, se o diagrama couber no tempo.
      ...ordering(d, back),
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
  // O que já está no desenho: nós, nomes dos grupos e o que o ELK traçou.
  const drawn = scene(Object.values(out.nodes));
  for (const g of d.groups) drawn.name(groupPill(out.groups[g.key], g.name));
  for (const e of out.edges) {
    if (!e) continue;
    drawn.line(e.points);
    if (e.label) drawn.name(e.label);
  }
  // Os pontos por onde as de volta podem sair e chegar dão linhas à grade.
  const ends = d.edges.flatMap((e, i) =>
    back[i] ? [e.from, e.to].flatMap((id) => [ROOMY, CLEAR].flatMap((clear) => ports(out.nodes[id], !!d.nodes.find((n) => n.id === id)!.icon, clear).map((p) => p.out))) : [],
  );
  d.edges.forEach((e, i) => {
    if (back[i]) out.edges[i] = detour(d, out, drawn, ends, e.from, e.to, lanes++, horizontal, work, e.label);
  });
  return atOrigin(out);
};
