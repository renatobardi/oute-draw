// Grade (#441): colunas, linhas e cartões. Serve a story map, matriz de dois eixos, quadro e cronograma.
//
// Sem ELK: a célula de cada cartão está no código. As colunas têm todas a mesma largura (a do cartão mais largo) e cada linha,
// a altura da pilha mais alta dela. Os cartões de uma célula empilham na ordem do código; o que ocupa várias colunas fica
// abaixo do que já houver em qualquer uma delas, então nenhum cartão passa sobre outro.

import { CAPTION_TEXT, TILE, nodeSize, textWidth, type Box, type BoardName, type Layout } from "./layout.ts";
import { trackCount, type Diagram, type DiagramNode } from "./model.ts";
import { HEADER, PAD, reserved } from "./table.ts";

/** Folga dentro do cartão, e entre o ícone e o nome. */
export const CARD_PAD = 12;
/** Lado do ícone no cartão; a peça (#451) é um desenho, e fica maior. */
export const CARD_ICON = (icon: string) => (icon.startsWith("piece:") ? 36 : 24);
/** Folga entre o cartão e a borda da célula, e entre dois cartões: cabe a moldura de um destaque sem tocar no vizinho. */
const GAP = 16;
/** Faixa do nome de um eixo. */
const AXIS = 32;

const cardSize = (n: DiagramNode) => {
  if (!n.icon) return nodeSize(n);
  // O nome fica no meio do cartão, alinhado com o dos vizinhos: a folga do ícone vale dos dois lados.
  const text = Math.max(reserved(n.label), n.caption ? textWidth(n.caption, CAPTION_TEXT) : 0);
  return { width: Math.max(120, text + 2 * (2 * CARD_PAD + CARD_ICON(n.icon))), height: TILE };
};

export const layoutGrid = (d: Diagram): Layout => {
  const empty: Layout = { nodes: {}, groups: {}, edges: [] };
  if (!d.board) return empty;
  const { columns, rows, axes = [] } = d.board;
  const [wide, tall] = [trackCount(columns), trackCount(rows)];
  const named = (tracks: typeof rows) => (Array.isArray(tracks) ? tracks : []);
  const cards = d.nodes.map((n) => ({ id: n.id, cell: n.cell!, size: cardSize(n) }));

  let width = Math.max(...named(columns).map(reserved), 0) + 2 * PAD;
  for (const { cell, size } of cards) width = Math.max(width, (size.width + 2 * GAP) / cell.span);
  // O nome do eixo não passa da grade: o quadro cresce até caber.
  if (axes[0]) width = Math.max(width, reserved(axes[0]) / wide);
  width = Math.ceil(width);

  // A altura já ocupada em cada coluna da linha, e onde cada cartão começa dentro dela.
  const filled = Array.from({ length: tall }, () => new Float64Array(wide).fill(GAP));
  const tops = cards.map(({ cell, size }) => {
    const line = filled[cell.row];
    let top = GAP;
    for (let c = cell.column; c < cell.column + cell.span; c++) top = Math.max(top, line[c]);
    for (let c = cell.column; c < cell.column + cell.span; c++) line[c] = top + size.height + GAP;
    return top;
  });
  const heights = filled.map((line) => line.reduce((a, b) => Math.max(a, b), TILE + 2 * GAP));
  if (axes[1]) {
    const missing = reserved(axes[1]) - heights.reduce((a, b) => a + b, 0);
    if (missing > 0) heights.forEach((h, i) => (heights[i] = h + Math.ceil(missing / tall)));
  }

  const side = Math.max(0, ...named(rows).map((name) => reserved(name) + 2 * PAD));
  const head = named(columns).length ? HEADER : 0;
  const [left, top] = [axes[1] ? AXIS : 0, 0];
  // A borda do quadro, a dos nomes (se houver) e uma por coluna ou linha.
  const xs = side ? [left] : [];
  for (let c = 0; c <= wide; c++) xs.push(left + side + c * width);
  const ys = head ? [top] : [];
  let y = top + head;
  const rowAt = heights.map((h) => {
    ys.push(y);
    y += h;
    return y - h;
  });
  ys.push(y);

  const box: Box = { x: left, y: top, width: side + wide * width, height: y - top };
  const names: BoardName[] = [
    ...named(columns).map((value, i): BoardName => ({ of: "column", i, value, cx: left + side + (i + 0.5) * width, cy: top + head / 2 })),
    ...named(rows).map((value, i): BoardName => ({ of: "row", i, value, cx: left + side / 2, cy: rowAt[i] + heights[i] / 2 })),
    ...(axes[0] ? [{ of: "axis", i: 0, value: axes[0], cx: left + side + (wide * width) / 2, cy: y + AXIS / 2 } as const] : []),
    ...(axes[1] ? [{ of: "axis", i: 1, value: axes[1], cx: left - AXIS / 2, cy: top + head + (y - top - head) / 2 } as const] : []),
  ];
  const out: Layout = { ...empty, nodes: {}, board: { box, outer: { x: 0, y: 0, width: left + box.width, height: y + (axes[0] ? AXIS : 0) }, xs, ys, names } };
  cards.forEach(({ id, cell, size }, i) => {
    out.nodes[id] = { x: left + side + cell.column * width + GAP, y: rowAt[cell.row] + tops[i], width: cell.span * width - 2 * GAP, height: size.height };
  });
  return out;
};
