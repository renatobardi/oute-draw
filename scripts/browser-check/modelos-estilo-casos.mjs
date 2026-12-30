// Os casos das partes 4 e 8 de modelos-estilo.mjs, e como o roteiro acha no desenho o que vai arrastar (#553).
// Sem dependência do Playwright: o CI roda isto nos desenhos dos modelos (web/test/browser-check-casos.test.mjs).
// Os seis modelos são código: o nome não é texto preso à caixa (containerId), é do mesmo grupo dela.
/** Parte 4: o que se arrasta. Cartões à vista: a 1280 px o painel "Estilo do diagrama" cobre a primeira coluna das grades. */
export const MOVER = [
  { nome: "Arquitetura", slug: "arquitetura", rotulo: "Arquitetura, Banco (seta presa e texto)", texto: "Banco de dados" },
  { nome: "Arquitetura", slug: "arquitetura-grupo", rotulo: "Arquitetura, Aplicação (no quadro Servidor)", texto: "Aplicação" },
  { nome: "Fluxo", slug: "fluxo", rotulo: "Fluxo, losango", texto: "Aprovado?" },
  { nome: "Sequência", slug: "sequencia", rotulo: "Sequência, participante API", texto: "API" },
  { nome: "Modelo de dados", slug: "modelo-de-dados", rotulo: "Modelo de dados, tabela Usuário (grupo e seta)", texto: "Usuário" },
  { nome: "Roadmap", slug: "roadmap", rotulo: "Roadmap, cartão Monitoramento (grupo)", texto: "Monitoramento" },
  { nome: "Retro", slug: "retro", rotulo: "Retro, cartão Testes lentos (grupo)", texto: "Testes lentos" },
];

/**
 * Parte 8: o que se redimensiona. O modelo de dados fica de fora (#553): a tabela (#443) tem o nome no cabeçalho, e
 * não no meio da caixa. Nas grades (#444) e nos diagramas por código o nome e a caixa são um grupo: o clique pega os dois.
 */
export const REDIMENSIONAR = [
  { nome: "Retro", slug: "retro", texto: "Testes lentos" },
  { nome: "Roadmap", slug: "roadmap", texto: "Editor e galeria" },
  { nome: "Fluxo", slug: "fluxo", texto: "Revisar" },
];

/** A caixa que tem `texto`: o nó de quem o texto é o nome. */
export const caixaDe = (els, texto) => {
  const { id } = els.find((e) => e.type === "text" && e.text === texto).customData.dsl;
  return els.find((e) => e.id === `dsl-n-${id}`);
};

/** Quem anda junto com a caixa (o nome, entre eles): o grupo mais de fora dela, sem as setas. */
export const irmaosDe = (els, alvo) => els.filter((e) => e.groupIds.includes(alvo.groupIds.at(-1)) && e.type !== "arrow");
