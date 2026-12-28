import { prism, type Piece } from "./geometry.ts";

/** Nuvem: uma nuvem de pé sobre uma base baixa. */
export const cloud: Piece = {
  id: "cloud",
  label: "Nuvem",
  pt: "peca-nuvem",
  en: "piece-cloud",
  role: "externo",
  parts: [
    ...prism(32, 46, 13, 13, 4),
    { tone: "top", d: "M16 36A7 7 0 0 1 18 22.5A10 10 0 0 1 36 18A11 11 0 0 1 47 36Z" },
    { tone: "line", d: "M23 27A5 5 0 0 1 28 23" },
  ],
};
