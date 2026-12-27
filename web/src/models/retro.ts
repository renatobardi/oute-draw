import { box, text } from "./build.ts";
import type { Model } from "./types.ts";

const model: Model = {
  id: "retro",
  order: 60,
  name: "Retro",
  hint: "Bom, a melhorar, ações",
  stage: "operar-encerrar",
  keywords: ["retrospectiva", "retro", "bom", "melhorar", "ações", "time"],
  elements: () => [
    box("data", 0, 0, 200, 320),
    text("Bom", 100, 28),
    box("messaging", 224, 0, 200, 320),
    text("A melhorar", 324, 28),
    box("highlight", 448, 0, 200, 320),
    text("Ações", 548, 28),
  ],
};

export default model;
