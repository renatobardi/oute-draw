import type { Model } from "./types.ts";

// Modelo por código (#382): o mesmo `sequencia` que se escreve no painel, então participantes, linhas de vida
// e mensagens saem do layout de sequência e acompanham o código.
export const sequence: Model = {
  id: "sequence",
  name: "Sequência",
  hint: "Chamadas entre participantes",
  stage: "desenhar",
  keywords: ["sequência", "chamadas", "api", "mensagens", "participantes"],
  code: `sequencia
pessoa "Pessoa" [icone: usuario]
api "API" [icone: servidor]
banco "Banco" [icone: banco]
pessoa > api : pedido
api > banco : consulta
banco --> api : dados
api --> pessoa : resposta
`,
};
