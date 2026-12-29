import type { Model } from "./types.ts";

// Modelo de grade (#444). O id, o nome e a frase são os de antes, porque o cartão do canvas vazio e a galeria já os mostram.
// Desenho salvo com o modelo antigo são elementos e não muda.
const model: Model = {
  id: "roadmap",
  order: 50,
  name: "Roadmap",
  hint: "Fases, marcos e gates",
  stage: "planejar",
  keywords: ["roadmap", "fases", "marcos", "gates", "cronograma", "grade"],
  code: `grade
titulo: Roadmap
colunas: "Descoberta", "Construção", "Entrega"
linhas: "Produto", "Plataforma", "Gates"
f1 "Entrevistas" [coluna: "Descoberta", linha: "Produto"]
f2 "Editor e galeria" [coluna: "Construção", linha: "Produto", largura: 2]
f3 "Banco e backup" [coluna: "Descoberta", linha: "Plataforma", largura: 2, papel: dados]
f4 "Monitoramento" [coluna: "Entrega", linha: "Plataforma"]
g1 "Gate de escopo" [coluna: "Descoberta", linha: "Gates", icone: aprovacao]
g2 "Gate de lançamento" [coluna: "Entrega", linha: "Gates", icone: aprovacao]
`,
};

export default model;
