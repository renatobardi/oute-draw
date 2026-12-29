// Quadros de um diagrama: o orçamento de complexidade que a IA segue (docs/dsl.md, "Quadros").
// Sem imports de runtime: roda no Node e no interpretador do servidor.
import type { Diagram } from "./model.ts";

/** Até quanto cabe em um quadro. */
export const FRAME_BUDGET = { nodes: 9, edges: 12 };

/**
 * O orçamento da sequência (#382): uma sequência é um quadro só, sem grupos. Cabem mais mensagens que conexões num
 * quadro (cada uma é uma linha, de cima para baixo) e menos participantes (cada um é uma coluna).
 */
export const SEQUENCE_BUDGET = { nodes: 7, edges: 20 };

/**
 * O orçamento da raia (#439): o diagrama inteiro é um quadro só, porque as faixas dividem as mesmas colunas. Cabem mais
 * passos que num quadro comum, porque cada um tem a faixa e a coluna dele.
 */
export const SWIMLANE_BUDGET = { nodes: 12, edges: 16 };

/**
 * O orçamento da tabela (#440): as entidades e as relações, num quadro só. Cada entidade já traz os campos dela, então cabem
 * menos que num quadro comum. Na tabela simples contam as linhas.
 */
export const TABLE_BUDGET = { nodes: 8, edges: 12 };
export const SIMPLE_TABLE_BUDGET = { nodes: 12, edges: 0 };

/** O orçamento da grade (#441): os cartões, num quadro só. Cada um tem a célula dele e não há ligações, então cabem mais. */
export const GRID_BUDGET = { nodes: 16, edges: 0 };

/** O orçamento que vale para o diagrama. */
export const budgetOf = (d: Pick<Diagram, "kind" | "table">) =>
  d.kind === "table" ? (d.table ? SIMPLE_TABLE_BUDGET : TABLE_BUDGET) : d.kind === "sequence" ? SEQUENCE_BUDGET : d.kind === "swimlane" ? SWIMLANE_BUDGET : d.kind === "grid" ? GRID_BUDGET : FRAME_BUDGET;

/** Nome do quadro da sequência. */
export const SEQUENCE_FRAME = "(sequência)";

/** Nome do quadro da raia. */
export const SWIMLANE_FRAME = "(raia)";

/** Nome do quadro da tabela com entidades e do da tabela simples. */
export const TABLE_FRAME = "(tabela)";
export const SIMPLE_TABLE_FRAME = "(tabela simples)";

/** Nome do quadro da grade. */
export const GRID_FRAME = "(grade)";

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
  if (d.table) return [{ name: SIMPLE_TABLE_FRAME, nodes: d.table.rows.length, edges: 0 }];
  if (d.kind) return d.nodes.length || d.edges.length ? [{ name: { sequence: SEQUENCE_FRAME, swimlane: SWIMLANE_FRAME, table: TABLE_FRAME, grid: GRID_FRAME }[d.kind], nodes: d.nodes.length, edges: d.edges.length }] : [];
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
export const overBudget = (frames: readonly Frame[], budget: { nodes: number; edges: number } = FRAME_BUDGET): string[] =>
  frames.flatMap((f) => {
    const over: string[] = [];
    const sequence = f.name === SEQUENCE_FRAME;
    const swimlane = f.name === SWIMLANE_FRAME;
    const grid = f.name === GRID_FRAME;
    const [table, simple] = [f.name === TABLE_FRAME, f.name === SIMPLE_TABLE_FRAME];
    if (f.nodes > budget.nodes) over.push(`${f.nodes} ${sequence ? "participantes" : swimlane ? "passos" : table ? "entidades" : simple ? "linhas" : grid ? "cartões" : "nós"} (máximo ${budget.nodes})`);
    if (f.edges > budget.edges) over.push(`${f.edges} ${sequence ? "mensagens" : "ligações"} (máximo ${budget.edges})`);
    return over.length ? [`${sequence ? "A sequência" : swimlane ? "A raia" : table || simple ? "A tabela" : grid ? "A grade" : `O quadro "${f.name}"`} tem ${over.join(" e ")}.`] : [];
  });
