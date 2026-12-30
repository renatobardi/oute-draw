// Os textos que modelos-estilo.mjs procura no desenho de cada modelo, para clicar, arrastar e redimensionar (#553).
// Sem dependência do Playwright: o CI confere cada um no código do modelo (web/test/browser-check-textos.test.mjs).
export const TEXTOS = {
  architecture: { banco: "Banco de dados", aplicacao: "Aplicação" },
  flow: { decisao: "Aprovado?", passo: "Revisar" },
  sequence: { participante: "API" },
  "data-model": { entidade: "Usuário" },
  // Cartões à vista: a 1280 px o painel "Estilo do diagrama" cobre a primeira coluna das grades.
  roadmap: { cartao: "Monitoramento", outro: "Editor e galeria" },
  retro: { cartao: "Testes lentos" },
};
