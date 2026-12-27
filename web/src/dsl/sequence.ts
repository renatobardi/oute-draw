// Layout do diagrama de sequência (#382): participantes no topo, uma linha de vida tracejada
// por participante e uma mensagem por linha, de cima para baixo, na ordem do código. Sem ELK: as
// posições são contas sobre o texto, então o mesmo código dá o mesmo desenho e o custo cresce com
// o número de mensagens, não com o que elas ligam.

import { EDGE_TEXT, nodeSize, textWidth, type Box, type Layout, type Lifeline } from "./layout.ts";
import type { Diagram } from "./model.ts";

/** Espaço livre entre duas colunas além do que os cabeçalhos e os rótulos pedem. */
const COLUMN_GAP = 40;
/** Folga dos dois lados do rótulo de uma mensagem. */
const LABEL_PAD = 24;
/** Altura e largura do laço de uma autochamada. */
export const LOOP = { width: 36, height: 24 };
/** Distância entre o rodapé dos cabeçalhos e a primeira mensagem. */
const FIRST = 40;
/** De uma linha de mensagem à seguinte: o rótulo (20) fica em cima da linha. */
const ROW = 48;
/** A linha de vida passa um pouco da última mensagem. */
const TAIL = 32;
/** Altura do rótulo de uma mensagem. */
export const LABEL_HEIGHT = 20;

export const labelBox = (label: string) => ({ width: textWidth(label, EDGE_TEXT) + 12, height: LABEL_HEIGHT });

/**
 * Posições de um diagrama de sequência. `edges[i]` é a mensagem `i`: uma reta horizontal de uma linha de
 * vida à outra, ou o laço de uma autochamada; `label` é o rótulo, em cima da reta (ao lado, no laço).
 */
export const layoutSequence = (d: Diagram): Layout => {
  const sizes = d.nodes.map((n) => ({ id: n.id, ...nodeSize(n), icon: !!n.icon }));
  const column = new Map(sizes.map((s, i) => [s.id, i]));

  // Distância mínima de cada coluna à seguinte: os dois cabeçalhos lado a lado.
  const gap = sizes.slice(1).map((s, i) => Math.ceil((sizes[i].width + s.width) / 2) + COLUMN_GAP);
  // E o que cada mensagem pede entre as colunas dela, das mais curtas às mais longas: um rótulo que
  // atravessa três colunas se apoia na soma das três distâncias, e a falta vai para a última.
  const needs = d.edges.flatMap((e) => {
    const [a, b] = [column.get(e.from)!, column.get(e.to)!];
    if (!e.label) return [];
    const wide = labelBox(e.label).width + LABEL_PAD;
    // Autochamada: o rótulo fica ao lado do laço, e não pode alcançar a coluna da direita.
    if (a === b) return a < gap.length ? [{ from: a, to: a + 1, need: LOOP.width + 8 + wide }] : [];
    return [{ from: Math.min(a, b), to: Math.max(a, b), need: wide }];
  });
  for (const { from, to, need } of needs.sort((x, y) => x.to - x.from - (y.to - y.from))) {
    let have = 0;
    for (let k = from; k < to; k++) have += gap[k];
    if (have < need) gap[to - 1] += need - have;
  }

  const centres: number[] = [];
  let x = (sizes[0]?.width ?? 0) / 2;
  sizes.forEach((_, i) => {
    centres.push(x);
    x += gap[i] ?? 0;
  });

  const lifelines: Record<string, Lifeline> = {};
  const out: Layout = { nodes: {}, groups: {}, edges: [], lifelines };
  let bottom = 0;
  sizes.forEach((s, i) => {
    out.nodes[s.id] = { x: centres[i] - s.width / 2, y: 0, width: s.width, height: s.height };
    bottom = Math.max(bottom, s.height);
  });

  let y = bottom + FIRST;
  // Onde a última mensagem termina: a linha de vida passa um pouco dele.
  let last = bottom;
  for (const e of d.edges) {
    const [a, b] = [column.get(e.from)!, column.get(e.to)!];
    if (a === b) {
      const x0 = centres[a];
      const points: [number, number][] = [[x0, y], [x0 + LOOP.width, y], [x0 + LOOP.width, y + LOOP.height], [x0, y + LOOP.height]];
      const size = e.label ? labelBox(e.label) : null;
      const label: Box | undefined = size ? { x: x0 + LOOP.width + 8, y: y + (LOOP.height - size.height) / 2, ...size } : undefined;
      out.edges.push({ points, ...(label ? { label } : {}) });
      last = y + LOOP.height;
      y += LOOP.height + ROW - LABEL_HEIGHT;
      continue;
    }
    const points: [number, number][] = [[centres[a], y], [centres[b], y]];
    const size = e.label ? labelBox(e.label) : null;
    const label: Box | undefined = size ? { x: (centres[a] + centres[b]) / 2 - size.width / 2, y: y - size.height - 4, ...size } : undefined;
    out.edges.push({ points, ...(label ? { label } : {}) });
    last = y;
    y += ROW;
  }

  sizes.forEach((s, i) => {
    lifelines[s.id] = { x: centres[i], top: s.height, bottom: Math.max(last, s.height) + TAIL };
  });
  return out;
};
