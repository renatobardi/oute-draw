// Peça isométrica posta à mão pela biblioteca (#451): uma imagem só, sem quadrado, nome nem legenda.
// Entra como uma figura, não como as dezenas de formas de um protótipo; o papel (`custom.role`) e o
// estilo escolhem os tons, e o `restyle` as repinta.

import { toSceneElement } from "../engine/draw.ts";
import type { ModelFile } from "./compile.ts";
import { pieceFile } from "./icons.ts";
import { PIECE_FRAME, pieceById } from "./pieces/index.ts";

/** Tamanho com que a peça entra no desenho: 1 px do quadro de 64 é 1 px da cena. */
export const PIECE_SIZE = PIECE_FRAME;

/** Centrada em `(cx, cy)`. `null`: não há peça com esse id. */
export const pieceNode = (opts: { icon: string; cx: number; cy: number; id: () => string }) => {
  const piece = opts.icon.startsWith("piece:") ? pieceById(opts.icon.slice(6)) : undefined;
  if (!piece) return null;
  const file: ModelFile | null = pieceFile(opts.icon, piece.role, "pastel");
  if (!file) return null;
  const element = toSceneElement({
    id: opts.id(),
    kind: "image",
    x: opts.cx - PIECE_SIZE / 2,
    y: opts.cy - PIECE_SIZE / 2,
    width: PIECE_SIZE,
    height: PIECE_SIZE,
    angle: 0,
    groups: [],
    style: { stroke: "transparent", fill: "transparent", fillStyle: "solid", strokeWidth: 1, strokeStyle: "solid", roughness: 0, opacity: 100 },
    // O servidor só guarda `role`, `dsl`, `icon` e `drawio` do `customData` (internal/scene/safe.go): a peça vai em `icon`.
    custom: { icon: opts.icon, role: piece.role },
    image: { file: file.id, status: "saved", scale: [1, 1] },
  });
  return { elements: [element], file };
};
