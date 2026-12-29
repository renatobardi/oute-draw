import type { Model } from "./types.ts";

// Modelo de grade (#444).
const model: Model = {
  id: "matriz-impacto-esforco",
  name: "Impacto × esforço",
  hint: "Matriz para priorizar",
  stage: "planejar",
  keywords: ["matriz", "impacto", "esforço", "priorização", "prioridade", "2x2", "grade"],
  code: `grade
titulo: Priorização
colunas: "Pouco esforço", "Muito esforço"
linhas: "Alto impacto", "Baixo impacto"
eixos: "Esforço", "Impacto"
p1 "Atalhos de teclado" [coluna: "Pouco esforço", linha: "Alto impacto", papel: destaque]
p2 "Modo escuro" [coluna: "Pouco esforço", linha: "Alto impacto"]
p3 "Edição ao vivo" [coluna: "Muito esforço", linha: "Alto impacto"]
p4 "Novo ícone" [coluna: "Pouco esforço", linha: "Baixo impacto"]
p5 "App de desktop" [coluna: "Muito esforço", linha: "Baixo impacto"]
`,
};

export default model;
