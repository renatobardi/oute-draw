// Células do draw.io ⇄ elementos do canvas: o que os dois sentidos compartilham. Cada elemento
// importado guarda em `customData.drawio` a célula de onde veio e um retrato de como entrou; a
// exportação devolve o original no que a pessoa não mexeu (`drawio-write.ts`).

import type { Cell, Point } from "./drawio-read.ts";

export type Obj = Record<string, unknown>;

export interface SceneElement {
  id: string;
  type: string;
  x: number;
  y: number;
  width: number;
  height: number;
  angle: number;
  strokeColor: string;
  backgroundColor: string;
  strokeWidth: number;
  strokeStyle: string;
  opacity: number;
  groupIds: string[];
  isDeleted?: boolean;
  containerId?: string | null;
  text?: string;
  originalText?: string;
  fontSize?: number;
  textAlign?: string;
  points?: number[][];
  startBinding?: { elementId: string } | null;
  endBinding?: { elementId: string } | null;
  startArrowhead?: string | null;
  endArrowhead?: string | null;
  fileId?: string | null;
  customData?: Record<string, unknown>;
  [key: string]: unknown;
}

export interface SceneFile {
  id: string;
  mimeType: string;
  dataURL: string;
  created: number;
}

/** Célula que não vira elemento (camada ou grupo), guardada para a volta. */
export interface Ancestor {
  id: string;
  parent: string;
  value: string;
  style: string;
  kind: "layer" | "group";
  x: number;
  y: number;
  width: number;
  height: number;
  attrs: Record<string, string>;
  collapsed: boolean;
}

export interface Meta {
  /** `main` é a célula; `label` é o nome dela em texto solto; `deco` é desenho de apoio. */
  part: "main" | "label" | "deco";
  id: string;
  cell?: Cell;
  /** Posição absoluta da célula no arquivo (vértices). */
  at?: Point;
  ancestors?: Ancestor[];
  /** Rótulos de seta que o arquivo guarda como células próprias. */
  labels?: Cell[];
  /** O nome como entrou, em texto puro. */
  text?: string;
  snap?: Snapshot;
}

export interface Snapshot {
  x: number;
  y: number;
  width: number;
  height: number;
  angle: number;
  stroke: string;
  fill: string;
  strokeWidth: number;
  strokeStyle: string;
  opacity: number;
  points?: Point[];
  from?: string;
  to?: string;
  startHead?: string | null;
  endHead?: string | null;
}

export const metaOf = (el: SceneElement): Meta | undefined => {
  const m = el.customData?.drawio as Meta | undefined;
  return m && typeof m === "object" && typeof m.id === "string" ? m : undefined;
};

export const absolutePoints = (el: SceneElement): Point[] => (el.points ?? []).map((p) => [el.x + p[0], el.y + p[1]]);

export const snapshot = (el: SceneElement): Snapshot => ({
  x: el.x,
  y: el.y,
  width: el.width,
  height: el.height,
  angle: el.angle,
  stroke: el.strokeColor,
  fill: el.backgroundColor,
  strokeWidth: el.strokeWidth,
  strokeStyle: el.strokeStyle,
  opacity: el.opacity,
  ...(el.points ? { points: absolutePoints(el), from: el.startBinding?.elementId, to: el.endBinding?.elementId, startHead: el.startArrowhead ?? null, endHead: el.endArrowhead ?? null } : {}),
});

/** Refaz os retratos depois que o motor mediu os textos. */
export const resnapshot = (elements: readonly SceneElement[]): SceneElement[] =>
  elements.map((el) => {
    const meta = metaOf(el);
    return meta ? { ...el, customData: { ...el.customData, drawio: { ...meta, snap: snapshot(el) } } } : el;
  });

export const same = (a: number, b: number) => Math.abs(a - b) < 0.01;

// ---------------------------------------------------------------- estilo

/** `a=1;ellipse;b=2` em pares, na ordem do arquivo; chave sem valor fica com `null`. */
export const parseStyle = (style: string): Map<string, string | null> => {
  const out = new Map<string, string | null>();
  for (const part of style.split(";")) {
    const text = part.trim();
    if (!text) continue;
    const eq = text.indexOf("=");
    if (eq < 0) out.set(text, null);
    else out.set(text.slice(0, eq).trim(), text.slice(eq + 1).trim());
  }
  return out;
};

export const printStyle = (style: Map<string, string | null>) => [...style].map(([k, v]) => (v === null ? k : `${k}=${v}`) + ";").join("");

// ---------------------------------------------------------------- rótulos

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

/**
 * As linhas de um texto que a exportação daqui prendeu no alto: `<div style="line-height:n">`, com texto e `<br>` dentro e
 * mais nada. `null` em qualquer outro valor.
 */
const pinnedLines = (value: string) => {
  const open = /^<div style="line-height:[0-9.]+">/.exec(value);
  if (!open || !value.endsWith("</div>")) return null;
  const inner = value.slice(open[0].length, -"</div>".length);
  return inner.replace(/<br>/g, "").includes("<") ? null : inner;
};

/** Texto puro de um rótulo; `html` é o `html=1` do estilo. */
export const plainLabel = (value: string, html: boolean): string => {
  const pinned = html ? pinnedLines(value) : null;
  let text = pinned ?? value;
  if (html) {
    text = text
      .replace(/<!--[\s\S]*?-->/g, "")
      .replace(/<(br|\/p|\/div|\/li|\/tr|\/h[1-6])\b[^<>]*>/gi, "\n")
      .replace(/<\/?[A-Za-z][^<>]*>/g, "")
      .replace(/&(#x[0-9a-fA-F]{1,6}|#\d{1,7}|[a-z]{2,6});/g, (whole, body: string) => {
        if (body[0] !== "#") return ENTITIES[body] ?? whole;
        const code = body[1] === "x" ? Number.parseInt(body.slice(2), 16) : Number(body.slice(1));
        return code <= 0x10ffff ? String.fromCodePoint(code) : "";
      });
  }
  const lines = text
    .replace(/ /g, " ")
    .split("\n")
    .map((l) => l.replace(/[ \t\r]+/g, " ").trim());
  // No texto preso no alto daqui a linha em branco é do texto, e volta com ele: é ela que dá a altura da caixa.
  const kept = pinned !== null && lines.some(Boolean) ? lines : lines.filter(Boolean);
  return kept.join("\n");
};

export const htmlLabel = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/\n/g, "<br>");
