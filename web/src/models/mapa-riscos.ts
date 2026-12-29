import type { Model } from "./types.ts";

// Modelo de grade (#444).
const model: Model = {
  id: "mapa-riscos",
  name: "Mapa de riscos",
  hint: "Probabilidade e impacto",
  stage: "decidir-proteger",
  keywords: ["riscos", "mapa de riscos", "probabilidade", "impacto", "matriz", "grade"],
  code: `grade
titulo: Riscos do lançamento
colunas: "Baixo", "Médio", "Alto"
linhas: "Provável", "Possível", "Raro"
eixos: "Impacto", "Probabilidade"
r1 "Banco sem backup" [coluna: "Alto", linha: "Possível", papel: destaque, icone: banco]
r2 "Cota da IA" [coluna: "Médio", linha: "Provável", icone: ia]
r3 "Certificado vence" [coluna: "Alto", linha: "Raro", icone: cadeado]
r4 "Fonte não carrega" [coluna: "Baixo", linha: "Possível"]
`,
};

export default model;
