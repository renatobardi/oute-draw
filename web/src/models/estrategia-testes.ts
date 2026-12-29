import type { Model } from "./types.ts";

// Modelo de grade (#444).
const model: Model = {
  id: "estrategia-testes",
  name: "Estratégia de testes",
  hint: "O que testar e quando",
  stage: "testar",
  keywords: ["testes", "estratégia", "qualidade", "unidade", "integração", "e2e", "grade"],
  code: `grade
titulo: Estratégia de testes
colunas: "Unidade", "Integração", "Ponta a ponta", "Manual"
linhas: "O quê", "Quando"
s1 "Funções da linguagem" [coluna: "Unidade", linha: "O quê", icone: codigo]
s2 "Rotas com banco real" [coluna: "Integração", linha: "O quê", icone: banco]
s3 "Fluxo de login" [coluna: "Ponta a ponta", linha: "O quê", icone: computador]
s4 "Telas novas" [coluna: "Manual", linha: "O quê", icone: checklist]
s5 "A cada push" [coluna: "Unidade", linha: "Quando", largura: 2, icone: ciclo]
s6 "Antes do deploy" [coluna: "Ponta a ponta", linha: "Quando", largura: 2, icone: prazo]
`,
};

export default model;
