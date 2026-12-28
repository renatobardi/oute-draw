import type { Model } from "./types.ts";

// Modelo por código (#420): a miniatura de "Novo desenho" sai do próprio código.
const model: Model = {
  id: "agente-rag",
  name: "Agente com RAG",
  hint: "Guardrails, recuperação e modelo",
  stage: "ia-dados",
  keywords: ["agente", "rag", "llm", "vetor", "guardrails", "mcp", "recuperação", "ia"],
  code: `titulo: Agente com RAG
estilo direcao: direita
user "Pessoa" [icone: usuario, papel: externo]
grupo "Aplicação de IA" papel: servico {
  guard "Guardrails" [icone: escudo, papel: seguranca]
  orq "Orquestrador" [icone: ia, papel: destaque]
  tools "Ferramentas MCP" [icone: funcao]
  ret "Recuperação" [icone: codigo]
}
vec "Índice vetorial" [icone: banco, papel: dados]
llm "Modelo" [icone: nuvem, papel: externo]
eval "Traços e avaliações" [icone: computador, papel: mensageria]
user > guard > orq
orq > ret > vec
orq > tools
orq > llm : prompt
orq --> eval
`,
};

export default model;
