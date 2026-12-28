import { dot, onRight, prism, rightLine, type Piece } from "./geometry.ts";

const [cx, cy, a, b, h] = [32, 48, 11, 11, 34];

/** Servidor: um bloco alto com duas frestas e uma luz. */
export const server: Piece = {
  id: "server",
  label: "Servidor",
  pt: "peca-servidor",
  en: "piece-server",
  role: "servico",
  parts: [...prism(cx, cy, a, b, h), rightLine(cx, cy, a, b, 11), rightLine(cx, cy, a, b, 22), dot(onRight(cx, cy, a, b, 0.22, 28))],
};
