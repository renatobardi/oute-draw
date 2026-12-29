import type { Model } from "./types.ts";

// Modelo de grade (#444). Um bloco cresce só na largura (`largura`): a grade não tem bloco de duas linhas.
const model: Model = {
  id: "painel-blocos",
  name: "Painel em blocos",
  hint: "Blocos de vários tamanhos (bento)",
  stage: "desenhar",
  keywords: ["painel", "blocos", "bento", "dashboard", "indicadores", "grade"],
  code: `grade
titulo: Painel do produto
colunas: 4
linhas: 2
b1 "Usuários ativos" [coluna: 1, linha: 1, largura: 2, icone: usuarios]
b2 "Erros" [coluna: 3, linha: 1, icone: alerta]
b3 "Custo" [coluna: 4, linha: 1, icone: custo]
b4 "Tendência" [coluna: 1, linha: 2, icone: tendencia]
b5 "Lançamentos" [coluna: 2, linha: 2, largura: 3, icone: lancamento]
`,
};

export default model;
