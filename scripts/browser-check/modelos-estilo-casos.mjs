// Os casos das partes 4 e 8 de modelos-estilo.mjs, e como o roteiro acha no desenho o que vai arrastar (#553).
// Sem dependência do Playwright: o CI roda isto nos desenhos dos modelos (web/test/browser-check-textos.test.mjs).
export const TEXTOS = {
  architecture: { banco: "Banco de dados", aplicacao: "Aplicação" },
  flow: { decisao: "Aprovado?", passo: "Revisar" },
  sequence: { participante: "API" },
  "data-model": { entidade: "Usuário" },
  // Cartões à vista: a 1280 px o painel "Estilo do diagrama" cobre a primeira coluna das grades.
  roadmap: { cartao: "Monitoramento", outro: "Editor e galeria" },
  retro: { cartao: "Testes lentos" },
};

/** Parte 4: o que se arrasta. */
export const MOVER = [
  { nome: "Arquitetura", slug: "arquitetura", rotulo: "Arquitetura, Banco (seta presa e texto)", texto: TEXTOS.architecture.banco },
  { nome: "Arquitetura", slug: "arquitetura-grupo", rotulo: "Arquitetura, Aplicação (no quadro Servidor)", texto: TEXTOS.architecture.aplicacao },
  { nome: "Fluxo", slug: "fluxo", rotulo: "Fluxo, losango", texto: TEXTOS.flow.decisao },
  { nome: "Sequência", slug: "sequencia", rotulo: "Sequência, participante API", texto: TEXTOS.sequence.participante },
  { nome: "Modelo de dados", slug: "modelo-de-dados", rotulo: "Modelo de dados, tabela Usuário (grupo e seta)", texto: TEXTOS["data-model"].entidade },
  { nome: "Roadmap", slug: "roadmap", rotulo: `Roadmap, cartão ${TEXTOS.roadmap.cartao} (grupo)`, texto: TEXTOS.roadmap.cartao },
  { nome: "Retro", slug: "retro", rotulo: `Retro, cartão ${TEXTOS.retro.cartao} (grupo)`, texto: TEXTOS.retro.cartao },
];

/**
 * Parte 8: o que se redimensiona. O modelo de dados fica de fora (#553): a tabela (#443) tem o nome no cabeçalho, e
 * não no meio da caixa. Nas grades (#444) e nos diagramas por código o nome e a caixa são um grupo: o clique pega os dois.
 */
export const REDIMENSIONAR = [
  { nome: "Retro", slug: "retro", texto: TEXTOS.retro.cartao },
  { nome: "Roadmap", slug: "roadmap", texto: TEXTOS.roadmap.outro },
  { nome: "Fluxo", slug: "fluxo", texto: TEXTOS.flow.passo },
];

/** A caixa que tem `texto`. */
export const caixaDe = (els, texto) => {
  const t = els.find((e) => e.type === "text" && e.text === texto);
  const id = t.containerId ?? `dsl-n-${t.customData?.dsl?.id}`;
  return els.find((e) => e.id === id);
};

/** Os textos presos a alguma caixa de `moveu`. */
export const presosDe = (antes, moveu) => antes.filter((e) => e.type === "text" && moveu.some((m) => m.id === e.containerId));

/** Quem anda junto com a caixa: o grupo mais de fora dela, sem as setas. */
export const irmaosDe = (els, alvo) => {
  const grupo = alvo.groupIds?.at(-1);
  return grupo ? els.filter((e) => e.groupIds?.includes(grupo) && e.type !== "arrow") : [];
};
