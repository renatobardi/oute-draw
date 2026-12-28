import type { Piece } from "./geometry.ts";

const [cx, r, y0, y1] = [32, 15, 14, 50];
const ry = r / 2;

/** Silo: cilindro alto, dividido ao meio em duas faces, com a tampa por cima. */
export const silo: Piece = {
  id: "silo",
  label: "Silo",
  pt: "peca-silo",
  en: "piece-silo",
  role: "dados",
  parts: [
    { tone: "left", d: `M${cx - r} ${y0}L${cx - r} ${y1}A${r} ${ry} 0 0 0 ${cx} ${y1 + ry}L${cx} ${y0 + ry}A${r} ${ry} 0 0 1 ${cx - r} ${y0}Z` },
    { tone: "right", d: `M${cx} ${y0 + ry}L${cx} ${y1 + ry}A${r} ${ry} 0 0 0 ${cx + r} ${y1}L${cx + r} ${y0}A${r} ${ry} 0 0 1 ${cx} ${y0 + ry}Z` },
    ...[24, 34].map((y) => ({ tone: "line" as const, d: `M${cx - r} ${y}A${r} ${ry} 0 0 0 ${cx + r} ${y}` })),
    { tone: "top", d: `M${cx - r} ${y0}A${r} ${ry} 0 0 1 ${cx + r} ${y0}A${r} ${ry} 0 0 1 ${cx - r} ${y0}Z` },
  ],
};
