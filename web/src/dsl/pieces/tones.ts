// Os três tons e o contorno da peça, tirados da cor do papel e do modo de cor do estilo (#451).

import { PAPER, ROLE_COLORS } from "../colors.ts";
import type { Role } from "../model.ts";

export interface Tones {
  top: string;
  left: string;
  right: string;
  stroke: string;
}
export type ToneMode = "pastel" | "strong" | "outline";

const channel = (hex: string, i: number) => parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16);
/** `t` de `a` para `b`; os dois em `#rrggbb`. */
export const mix = (a: string, b: string, t: number) =>
  `#${[0, 1, 2].map((i) => Math.round(channel(a, i) + (channel(b, i) - channel(a, i)) * t).toString(16).padStart(2, "0")).join("")}`;

/** Pastel pinta com o suave do papel, forte com o traço dele, contorno só deixa o papel em claro com o traço. */
export const pieceTones = (role: Role, mode: ToneMode): Tones => {
  const { stroke, soft } = ROLE_COLORS[role];
  if (mode === "strong") return { top: mix(stroke, "#ffffff", 0.35), left: stroke, right: mix(stroke, "#000000", 0.3), stroke: mix(stroke, "#000000", 0.55) };
  if (mode === "outline") return { top: PAPER, left: mix(PAPER, stroke, 0.1), right: mix(PAPER, stroke, 0.2), stroke };
  return { top: mix(soft, "#ffffff", 0.5), left: soft, right: mix(soft, stroke, 0.3), stroke };
};
