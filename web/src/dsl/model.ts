// Linguagem de diagrama (issue #16): o que o parser produz e o que o layout e o compilador leem.
// Sem imports de runtime: os testes rodam estes módulos direto no Node.

export type Lang = "pt" | "en";

/** Papéis semânticos; os mesmos ids que o editor grava em `customData.role`. */
export type Role = "externo" | "servico" | "seguranca" | "dados" | "mensageria" | "destaque" | "pessoa" | "ia";

/** Forma do nó (#383): sem ela vale a caixa; `decision` é o losango e `terminal` a elipse (início e fim). */
export type Shape = "decision" | "terminal";

/** Paletas embutidas que o desenho pode escolher; sem uma, vale a do time. */
export type PaletteName = "oute" | "contraste";

export type Direction = "right" | "left" | "down" | "up";

/** Vista do diagrama (#447): `flat` é o plano de sempre; `isometric` projeta nós em blocos e grupos em pisos. */
export type View = "flat" | "isometric";

/**
 * Bloco `estilo`: `direction` é do layout; o resto é só pintura (`restyle.ts`) e não move nós.
 * Os valores são os canônicos, em inglês.
 */
export interface DiagramStyle {
  direction?: Direction;
  /** Como `direction`, é do layout: muda a projeção, nunca o conteúdo nem a pintura. */
  view?: View;
  color?: "pastel" | "strong" | "outline";
  finish?: "clean" | "sketch";
  font?: "inter" | "mono" | "handwritten";
  connector?: "elbow" | "straight" | "arc";
  text?: "s" | "m" | "l";
  /**
   * Só no documento do desenho, nunca no código: "oute" pinta com a paleta do "Padrão do Draw" em vez da do time (#24);
   * "contraste" pinta com a paleta embutida do Alto contraste (#425).
   */
  palette?: PaletteName;
}

/** Quantos, numa ponta de uma relação (#440). `*` e `0..*` são a mesma coisa; o código guarda o que foi escrito. */
export type Cardinality = "1" | "0..1" | "1..*" | "0..*" | "*";

/** Campo de uma entidade (#440). */
export interface DiagramField {
  name: string;
  type?: string;
  /** Chave primária. */
  key?: boolean;
  /** Chave estrangeira. */
  ref?: boolean;
}

/** Tabela simples (#440): só textos. Cada linha tem uma célula por coluna. */
export interface DiagramTable {
  columns: string[];
  rows: string[][];
}

/**
 * Grade (#441): os nomes das colunas e das linhas, ou só quantas são (sem nome, citadas pelo número). Sem `rows`, há uma
 * linha só, sem nome. `axes`: o eixo horizontal e, se houver, o vertical.
 */
export interface DiagramBoard {
  columns: string[] | number;
  rows?: string[] | number;
  axes?: string[];
}

/** Onde o cartão fica na grade, a partir de 0, e quantas colunas ele ocupa. */
export interface DiagramCell {
  column: number;
  row: number;
  span: number;
}

export interface DiagramNode {
  id: string;
  label: string;
  icon?: string;
  /** Forma do nó; sem ela, caixa. Não vale junto com `icon`. */
  shape?: Shape;
  /** Linha menor embaixo do nome. */
  caption?: string;
  /** Só o papel escrito no código; sem ele vale o do grupo. */
  role?: Role;
  /** Chave do grupo que o contém. */
  group: string | null;
  /** Posição no código, comum a nós e grupos. */
  order: number;
  /** Só na tabela (#440): os campos da entidade, na ordem do código. */
  fields?: DiagramField[];
  /** Só na grade (#441). */
  cell?: DiagramCell;
}

export interface DiagramGroup {
  key: string;
  name: string;
  role?: Role;
  parent: string | null;
  order: number;
}

export interface DiagramEdge {
  from: string;
  to: string;
  async: boolean;
  label?: string;
  /** Só na tabela (#440): a cardinalidade do lado de `from` e do lado de `to`. */
  ends?: { from?: Cardinality; to?: Cardinality };
}

/** Nota presa a um nó ou a um grupo; sem nenhum, é do diagrama. */
export interface DiagramNote {
  text: string;
  node?: string;
  /** Chave do grupo. */
  group?: string;
}

/** Moldura em volta de nós e grupos. */
export interface DiagramHighlight {
  nodes: string[];
  /** Chaves dos grupos. */
  groups: string[];
  label?: string;
  /** Linha do código, para o aviso; não faz parte do diagrama. */
  line?: number;
}

/** Modos da linguagem com layout próprio. */
export type DiagramKind = "sequence" | "swimlane" | "table" | "grid";

export interface Diagram {
  lang: Lang;
  /**
   * `sequence` (#382): participantes (os nós) em ordem, mensagens (as conexões) em ordem, de cima para baixo.
   * Sem grupos, título, notas nem destaques.
   * `swimlane` (#439): cada grupo é uma faixa e os nós, passos em colunas, na ordem das conexões.
   * `table` (#440): entidades (os nós) com campos e relações (as conexões), ou uma tabela simples (`table`), nunca as duas.
   * `grid` (#441): cartões (os nós) em colunas e linhas (`board`), sem conexões nem grupos.
   * Sem ele, o diagrama é o de sempre.
   */
  kind?: DiagramKind;
  table?: DiagramTable;
  board?: DiagramBoard;
  title?: string;
  notes?: DiagramNote[];
  highlights?: DiagramHighlight[];
  style: DiagramStyle;
  nodes: DiagramNode[];
  groups: DiagramGroup[];
  edges: DiagramEdge[];
}

export interface Problem {
  line: number;
  column: number;
  message: string;
}

export interface ParseResult {
  diagram: Diagram;
  errors: Problem[];
  /** Trecho do código com o valor de cada chave de estilo escrita (a última vale). */
  styleAt?: Partial<Record<keyof DiagramStyle, [number, number]>>;
  /** O que foi lido mas não entra no desenho (Mermaid e PlantUML), ou entra como outra coisa. */
  warnings: Problem[];
}

/** Tetos para o layout não travar o navegador. `fields`: os campos de todas as entidades juntas, ou as células de uma tabela simples. `tracks`: colunas, ou linhas, de uma grade; `cards`: cartões numa célula dela. */
export const DSL_LIMITS = { source: 20_000, nodes: 300, edges: 600, depth: 8, fields: 1_000, tracks: 60, cards: 20, notes: 30, highlights: 30, title: 120, note: 500, label: 80 };

export const emptyDiagram = (): Diagram => ({ lang: "pt", style: {}, nodes: [], groups: [], edges: [] });

/** Quantas colunas, ou linhas, uma grade tem (#441). */
export const trackCount = (tracks: string[] | number | undefined): number => (typeof tracks === "number" ? tracks : (tracks?.length ?? 1));
