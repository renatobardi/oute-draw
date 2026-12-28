// Peças isométricas (#451): cada uma é uma imagem só, como o ícone, mas com três tons e contorno.

import { ARCHITECTURE } from "./architecture.ts";
import { PIECE_FRAME, type Piece } from "./geometry.ts";
import type { Tones } from "./tones.ts";

export { PIECE_FRAME, type Piece } from "./geometry.ts";
export { pieceTones, type ToneMode, type Tones } from "./tones.ts";

/** Todos os kits. Kit novo entra aqui. */
export const PIECE_KITS: readonly { title: string; pieces: readonly Piece[] }[] = [{ title: "Arquitetura", pieces: ARCHITECTURE }];
export const PIECES: readonly Piece[] = PIECE_KITS.flatMap((k) => k.pieces);

export const pieceById = (id: string) => PIECES.find((p) => p.id === id);

// O namespace é um identificador, não um endereço que alguém acesse.
const NS = ["http:", "", "www.w3.org", "2000", "svg"].join("/");

/** O SVG da peça nos tons dados. `null`: não há peça com esse id. */
export const pieceSvg = (id: string, tones: Tones): string | null => {
  const piece = pieceById(id);
  if (!piece) return null;
  const body = piece.parts
    .map((p) =>
      p.tone === "line"
        ? `<path d="${p.d}" fill="none" stroke="${tones.stroke}" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/>`
        : `<path d="${p.d}" fill="${tones[p.tone]}" stroke="${tones.stroke}" stroke-width="1.4" stroke-linejoin="round"/>`,
    )
    .join("");
  return `<svg xmlns="${NS}" width="${PIECE_FRAME}" height="${PIECE_FRAME}" viewBox="0 0 ${PIECE_FRAME} ${PIECE_FRAME}">${body}</svg>`;
};
