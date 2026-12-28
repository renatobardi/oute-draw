import { dot, onRight, prism, rightLine, type Piece } from "./geometry.ts";

const [cx, cy, a, b, h] = [32, 50, 10, 7, 38];

/** Rack: gabinete estreito com quatro gavetas, cada uma com a sua luz. */
export const rack: Piece = {
  id: "rack",
  label: "Rack",
  pt: "peca-rack",
  en: "piece-rack",
  role: "servico",
  parts: [
    ...prism(cx, cy, a, b, h),
    ...[7, 14, 21, 28, 35].map((z) => rightLine(cx, cy, a, b, z, 0.1, 0.9)),
    ...[3.5, 10.5, 17.5, 24.5].map((z) => dot(onRight(cx, cy, a, b, 0.2, z), 0.9)),
  ],
};
