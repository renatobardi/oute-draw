import { prism, type Piece } from "./geometry.ts";

const cy = 48;

/** Portão: dois pilares e uma viga por cima. */
export const gate: Piece = {
  id: "gate",
  label: "Portão",
  pt: "peca-portao",
  en: "piece-gate",
  role: "seguranca",
  // Um pilar ao longo do eixo esquerdo: `t` desloca (−2t, t). O de trás vai primeiro.
  parts: [...prism(32 + 16, cy - 8, 4, 4, 30), ...prism(32 - 16, cy + 8, 4, 4, 30), ...prism(32, cy, 4, 12, 7, 30)],
};
