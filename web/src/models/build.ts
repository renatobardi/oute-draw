// Peças para montar, à mão, os elementos de um modelo (`models/<id>.ts`). Os elementos são parciais;
// o motor os completa em `restoreScene` antes de gravar.
//
// Cada forma leva o papel em `customData.role`, que o repintor (`dsl/restyle.ts`) lê: é o que faz a troca de
// cor do estilo alcançar o desenho (#415). O texto fica preso à caixa (ou à seta) e a seta, presa às formas
// que liga. Os ids saem novos a cada chamada: o mesmo modelo pode entrar duas vezes no mesmo desenho.

import { CONNECTOR, INK, ROLE_COLORS } from "../dsl/colors.ts";
import { FONTS } from "../dsl/restyle.ts";
import { textWidth } from "../dsl/layout.ts";
import type { Role } from "../dsl/model.ts";

export type { Role };

const FONT_SIZE = 16;
const LINE_HEIGHT = 1.25;
/** A folga entre a ponta da seta presa e a forma. */
const GAP = 1;
const base = { strokeWidth: 1, roughness: 0, fillStyle: "solid", opacity: 100 };

interface Element {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  boundElements?: { id: string; type: "text" | "arrow" }[];
  groupIds?: string[];
}

const newId = () => crypto.randomUUID();
const bindTo = (el: Element, id: string, type: "text" | "arrow") => (el.boundElements ??= []).push({ id, type });

export const text = (value: string, cx: number, cy: number) => {
  const width = textWidth(value, FONT_SIZE);
  const height = FONT_SIZE * LINE_HEIGHT;
  return { id: newId(), type: "text", x: cx - width / 2, y: cy - height / 2, width, height, text: value, originalText: value, fontSize: FONT_SIZE, fontFamily: FONTS.inter, textAlign: "center", verticalAlign: "middle", lineHeight: LINE_HEIGHT, strokeColor: INK, ...base };
};

export const box = (role: Role, x: number, y: number, width: number, height: number) => ({
  id: newId(),
  type: "rectangle",
  x,
  y,
  width,
  height,
  strokeColor: ROLE_COLORS[role].stroke,
  backgroundColor: ROLE_COLORS[role].soft,
  roundness: { type: 3 },
  customData: { role },
  ...base,
});

/** O texto no meio de `container` (caixa ou seta), preso a ele. */
const inside = (container: Element, value: string) => {
  const label = { ...text(value, container.x + container.width / 2, container.y + container.height / 2), containerId: container.id };
  bindTo(container, label.id, "text");
  return label;
};

/** Uma caixa com o nome preso dentro. A caixa vem primeiro. */
export const node = (role: Role, label: string, x: number, y: number, width = 160, height = 64) => {
  const shape = box(role, x, y, width, height) as ReturnType<typeof box> & Element;
  return [shape, inside(shape, label)] as const;
};

export const line = (x1: number, y1: number, x2: number, y2: number, arrow = true, dashed = false) => ({
  id: newId(),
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

/** Seta da direita de `from` à esquerda de `to`, na altura do meio de `from`, presa às duas; com rótulo, ele fica preso à seta. */
export const connect = (from: Element, to: Element, label?: string) => {
  const y = from.y + from.height / 2;
  const binding = (el: Element) => ({ elementId: el.id, focus: 0, gap: GAP });
  const arrow = { ...line(from.x + from.width + GAP, y, to.x - GAP, y), startBinding: binding(from), endBinding: binding(to) } as ReturnType<typeof line> & Element;
  bindTo(from, arrow.id, "arrow");
  bindTo(to, arrow.id, "arrow");
  return label === undefined ? [arrow] : [arrow, inside(arrow, label)];
};

/** Os elementos passam a se mover juntos. */
export const group = <T extends Element>(elements: T[]) => {
  const id = newId();
  for (const el of elements) el.groupIds = [...(el.groupIds ?? []), id];
  return elements;
};
