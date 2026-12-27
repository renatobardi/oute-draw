import { box, line, node, text } from "./build.ts";
import type { Model } from "./types.ts";

const model: Model = {
  id: "flow",
  order: 20,
  name: "Fluxo",
  hint: "Etapas e decisões",
  stage: "desenhar",
  keywords: ["fluxo", "decisão", "processo", "etapas", "fluxograma"],
  elements: () => [
    ...node("external", "Pedido", 0, 0),
    { ...box("messaging", 250, -20, 180, 104), type: "diamond", roundness: { type: 2 } },
    text("Aprovado?", 340, 32),
    ...node("data", "Seguir", 520, 0),
    ...node("security", "Revisar", 260, 190),
    line(160, 32, 250, 32),
    line(430, 32, 520, 32),
    line(340, 84, 340, 190),
  ],
};

export default model;
