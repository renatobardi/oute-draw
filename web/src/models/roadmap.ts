import { group, line, node, text } from "./build.ts";
import type { Model } from "./types.ts";

const model: Model = {
  id: "roadmap",
  order: 50,
  name: "Roadmap",
  hint: "Fases, marcos e gates",
  stage: "planejar",
  keywords: ["roadmap", "fases", "marcos", "gates", "cronograma"],
  elements: () => [
    ...node("servico", "Descoberta", 0, 0, 180, 40),
    ...node("destaque", "Construção", 150, 70, 240, 40),
    ...node("dados", "Entrega", 360, 140, 220, 40),
    // A linha do tempo e os nomes das fases andam juntos.
    ...group([line(0, 220, 580, 220), text("Fase 1", 90, 240), text("Fase 2", 270, 240), text("Fase 3", 470, 240)]),
  ],
};

export default model;
