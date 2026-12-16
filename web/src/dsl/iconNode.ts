// Nó-ícone posto à mão pela biblioteca: quadrado, ícone, nome e legenda num grupo. Não leva os
// metadados da linguagem, então não entra no código do diagrama.

import { toSceneElement } from "../engine/draw.ts";
import { CAPTION, INK, ROLE_COLORS } from "./colors.ts";
import type { ModelFile } from "./compile.ts";
import { iconFile } from "./icons.ts";
import { CAPTION_TEXT, LABEL_GAP, LINE, NODE_TEXT, TILE, textWidth } from "./layout.ts";

const ICON = 24;
const INTER = 6;

const base = { fill: "transparent", fillStyle: "solid", strokeWidth: 1, strokeStyle: "solid", roughness: 0, opacity: 100 };

/** Centrado em `(cx, cy)`. `null`: o ícone não está disponível. */
export const iconNode = (opts: { icon: string; name: string; caption?: string; cx: number; cy: number; id: () => string }) => {
  const role = "externo";
  const { stroke, soft } = ROLE_COLORS[role];
  const file: ModelFile | null = iconFile(opts.icon, stroke);
  if (!file) return null;
  const caption = opts.caption?.trim();
  const group = opts.id();
  const top = opts.cy - (TILE + LABEL_GAP + NODE_TEXT * LINE + (caption ? CAPTION_TEXT * LINE : 0)) / 2;

  const element = (kind: string, x: number, y: number, width: number, height: number, extra: Record<string, unknown>) =>
    toSceneElement({ id: opts.id(), kind, x, y, width, height, angle: 0, groups: [group], ...extra });
  const text = (value: string, y: number, size: number, color: string) => {
    const width = textWidth(value, size);
    const height = Math.round(size * LINE * 10) / 10;
    return element("text", opts.cx - width / 2, y, width, height, {
      style: { ...base, stroke: color },
      text: { value, original: value, size, font: INTER, align: "center", valign: "middle", lineHeight: LINE, autoResize: true },
    });
  };

  const elements = [
    element("rectangle", opts.cx - TILE / 2, top, TILE, TILE, {
      role,
      style: { ...base, stroke: `${stroke}40`, fill: soft, roundness: { type: 3, value: 11 } },
    }),
    element("image", opts.cx - ICON / 2, top + (TILE - ICON) / 2, ICON, ICON, {
      style: { ...base, stroke: "transparent" },
      custom: { icon: opts.icon, role },
      image: { file: file.id, status: "saved", scale: [1, 1] },
    }),
    text(opts.name, top + TILE + LABEL_GAP, NODE_TEXT, INK),
    ...(caption ? [text(caption, top + TILE + LABEL_GAP + NODE_TEXT * LINE, CAPTION_TEXT, CAPTION)] : []),
  ];
  return { elements, file };
};
