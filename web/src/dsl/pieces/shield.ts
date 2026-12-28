import { prism, type Piece } from "./geometry.ts";

/** Escudo: o brasão de pé sobre uma base baixa, com o visto no meio. */
export const shield: Piece = {
  id: "shield",
  label: "Escudo",
  pt: "peca-escudo",
  en: "piece-shield",
  role: "seguranca",
  parts: [
    ...prism(32, 50, 11, 11, 4),
    { tone: "left", d: "M32 6L17 11V27C17 38 24 44 32 48Z" },
    { tone: "right", d: "M32 6L47 11V27C47 38 40 44 32 48Z" },
    { tone: "line", d: "M24.5 26L30 31.5L40 20.5" },
  ],
};
