import type { Model } from "./types.ts";

// Modelo de grade (#444). Sem `linhas:`, os cartões empilham em cada coluna. O id, o nome e a frase são os de antes.
// Desenho salvo com o modelo antigo são elementos e não muda.
const model: Model = {
  id: "retro",
  order: 60,
  name: "Retro",
  hint: "Bom, a melhorar, ações",
  stage: "operar-encerrar",
  keywords: ["retrospectiva", "retro", "bom", "melhorar", "ações", "time", "grade"],
  code: `grade
titulo: Retro da sprint
colunas: "Foi bem", "Pode melhorar", "Ações"
b1 "Deploy sem susto" [coluna: "Foi bem", papel: dados]
b2 "Revisão rápida" [coluna: "Foi bem", papel: dados]
m1 "Testes lentos" [coluna: "Pode melhorar", papel: mensageria]
m2 "Issues sem critério" [coluna: "Pode melhorar", papel: mensageria]
a1 "Paralelizar os testes" [coluna: "Ações", icone: checklist, papel: destaque]
a2 "Modelo de issue" [coluna: "Ações", icone: documento, papel: destaque]
`,
};

export default model;
