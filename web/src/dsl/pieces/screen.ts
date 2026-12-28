import { prism, rightLine, rightPanel, type Piece } from "./geometry.ts";

/** Tela: painel fino sobre um pé, com o vidro na face da direita. */
export const screen: Piece = {
  id: "screen",
  label: "Tela",
  pt: "peca-tela",
  en: "piece-screen",
  role: "externo",
  parts: [
    ...prism(32, 52, 7, 7, 3),
    ...prism(32, 52, 2, 2, 8, 3),
    ...prism(32, 50, 15, 2, 26, 11),
    rightPanel(32, 50, 15, 2, 0.1, 0.9, 3, 23, "top", 11),
    rightLine(32, 50, 15, 2, 17, 0.2, 0.6, 11),
    rightLine(32, 50, 15, 2, 12, 0.2, 0.75, 11),
  ],
};
