import type { Model } from "./types.ts";

// Modelo de grade (#444).
const model: Model = {
  id: "cronograma-marcos",
  name: "Cronograma com marcos",
  hint: "Tarefas e marcos por mês",
  stage: "planejar",
  keywords: ["cronograma", "marcos", "gantt", "prazo", "meses", "planejamento", "grade"],
  code: `grade
titulo: Cronograma do trimestre
colunas: "Jan", "Fev", "Mar", "Abr"
linhas: "Produto", "Engenharia", "Marcos"
t1 "Pesquisa" [coluna: "Jan", linha: "Produto"]
t2 "Protótipo" [coluna: "Fev", linha: "Produto", largura: 2]
t3 "Backend" [coluna: "Jan", linha: "Engenharia", largura: 3]
t4 "Testes" [coluna: "Abr", linha: "Engenharia", icone: teste]
m1 "Beta" [coluna: "Mar", linha: "Marcos", icone: bandeira]
m2 "Lançamento" [coluna: "Abr", linha: "Marcos", icone: lancamento]
`,
};

export default model;
