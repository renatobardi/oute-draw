import { prism, type Piece } from "./geometry.ts";

/** Fila: três células em fileira, a de trás primeiro. */
export const queue: Piece = {
  id: "queue",
  label: "Fila",
  pt: "peca-fila",
  en: "piece-queue",
  role: "mensageria",
  parts: [...prism(32 + 20, 34 - 10, 4.5, 4.5, 14), ...prism(32, 34, 4.5, 4.5, 14), ...prism(32 - 20, 34 + 10, 4.5, 4.5, 14)],
};
