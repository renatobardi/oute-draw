// Miniatura de um modelo com código, gerada do próprio código (#414): o mesmo layout que desenha o diagrama,
// sem medir texto no navegador, então roda no Node (`catalog.test.ts`) e no navegador (`NewDrawing`).
import { effectiveRole, layoutFor } from "../dsl/compile.ts";
import { ROLE_COLORS } from "../dsl/colors.ts";
import { parseCode } from "../dsl/index.ts";
import type { Box } from "../dsl/layout.ts";
import { loadBrands } from "../dsl/packs.ts";
import type { Model } from "./types.ts";

/** O quadro da miniatura em "Novo desenho" (o `viewBox` de `Preview`, menos uma margem). */
const FRAME = { x: 0, y: -20, width: 660, height: 340 };

interface Shape {
  type: string;
  x: number;
  y: number;
  width: number;
  height: number;
  strokeColor: string;
  backgroundColor?: string;
  points?: number[][];
}

const rect = (b: Box, strokeColor: string, backgroundColor: string): Shape => ({ type: "rectangle", ...b, strokeColor, backgroundColor });
const seg = (x1: number, y1: number, x2: number, y2: number, strokeColor: string): Shape => ({
  type: "line",
  x: x1,
  y: y1,
  width: Math.abs(x2 - x1),
  height: Math.abs(y2 - y1),
  strokeColor,
  points: [
    [0, 0],
    [x2 - x1, y2 - y1],
  ],
});

/** Os elementos da miniatura de `code`, ajustados ao quadro; vazio se o código tem erro. */
export const previewFromCode = async (code: string): Promise<object[]> => {
  // Sem o pacote de marcas, `github`, `docker`, `kubernetes`, `postgresql`… dão "Ícone desconhecido" e a miniatura sai vazia (#420).
  await loadBrands();
  const parsed = parseCode(code);
  if (parsed.errors.length) return [];
  const d = parsed.diagram;
  const layout = await layoutFor(d);
  const ink = ROLE_COLORS.externo.stroke;
  const shapes: Shape[] = [];
  for (const g of d.groups) {
    const b = layout.groups[g.key];
    if (b) shapes.push(rect(b, ROLE_COLORS[effectiveRole(d, g.role, g.parent)].stroke, "transparent"));
  }
  const lines = layout.grid ?? layout.board;
  if (lines) {
    const { box, xs, ys } = lines;
    shapes.push(rect(box, ink, layout.grid ? ROLE_COLORS.externo.soft : "transparent"));
    for (const x of xs.slice(1, -1)) shapes.push(seg(x, box.y, x, box.y + box.height, ink));
    for (const y of ys.slice(1, -1)) shapes.push(seg(box.x, y, box.x + box.width, y, ink));
  }
  for (const life of Object.values(layout.lifelines ?? {})) shapes.push(seg(life.x, life.top, life.x, life.bottom, ink));
  for (const e of layout.edges) {
    for (let i = 1; i < e.points.length; i++) shapes.push(seg(e.points[i - 1][0], e.points[i - 1][1], e.points[i][0], e.points[i][1], ink));
  }
  for (const n of d.nodes) {
    const b = layout.nodes[n.id];
    if (!b) continue;
    const c = ROLE_COLORS[effectiveRole(d, n.role, n.group)];
    shapes.push(rect(b, c.stroke, c.soft));
  }
  if (!shapes.length) return [];
  const xs = shapes.flatMap((s) => [s.x, s.x + s.width]);
  const ys = shapes.flatMap((s) => [s.y, s.y + s.height]);
  const [x0, y0] = [Math.min(...xs), Math.min(...ys)];
  const [w, h] = [Math.max(...xs) - x0, Math.max(...ys) - y0];
  const k = Math.min(1, FRAME.width / Math.max(w, 1), FRAME.height / Math.max(h, 1));
  const [ox, oy] = [FRAME.x + (FRAME.width - w * k) / 2 - x0 * k, FRAME.y + (FRAME.height - h * k) / 2 - y0 * k];
  return shapes.map((s) => ({ ...s, x: s.x * k + ox, y: s.y * k + oy, width: s.width * k, height: s.height * k, points: s.points?.map(([px, py]) => [px * k, py * k]) }));
};

/** A miniatura do modelo: a desenhada à mão, os elementos, ou a gerada do código. */
export const previewOf = async (m: Model): Promise<object[]> => (m.elements ?? m.preview)?.() ?? (m.code === undefined ? [] : previewFromCode(m.code));
