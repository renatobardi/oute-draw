import { box, text, line } from "./build.ts";
import type { Model } from "./types.ts";

const model: Model = {
  id: "data-model",
  order: 40,
  name: "Modelo de dados",
  hint: "Entidades e relações",
  stage: "desenhar",
  keywords: ["dados", "entidades", "tabelas", "relações", "banco", "er"],
  elements: () => [
    box("data", 0, 0, 200, 140),
    text("Usuário", 100, 24),
    line(0, 48, 200, 48, false),
    text("id · nome · e-mail", 100, 90),
    box("data", 340, 0, 200, 140),
    text("Desenho", 440, 24),
    line(340, 48, 540, 48, false),
    text("id · título · dono", 440, 90),
    line(200, 90, 340, 90),
    text("1 : N", 270, 72),
  ],
};

export default model;
