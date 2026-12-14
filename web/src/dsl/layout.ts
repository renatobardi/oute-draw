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

/** Caminho de uma conexão de volta, numa raia fora de tudo o que está entre as duas pontas. */
const detour = (d: Diagram, out: Layout, from: string, to: string, lane: number, horizontal: boolean, label?: string) => {
  // Meio do quadrado (nó com ícone) ou da caixa.
  const anchor = (id: string) => {
    const b = out.nodes[id];
    const icon = !!d.nodes.find((n) => n.id === id)!.icon;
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
  let points: [number, number][];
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
  return { points, ...(at ? { label: at } : {}) };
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
  d.edges.forEach((e, i) => {
    if (back[i]) {
      out.edges.push(detour(d, out, e.from, e.to, lanes++, horizontal, e.label));
      return;
    }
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
    out.edges.push({ points, ...(label ? { label: box(label) } : {}) });
  });
  return atOrigin(out);
};
