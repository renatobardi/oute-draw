import type { Model } from "./types.ts";

// Modelo de tabela (#443): R faz, A responde, C é consultado, I é informado. Um A por linha.
const model: Model = {
  id: "raci",
  name: "RACI",
  hint: "Quem faz, responde e opina",
  stage: "planejar",
  keywords: ["raci", "matriz", "responsáveis", "papéis", "responsabilidade", "tabela"],
  code: `tabela
titulo: RACI do lançamento
nota: "R faz · A responde pelo resultado · C é consultado · I é informado"
colunas: "Atividade", "Produto", "Eng.", "Design"
linha: "Especificar", A, R, C
linha: "Desenhar", A, C, R
linha: "Construir", I, "A, R", C
linha: "Testar", C, "A, R", I
linha: "Anunciar", "A, R", I, C
`,
};

export default model;
