import { line, node, text } from "./build.ts";
import type { Model } from "./types.ts";

// Modelo por código (#382): o mesmo `sequencia` que se escreve no painel, então participantes, linhas de vida
// e mensagens saem do layout de sequência e acompanham o código.
const model: Model = {
  id: "sequence",
  order: 30,
  name: "Sequência",
  hint: "Chamadas entre participantes",
  stage: "desenhar",
  keywords: ["sequência", "chamadas", "api", "mensagens", "participantes"],
  // A miniatura de "Novo desenho" é um desenho fixo: o código só é lido quando o modelo é escolhido.
  preview: () => [
    ...node("external", "Pessoa", 0, 0, 140, 48),
    ...node("service", "API", 260, 0, 140, 48),
    ...node("data", "Banco", 520, 0, 140, 48),
    line(70, 48, 70, 340, false, true),
    line(330, 48, 330, 340, false, true),
    line(590, 48, 590, 340, false, true),
    line(70, 110, 330, 110),
    text("pedido", 200, 92),
    line(330, 170, 590, 170),
    text("consulta", 460, 152),
    line(590, 230, 330, 230, true, true),
    text("dados", 460, 212),
    line(330, 290, 70, 290, true, true),
    text("resposta", 200, 272),
  ],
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

export default model;
