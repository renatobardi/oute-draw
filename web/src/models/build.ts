// Peças para montar, à mão, os elementos de um modelo (`models/<id>.ts`). Os elementos são parciais;
// o motor os completa em `restoreScene` antes de gravar.

import { CONNECTOR, INK, ROLE_COLORS } from "../dsl/colors.ts";

export type Role = "external" | "service" | "security" | "data" | "messaging" | "highlight" | "person" | "ai";

// Traço e preenchimento de cada papel: os mesmos do editor e dos diagramas, de `dsl/colors.ts`.
const pair = (c: { stroke: string; soft: string }): [string, string] => [c.stroke, c.soft];
const COLORS: Record<Role, [string, string]> = {
  external: pair(ROLE_COLORS.externo),
  service: pair(ROLE_COLORS.servico),
  security: pair(ROLE_COLORS.seguranca),
  data: pair(ROLE_COLORS.dados),
  messaging: pair(ROLE_COLORS.mensageria),
  highlight: pair(ROLE_COLORS.destaque),
  person: pair(ROLE_COLORS.pessoa),
  ai: pair(ROLE_COLORS.ia),
};
const FONT_SIZE = 16;
const base = { strokeWidth: 1, roughness: 0, fillStyle: "solid", opacity: 100 };

const textWidth = (text: string) => {
  const ctx = document.createElement("canvas").getContext("2d");
  if (!ctx) return text.length * FONT_SIZE * 0.6;
  ctx.font = `${FONT_SIZE}px Helvetica, sans-serif`;
  return ctx.measureText(text).width;
};

export const text = (value: string, cx: number, cy: number) => {
  const width = Math.ceil(textWidth(value));
  const height = FONT_SIZE * 1.25;
  return { type: "text", x: cx - width / 2, y: cy - height / 2, width, height, text: value, originalText: value, fontSize: FONT_SIZE, fontFamily: 2, textAlign: "center", verticalAlign: "middle", lineHeight: 1.25, strokeColor: INK, ...base };
};

export const box = (role: Role, x: number, y: number, width: number, height: number) => ({
  type: "rectangle",
  x,
  y,
  width,
  height,
  strokeColor: COLORS[role][0],
  backgroundColor: COLORS[role][1],
  roundness: { type: 3 },
  ...base,
});

export const node = (role: Role, label: string, x: number, y: number, width = 160, height = 64) => [
  box(role, x, y, width, height),
  text(label, x + width / 2, y + height / 2),
];

export const line = (x1: number, y1: number, x2: number, y2: number, arrow = true, dashed = false) => ({
  type: arrow ? "arrow" : "line",
  x: x1,
  y: y1,
  width: Math.abs(x2 - x1),
  height: Math.abs(y2 - y1),
  points: [
    [0, 0],
    [x2 - x1, y2 - y1],
  ],
  endArrowhead: arrow ? "triangle" : null,
  strokeColor: CONNECTOR,
  ...base,
  strokeStyle: dashed ? "dashed" : "solid",
});
