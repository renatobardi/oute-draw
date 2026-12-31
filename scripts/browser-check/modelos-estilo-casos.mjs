// Os casos das partes 4 e 8 de modelos-estilo.mjs (#553). Só dado: o roteiro não escolhe nada no desenho. Cada linha diz
// os ids dos elementos, e o CI confere cada uma com o desenho do modelo (web/test/browser-check-casos.test.mjs).

/** Parte 4: o que se arrasta. Cartões à vista: a 1280 px o painel "Estilo do diagrama" cobre a primeira coluna das grades. */
export const MOVER = [
  { nome: "Arquitetura", slug: "arquitetura", rotulo: "Arquitetura, Banco (seta presa e nome)", caixa: "dsl-n-banco", grupo: ["dsl-n-banco", "dsl-n-banco-label"], setas: ["dsl-e-2"] },
  { nome: "Arquitetura", slug: "arquitetura-grupo", rotulo: "Arquitetura, Aplicação (no quadro Servidor)", caixa: "dsl-n-aplicacao", grupo: ["dsl-n-aplicacao", "dsl-n-aplicacao-label"], setas: ["dsl-e-1", "dsl-e-2"] },
  { nome: "Fluxo", slug: "fluxo", rotulo: "Fluxo, losango", caixa: "dsl-n-aprovado", grupo: ["dsl-n-aprovado", "dsl-n-aprovado-label"], setas: ["dsl-e-0", "dsl-e-1", "dsl-e-2"] },
  { nome: "Sequência", slug: "sequencia", rotulo: "Sequência, participante API", caixa: "dsl-n-api", grupo: ["dsl-n-api", "dsl-n-api-icon", "dsl-n-api-label"], setas: [], linhaDeVida: true },
  {
    nome: "Modelo de dados",
    slug: "modelo-de-dados",
    rotulo: "Modelo de dados, tabela Usuário (grupo e seta)",
    caixa: "dsl-n-usuario",
    grupo: ["dsl-n-usuario", "dsl-n-usuario-label", "dsl-r-usuario", "dsl-k-usuario-0", "dsl-f-usuario-0", "dsl-f-usuario-1", "dsl-f-usuario-2"],
    setas: ["dsl-e-0", "dsl-e-3"],
  },
  { nome: "Roadmap", slug: "roadmap", rotulo: "Roadmap, cartão Monitoramento (grupo)", caixa: "dsl-n-f4", grupo: ["dsl-n-f4", "dsl-n-f4-label"], setas: [] },
  { nome: "Retro", slug: "retro", rotulo: "Retro, cartão Testes lentos (grupo)", caixa: "dsl-n-m1", grupo: ["dsl-n-m1", "dsl-n-m1-label"], setas: [] },
];

/**
 * Parte 8: o que se redimensiona. O modelo de dados fica de fora (#553): a tabela (#443) tem o nome no cabeçalho, e
 * não no meio da caixa. Nas grades (#444) e nos diagramas por código o nome e a caixa são um grupo: o clique pega os dois.
 */
export const REDIMENSIONAR = [
  { nome: "Retro", slug: "retro", caixa: "dsl-n-m1", titulo: "dsl-n-m1-label", setas: [] },
  { nome: "Roadmap", slug: "roadmap", caixa: "dsl-n-f2", titulo: "dsl-n-f2-label", setas: [] },
  { nome: "Fluxo", slug: "fluxo", caixa: "dsl-n-revisar", titulo: "dsl-n-revisar-label", setas: ["dsl-e-2"] },
];
