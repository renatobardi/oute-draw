import { box, line, node, text } from "./build.ts";
import type { Model } from "./types.ts";

const model: Model = {
  id: "architecture",
  order: 10,
  name: "Arquitetura",
  hint: "Serviços, grupos e dados",
  stage: "desenhar",
  keywords: ["arquitetura", "serviço", "servidor", "banco", "camadas", "componentes"],
  elements: () => [
    ...node("external", "Navegador", 0, 80),
    box("service", 240, 20, 440, 190),
    text("Servidor", 300, 45),
    ...node("security", "Login", 270, 80),
    ...node("service", "Aplicação", 490, 80),
    ...node("data", "Banco de dados", 490, 280),
    line(160, 112, 270, 112),
    line(430, 112, 490, 112),
    line(570, 144, 570, 280),
  ],
};

export default model;
