// Quadros de um diagrama: o orçamento de complexidade que a IA segue (docs/dsl.md, "Quadros").
// Sem imports de runtime: roda no Node e no interpretador do servidor.
import type { Diagram } from "./model.ts";

/** Até quanto cabe em um quadro. */
export const FRAME_BUDGET = { nodes: 9, edges: 12 };

/** Nome do quadro dos nós que não estão em nenhum grupo. */
export const ROOT_FRAME = "(fora de grupo)";

export interface Frame {
  name: string;
  nodes: number;
  edges: number;
}

/**
 * Um quadro é um grupo do nível de cima, com tudo o que há dentro dele; os nós fora de grupo
 * formam outro. A ligação entre dois quadros conta nos dois, porque é desenhada nos dois.
 */
export const framesOf = (d: Diagram): Frame[] => {
  const groups = new Map(d.groups.map((g) => [g.key, g]));
  const top = (key: string | null): string => {
    let at = key;
    for (let hops = 0; at !== null && hops <= d.groups.length; hops++) {
      const g = groups.get(at);
      if (!g || g.parent === null) return g ? g.key : ROOT_FRAME;
      at = g.parent;
    }
    return ROOT_FRAME;
  };

  const frameOfNode = new Map(d.nodes.map((n) => [n.id, top(n.group)]));
  const stats = new Map<string, Frame>();
  const frame = (key: string): Frame => {
    let f = stats.get(key);
    if (!f) {
      f = { name: key === ROOT_FRAME ? ROOT_FRAME : (groups.get(key)?.name ?? key), nodes: 0, edges: 0 };
      stats.set(key, f);
    }
    return f;
  };
  // Na ordem do código: o primeiro quadro é o que aparece primeiro.
  for (const g of [...d.groups].filter((x) => x.parent === null).sort((a, b) => a.order - b.order)) frame(g.key);
  for (const n of d.nodes) frame(frameOfNode.get(n.id) ?? ROOT_FRAME).nodes++;
  for (const e of d.edges) {
    const ends = new Set([frameOfNode.get(e.from), frameOfNode.get(e.to)]);
    for (const key of ends) if (key !== undefined) frame(key).edges++;
  }
  return [...stats.values()].filter((f) => f.nodes > 0 || f.edges > 0);
};

/** O que passa do orçamento, em português, um quadro por linha. Vazio: cabe. */
export const overBudget = (frames: readonly Frame[]): string[] =>
  frames.flatMap((f) => {
    const over: string[] = [];
    if (f.nodes > FRAME_BUDGET.nodes) over.push(`${f.nodes} nós (máximo ${FRAME_BUDGET.nodes})`);
    if (f.edges > FRAME_BUDGET.edges) over.push(`${f.edges} ligações (máximo ${FRAME_BUDGET.edges})`);
    return over.length ? [`O quadro "${f.name}" tem ${over.join(" e ")}.`] : [];
  });
