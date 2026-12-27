import { node, text, line } from "./build.ts";
import type { Model } from "./types.ts";

export const sequence: Model = {
  id: "sequence",
  name: "Sequência",
  hint: "Chamadas entre participantes",
  stage: "desenhar",
  keywords: ["sequência", "chamadas", "api", "mensagens", "participantes"],
  elements: () => [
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
};
