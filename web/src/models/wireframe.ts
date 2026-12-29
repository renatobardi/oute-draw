import type { Model } from "./types.ts";

// Modelo de grade (#444). A grade dá os blocos e a largura deles. Altura de bloco, campo, botão e proporção livre ficam fora: desenhe à mão por cima.
const model: Model = {
  id: "wireframe",
  name: "Wireframe",
  hint: "Blocos de uma tela",
  stage: "desenhar",
  keywords: ["wireframe", "tela", "layout", "esboço", "interface", "grade"],
  code: `grade
titulo: Tela de desenhos
colunas: 3
linhas: 3
w1 "Cabeçalho · logo, busca, conta" [coluna: 1, linha: 1, largura: 3]
w2 "Menu · coleções" [coluna: 1, linha: 2]
w3 "Lista de desenhos" [coluna: 2, linha: 2, largura: 2]
w4 "Rodapé · ajuda, termos" [coluna: 1, linha: 3, largura: 3]
`,
};

export default model;
