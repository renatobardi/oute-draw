// Os casos das partes 4 e 8 de modelos-estilo.mjs, e o que o roteiro escolhe no desenho para cada um (#553).
// Cada caso diz o id do nó no código do modelo: os elementos que o app faz desse nó levam o id.
// Sem dependências: o CI roda isto nos desenhos dos modelos (web/test/browser-check-casos.test.mjs).

/** Parte 4: o que se arrasta. Cartões à vista: a 1280 px o painel "Estilo do diagrama" cobre a primeira coluna das grades. */
export const MOVER = [
  { nome: "Arquitetura", slug: "arquitetura", rotulo: "Arquitetura, Banco (seta presa e nome)", no: "banco" },
  { nome: "Arquitetura", slug: "arquitetura-grupo", rotulo: "Arquitetura, Aplicação (no quadro Servidor)", no: "aplicacao" },
  { nome: "Fluxo", slug: "fluxo", rotulo: "Fluxo, losango", no: "aprovado" },
  { nome: "Sequência", slug: "sequencia", rotulo: "Sequência, participante API", no: "api" },
  { nome: "Modelo de dados", slug: "modelo-de-dados", rotulo: "Modelo de dados, tabela Usuário (grupo e seta)", no: "usuario" },
  { nome: "Roadmap", slug: "roadmap", rotulo: "Roadmap, cartão Monitoramento (grupo)", no: "f4" },
  { nome: "Retro", slug: "retro", rotulo: "Retro, cartão Testes lentos (grupo)", no: "m1" },
];

/**
 * Parte 8: o que se redimensiona. O modelo de dados fica de fora (#553): a tabela (#443) tem o nome no cabeçalho, e
 * não no meio da caixa. Nas grades (#444) e nos diagramas por código o nome e a caixa são um grupo: o clique pega os dois.
 */
export const REDIMENSIONAR = [
  { nome: "Retro", slug: "retro", no: "m1" },
  { nome: "Roadmap", slug: "roadmap", no: "f2" },
  { nome: "Fluxo", slug: "fluxo", no: "revisar" },
];

/** O nó `no` no desenho `els`. */
export const noDe = (els, no) => {
  const caixa = els.find((e) => e.id === `dsl-n-${no}`);
  return {
    caixa,
    titulo: els.find((e) => e.id === `dsl-n-${no}-label`),
    /** O grupo do nó: a caixa, o nome e o que mais o desenho põe junto. */
    pecas: els.filter((e) => e.groupIds.includes(`dsl-ng-${no}`)),
    /** As setas com uma ponta presa na caixa. */
    presas: els.filter((e) => e.startBinding?.elementId === caixa.id || e.endBinding?.elementId === caixa.id),
    /** A linha de vida: só o participante da Sequência tem. */
    vida: els.find((e) => e.id === `dsl-l-${no}`),
  };
};
