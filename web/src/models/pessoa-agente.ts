import type { Model } from "./types.ts";

// Modelo de tabela (#443): a divisão do trabalho entre a pessoa e o agente, tarefa a tarefa.
const model: Model = {
  id: "pessoa-agente",
  name: "Quem faz o quê",
  hint: "O que é da pessoa e do agente",
  stage: "ia-dados",
  keywords: ["pessoa", "agente", "ia", "responsáveis", "divisão", "matriz", "tabela"],
  code: `tabela
titulo: Pessoa e agente
colunas: "Tarefa", "Pessoa", "Agente"
linha: "Escrever o pedido", faz, revisa
linha: "Escrever o código", revisa, faz
linha: "Rodar os testes", "", faz
linha: "Aprovar a mudança", faz, ""
linha: "Publicar a versão", aprova, "prepara"
`,
};

export default model;
