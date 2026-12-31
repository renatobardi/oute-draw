// Páginas do draw.io → elementos do canvas, nas posições do arquivo.

import { textWidth } from "../dsl/layout.ts";
import { DrawingFileError, LIMITS } from "../engine/draw.ts";
import type { Cell, Page, Point } from "./drawio-read.ts";
import { parseStyle, plainLabel, snapshot, type Ancestor, type Meta, type SceneElement, type SceneFile } from "./drawio-scene.ts";

export interface Imported {
  name: string;
  elements: SceneElement[];
  files: SceneFile[];
  /** O que o arquivo tem e não entrou como está. */
  warnings: string[];
}

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

type Style = Map<string, string | null>;

const INTER = 6;
const MONO = 3;
const LINE = 1.25;
/** As entrelinhas das fontes do canvas ficam nesta faixa. */
const LINES: [number, number] = [1.15, 1.35];

const IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp", "image/svg+xml"]);

const num = (s: Style, key: string, def: number) => {
  const v = s.get(key);
  const n = v === null || v === undefined || v === "" ? Number.NaN : Number(v);
  return Number.isFinite(n) ? n : def;
};

const COLOR = /^(#[0-9a-fA-F]{3,8}|[A-Za-z]{3,20})$/;

const color = (s: Style, key: string, def: string) => {
  let v = s.get(key) ?? "";
  // O draw.io novo grava as duas cores do tema; vale a do tema claro.
  if (v.startsWith("light-dark(")) v = v.slice(11, v.indexOf(",")).trim();
  if (v === "none") return "transparent";
  return COLOR.test(v) && v !== "default" ? v : def;
};

const rand = () => Math.floor(Math.random() * 2 ** 31);
const newId = () => `dio-${rand().toString(36)}${rand().toString(36)}`;

const element = (type: string, box: Box, extra: Partial<SceneElement> = {}): SceneElement => ({
  id: newId(),
  type,
  x: box.x,
  y: box.y,
  width: box.w,
  height: box.h,
  angle: 0,
  strokeColor: "#000000",
  backgroundColor: "transparent",
  fillStyle: "solid",
  strokeWidth: 1,
  strokeStyle: "solid",
  roughness: 0,
  opacity: 100,
  roundness: null,
  seed: rand(),
  version: 1,
  versionNonce: rand(),
  isDeleted: false,
  groupIds: [],
  frameId: null,
  boundElements: null,
  updated: Date.now(),
  link: null,
  locked: false,
  ...extra,
});

const paint = (style: Style, fill: string, stroke: string): Partial<SceneElement> => ({
  strokeColor: color(style, "strokeColor", stroke),
  backgroundColor: color(style, "fillColor", fill),
  strokeWidth: Math.min(Math.max(num(style, "strokeWidth", 1), 0.5), 20),
  strokeStyle: style.get("dashed") !== "1" ? "solid" : (style.get("dashPattern") ?? "").startsWith("1 ") ? "dotted" : "dashed",
  opacity: Math.min(Math.max(num(style, "opacity", 100), 0), 100),
});

// ---------------------------------------------------------------- texto

const wrap = (text: string, size: number, mono: boolean, max: number) => {
  const out: string[] = [];
  for (const line of text.split("\n")) {
    let current = "";
    for (const word of line.split(" ")) {
      const next = current ? `${current} ${word}` : word;
      if (current && textWidth(next, size, mono) > max) {
        out.push(current);
        current = word;
      } else current = next;
    }
    out.push(current);
  }
  return out.join("\n");
};

interface Label {
  text: string;
  size: number;
  font: number;
  color: string;
  align: string;
  valign: string;
  /** Quanto o texto no alto desce ao entrar no canvas. */
  drop: number;
  /** A entrelinha que o valor traz no `<div>`, quando é uma que o canvas usa. */
  lineHeight: number;
}

/** `%nome%` de um `<object placeholders="1">` vale o atributo dele, como o draw.io mostra. */
const filled = (cell: Cell) =>
  cell.attrs.placeholders === "1" ? cell.value.replace(/%([A-Za-z_][\w-]{0,60})%/g, (whole, name: string) => (Object.hasOwn(cell.attrs, name) ? cell.attrs[name] : whole)) : cell.value;

/** A entrelinha do `<div>` em volta do valor, que a exportação daqui escreve no texto preso no alto. */
const wrappedLineHeight = (value: string) => {
  const n = Number(/^<div style="line-height:([0-9.]+)">/.exec(value)?.[1]);
  return n >= 1 && n <= 2 ? n : LINE;
};

const labelOf = (style: Style, value: string): Label => ({
  text: plainLabel(value, style.get("html") === "1"),
  size: Math.min(Math.max(num(style, "fontSize", 12), 4), 200),
  font: /courier|mono|consolas/i.test(style.get("fontFamily") ?? "") ? MONO : INTER,
  color: color(style, "fontColor", "#000000"),
  align: ["left", "right"].includes(style.get("align") ?? "") ? style.get("align")! : "center",
  valign: ["top", "bottom"].includes(style.get("verticalAlign") ?? "") ? style.get("verticalAlign")! : "middle",
  // `spacingTop=-7` anula o recuo do draw.io no alto (é o que a exportação daqui escreve): o texto começa na caixa.
  drop: style.get("spacingTop") === "-7" ? 0 : 4,
  lineHeight: style.get("html") === "1" ? wrappedLineHeight(value) : LINE,
});

/** Um texto dentro (ou ao lado) de `box`; `container` o prende a uma forma ou seta. */
const textElement = (l: Label, box: Box, container: string | null, wraps: boolean): SceneElement => {
  const mono = l.font === MONO;
  const value = wraps && box.w > 0 ? wrap(l.text, l.size, mono, box.w - 8) : l.text;
  const lines = value.split("\n");
  const measured = Math.max(...lines.map((t) => textWidth(t, l.size, mono)));
  // Palavra mais larga que a caixa passa da borda, como no draw.io: o canvas a partiria ao meio.
  const word = Math.max(...l.text.split(/\s+/).map((t) => textWidth(t, l.size, mono)));
  const w = wraps && box.w > 0 ? Math.max(box.w, container ? 0 : word) : measured;
  const h = lines.length * l.size * l.lineHeight;
  const x = l.align === "left" ? box.x : l.align === "right" ? box.x + box.w - w : box.x + (box.w - w) / 2;
  const y = l.valign === "top" ? box.y + l.drop : l.valign === "bottom" ? box.y + box.h - h - 4 : box.y + (box.h - h) / 2;
  return element("text", { x, y, w, h }, {
    strokeColor: l.color,
    text: value,
    originalText: l.text,
    fontSize: l.size,
    fontFamily: l.font,
    textAlign: l.align,
    verticalAlign: l.valign,
    containerId: container,
    lineHeight: l.lineHeight,
    autoResize: !wraps,
  });
};

// ---------------------------------------------------------------- formas

/** Contornos que o canvas não tem, em frações da caixa. */
const POLYGONS: Record<string, Point[]> = {
  triangle: [[0, 0], [1, 0.5], [0, 1], [0, 0]],
  hexagon: [[0.25, 0], [0.75, 0], [1, 0.5], [0.75, 1], [0.25, 1], [0, 0.5], [0.25, 0]],
  parallelogram: [[0.2, 0], [1, 0], [0.8, 1], [0, 1], [0.2, 0]],
  trapezoid: [[0.2, 0], [0.8, 0], [1, 1], [0, 1], [0.2, 0]],
  step: [[0, 0], [0.8, 0], [1, 0.5], [0.8, 1], [0, 1], [0.2, 0.5], [0, 0]],
  note: [[0, 0], [0.8, 0], [1, 0.2], [1, 1], [0, 1], [0, 0]],
  document: [[0, 0], [1, 0], [1, 0.85], [0.75, 0.75], [0.5, 0.85], [0.25, 1], [0, 0.9], [0, 0]],
  cylinder: [[0, 0.12], [0.15, 0.03], [0.5, 0], [0.85, 0.03], [1, 0.12], [1, 0.88], [0.85, 0.97], [0.5, 1], [0.15, 0.97], [0, 0.88], [0, 0.12]],
  cloud: [[0.25, 0.25], [0.4, 0.05], [0.6, 0.1], [0.75, 0.05], [0.9, 0.3], [1, 0.55], [0.85, 0.75], [0.7, 0.95], [0.5, 0.85], [0.3, 0.95], [0.1, 0.75], [0, 0.55], [0.1, 0.3], [0.25, 0.25]],
};

const ALIASES: Record<string, string> = { cylinder3: "cylinder", datastore: "cylinder", card: "note" };

type Kind = "rectangle" | "ellipse" | "diamond" | "text" | "image" | "swimlane" | "actor" | string;

const kindOf = (style: Style): { kind: Kind; unknown?: string } => {
  const shape = style.get("shape") ?? "";
  const name = ALIASES[shape] ?? shape;
  if (shape === "image" || style.has("image")) return { kind: "image" };
  if (style.has("swimlane") || shape === "swimlane") return { kind: "swimlane" };
  if (style.has("rhombus") || shape === "rhombus") return { kind: "diamond" };
  if (style.has("ellipse") || shape === "ellipse" || shape === "doubleEllipse") return { kind: "ellipse" };
  if (name === "actor" || name === "umlActor") return { kind: "actor" };
  if (POLYGONS[name]) return { kind: name };
  for (const key of Object.keys(POLYGONS)) if (style.has(key)) return { kind: key };
  if (style.has("text") || shape === "text") return { kind: "text" };
  if (shape && shape !== "rectangle" && shape !== "umlFrame") return { kind: "rectangle", unknown: shape };
  return { kind: "rectangle" };
};

/** O contorno de `shape=mxgraph.basic.polygon`: pares de frações da caixa, do arquivo. */
const polygonOf = (style: Style): Point[] | undefined => {
  if (style.get("shape") !== "mxgraph.basic.polygon") return undefined;
  let raw: unknown;
  try {
    raw = JSON.parse(style.get("polyCoords") ?? "");
  } catch {
    return undefined;
  }
  const fraction = (v: unknown) => typeof v === "number" && v >= -10 && v <= 10;
  if (!Array.isArray(raw) || raw.length < 3 || raw.length > 500 || !raw.every((p) => Array.isArray(p) && fraction(p[0]) && fraction(p[1]))) return undefined;
  const points = raw.map((p): Point => [p[0], p[1]]);
  return [...points, points[0]];
};

const polyline = (box: Box, fractions: Point[], extra: Partial<SceneElement>) => {
  const abs: Point[] = fractions.map(([fx, fy]) => [box.x + fx * box.w, box.y + fy * box.h]);
  return path("line", abs, { startArrowhead: null, endArrowhead: null, ...extra });
};

const path = (type: "line" | "arrow", abs: Point[], extra: Partial<SceneElement>) => {
  const [x, y] = abs[0];
  const points = abs.map(([px, py]) => [px - x, py - y]);
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  return element(type, { x, y, w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) }, {
    points,
    lastCommittedPoint: null,
    startBinding: null,
    endBinding: null,
    ...extra,
  });
};

// ---------------------------------------------------------------- arestas

interface Anchor {
  box?: Box;
  kind?: Kind;
  fixed?: Point;
}

const centre = (b: Box): Point => [b.x + b.w / 2, b.y + b.h / 2];
const within = (v: number, from: number, size: number) => v > from && v < from + size;

/** Onde a ponta toca a forma, vinda de `towards`. */
const border = (a: Anchor, towards: Point, orthogonal: boolean): Point => {
  if (a.fixed || !a.box) return a.fixed!;
  const b = a.box;
  const [cx, cy] = centre(b);
  if (orthogonal) {
    if (within(towards[0], b.x, b.w)) return [towards[0], towards[1] < cy ? b.y : b.y + b.h];
    if (within(towards[1], b.y, b.h)) return [towards[0] < cx ? b.x : b.x + b.w, towards[1]];
    return [towards[0] < cx ? b.x : b.x + b.w, cy];
  }
  const [dx, dy] = [towards[0] - cx, towards[1] - cy];
  if (!dx && !dy) return [cx, cy];
  const [nx, ny] = [dx / (b.w / 2 || 1), dy / (b.h / 2 || 1)];
  const t = a.kind === "ellipse" ? 1 / Math.hypot(nx, ny) : a.kind === "diamond" ? 1 / (Math.abs(nx) + Math.abs(ny)) : 1 / Math.max(Math.abs(nx), Math.abs(ny));
  return [cx + dx * t, cy + dy * t];
};

const overlap = (a: number, al: number, b: number, bl: number): number | null => {
  const [from, to] = [Math.max(a, b), Math.min(a + al, b + bl)];
  return to > from ? (from + to) / 2 : null;
};

/** O caminho de uma aresta que o arquivo não traçou: reto, ou em ângulos retos como o draw.io faz. */
const autoRoute = (a: Anchor, b: Anchor, orthogonal: boolean): Point[] => {
  const ca = a.fixed ?? centre(a.box!);
  const cb = b.fixed ?? centre(b.box!);
  if (!orthogonal) return [border(a, cb, false), border(b, ca, false)];
  if (a.box && b.box && !a.fixed && !b.fixed) {
    const x = overlap(a.box.x, a.box.w, b.box.x, b.box.w);
    if (x !== null) return [border(a, [x, cb[1]], true), border(b, [x, ca[1]], true)];
    const y = overlap(a.box.y, a.box.h, b.box.y, b.box.h);
    if (y !== null) return [border(a, [cb[0], y], true), border(b, [ca[0], y], true)];
  }
  const start = border(a, cb, true);
  const end = border(b, ca, true);
  if (start[0] === end[0] || start[1] === end[1]) return [start, end];
  const mid = (start[0] + end[0]) / 2;
  return [start, [mid, start[1]], [mid, end[1]], end];
};

/** Entre dois pontos do traçado em ângulos retos entra o canto que falta. */
const squared = (points: Point[]): Point[] => {
  const out: Point[] = [points[0]];
  for (let i = 1; i < points.length; i++) {
    const [px, py] = out[out.length - 1];
    const [x, y] = points[i];
    if (Math.abs(x - px) > 0.5 && Math.abs(y - py) > 0.5) out.push(Math.abs(x - px) > Math.abs(y - py) ? [x, py] : [px, y]);
    out.push(points[i]);
  }
  return out;
};

const HEADS: Record<string, string> = { classic: "triangle", block: "triangle", classicThin: "triangle", blockThin: "triangle", open: "arrow", openThin: "arrow", oval: "circle", diamond: "diamond", diamondThin: "diamond", dash: "bar", ERone: "bar", ERmany: "crowfoot_many", ERoneToMany: "crowfoot_one_or_many" };

const head = (style: Style, end: "start" | "end"): string | null => {
  const name = style.get(`${end}Arrow`) ?? (end === "end" ? "classic" : "none");
  if (name === "none" || name === "") return null;
  const kind = HEADS[name] ?? "arrow";
  return style.get(`${end}Fill`) === "0" && ["triangle", "circle", "diamond"].includes(kind) ? `${kind}_outline` : kind;
};

const fixedPoint = (style: Style, prefix: "exit" | "entry", box: Box | undefined): Point | undefined => {
  if (!box || !style.has(`${prefix}X`) || !style.has(`${prefix}Y`)) return undefined;
  return [box.x + num(style, `${prefix}X`, 0.5) * box.w + num(style, `${prefix}Dx`, 0), box.y + num(style, `${prefix}Y`, 0.5) * box.h + num(style, `${prefix}Dy`, 0)];
};

// ---------------------------------------------------------------- página

const safeLink = (link: string | undefined) => (link && /^(https?:|mailto:)/i.test(link) ? link : null);

export const importPage = (page: Page): Imported => {
  const cells = new Map(page.cells.map((c) => [c.id, c]));
  const styles = new Map(page.cells.map((c) => [c.id, parseStyle(c.style)]));
  const warnings = new Set<string>();
  const elements: SceneElement[] = [];
  const files: SceneFile[] = [];

  const chain = (cell: Cell) => {
    const out: Cell[] = [];
    for (let p = cells.get(cell.parent); p; p = cells.get(p.parent)) out.push(p);
    return out;
  };
  const isGroup = (c: Cell) => c.vertex && (styles.get(c.id)!.has("group") || styles.get(c.id)!.get("shape") === "group");
  const isLayer = (c: Cell) => !c.vertex && !c.edge && c.parent !== "";

  const shown = (cell: Cell) => cell.visible && chain(cell).every((p) => p.visible && !p.collapsed);
  const hidden = page.cells.filter((c) => (c.vertex || c.edge) && !shown(c)).length;
  if (hidden) warnings.add(`${hidden} item(ns) oculto(s) ou recolhido(s) no arquivo não entraram`);

  // Posição absoluta de cada vértice, somando a dos pais.
  const boxes = new Map<string, Box>();
  const boxOf = (cell: Cell): Box => {
    const known = boxes.get(cell.id);
    if (known) return known;
    const parent = cells.get(cell.parent);
    let box: Box = { x: cell.x, y: cell.y, w: cell.width, h: cell.height };
    if (parent?.vertex) {
      const p = boxOf(parent);
      if (cell.relative) box = { ...box, x: p.x + cell.x * p.w + (cell.offset?.[0] ?? 0), y: p.y + cell.y * p.h + (cell.offset?.[1] ?? 0) };
      else box = { ...box, x: p.x + cell.x, y: p.y + cell.y };
    }
    boxes.set(cell.id, box);
    return box;
  };

  const ancestorsOf = (cell: Cell): Ancestor[] =>
    chain(cell)
      .filter((p) => isLayer(p) || isGroup(p))
      .map((p) => {
        const box = boxOf(p);
        return { id: p.id, parent: p.parent, value: p.value, style: p.style, kind: isLayer(p) ? "layer" : "group", x: box.x, y: box.y, width: box.w, height: box.h, attrs: p.attrs, collapsed: p.collapsed };
      });
  const groupsOf = (cell: Cell) => chain(cell).filter(isGroup).map((g) => `dio-g-${g.id}`);

  const push = (el: SceneElement, meta: Meta, groups: string[]) => {
    el.groupIds = groups;
    el.customData = { drawio: meta };
    elements.push(el);
    return el;
  };

  const bind = (container: SceneElement, child: SceneElement) => {
    container.boundElements = [...((container.boundElements as unknown[] | null) ?? []), { id: child.id, type: child.type }];
  };

  /** Rótulos das arestas que o arquivo guarda como vértices filhos delas. */
  const edgeLabels = new Map<string, Cell[]>();
  for (const c of page.cells) {
    const parent = cells.get(c.parent);
    if (c.vertex && parent?.edge) edgeLabels.set(c.parent, [...(edgeLabels.get(c.parent) ?? []), c]);
  }

  const mains = new Map<string, { el: SceneElement; box: Box; kind: Kind }>();

  const vertex = (cell: Cell) => {
    const style = styles.get(cell.id)!;
    const box = boxOf(cell);
    const groups = groupsOf(cell);
    const found = kindOf(style);
    const contour = polygonOf(style);
    let kind = contour ? "polygon" : found.kind;
    if (found.unknown && !contour) warnings.add(`a forma "${found.unknown.slice(0, 40)}" virou retângulo`);
    const label = labelOf(style, filled(cell));
    // `fillColor=none` e `strokeColor=none` são o texto solto; com cor, é uma caixa com nome.
    if (kind === "text" && (color(style, "fillColor", "transparent") !== "transparent" || color(style, "strokeColor", "transparent") !== "transparent")) kind = "rectangle";
    const angle = (num(style, "rotation", 0) * Math.PI) / 180;
    const meta: Meta = { part: "main", id: cell.id, cell, at: [box.x, box.y], ancestors: ancestorsOf(cell), text: label.text };
    // Texto vazio o canvas descarta: entra como caixa invisível, para a célula não se perder.
    const blank = kind === "text" && !label.text;
    if (blank) kind = "rectangle";
    const link = safeLink(cell.attrs.link);
    const wraps = style.get("whiteSpace") === "wrap";
    const extra = (main: SceneElement, b: Box, l: Label) => {
      if (!l.text) return;
      const text = textElement(l, b, null, false);
      text.angle = main.angle;
      push(text, { part: "label", id: cell.id }, [`dio-v-${cell.id}`, ...groups]);
      main.groupIds = [`dio-v-${cell.id}`, ...groups];
    };
    /** O rótulo fora da forma (ícones, atores): `labelPosition` e `verticalLabelPosition`. */
    const outside = (): Box | null => {
      const v = style.get("verticalLabelPosition");
      const h = style.get("labelPosition");
      if (v !== "bottom" && v !== "top" && h !== "left" && h !== "right") return null;
      return {
        x: h === "left" ? box.x - box.w : h === "right" ? box.x + box.w : box.x,
        y: v === "bottom" ? box.y + box.h : v === "top" ? box.y - box.h : box.y,
        w: box.w,
        h: box.h,
      };
    };
    /** Caixa invisível que recebe setas e nome, com o contorno desenhado por cima, no mesmo grupo. */
    const carrier = (shape: SceneElement[]) => {
      // O contorno vai por baixo: o canvas desenha o nome logo depois da forma a que está preso.
      for (const s of shape) {
        s.angle = angle;
        push(s, { part: "deco", id: cell.id }, [`dio-v-${cell.id}`, ...groups]);
      }
      return push(element("rectangle", box, { strokeColor: "transparent", angle, link }), meta, [`dio-v-${cell.id}`, ...groups]);
    };

    let main: SceneElement;
    if (kind === "text") {
      main = push(textElement(label, box, null, wraps), meta, groups);
      // A exportação daqui escreve a caixa que o canvas mediu, e é em volta do meio dela que o texto gira. Presa no alto,
      // a caixa volta inteira. O texto no meio, sem quebra, na caixa que tem a altura de uma linha, também, e ela dá a
      // entrelinha dele.
      const pinned = label.valign === "top" && label.drop === 0 && box.h > 0;
      const oneLine = box.h / label.size;
      const single = label.valign === "middle" && !wraps && !label.text.includes("\n") && oneLine > LINES[0] - 0.001 && oneLine < LINES[1] + 0.001;
      if (box.w > 0 && (pinned || single)) Object.assign(main, { x: box.x, y: box.y, width: box.w, height: box.h, ...(single && !pinned ? { lineHeight: Math.round(oneLine * 10_000) / 10_000 } : {}) });
      main.angle = angle;
      main.link = link;
    } else if (kind === "image") {
      const src = style.get("image") ?? "";
      // O draw.io grava `data:image/png,BASE64`: o `;` separaria o estilo.
      const comma = src.indexOf(",");
      const mimeType = src.slice(5, comma).replace(/;base64$/, "");
      const data = src.slice(comma + 1);
      if (src.startsWith("data:") && comma > 0 && IMAGE_TYPES.has(mimeType) && /^[A-Za-z0-9+/=]+$/.test(data) && src.length <= LIMITS.dataURL && files.length < LIMITS.files) {
        const file = { id: newId(), mimeType, dataURL: `data:${mimeType};base64,${data}`, created: Date.now() };
        files.push(file);
        main = push(element("image", box, { strokeColor: "transparent", fileId: file.id, status: "saved", scale: [1, 1], angle, link }), meta, groups);
      } else {
        warnings.add("imagem de fora do arquivo (endereço externo ou tipo não aceito) virou retângulo");
        main = push(element("rectangle", box, { strokeColor: "#999999", strokeStyle: "dashed", angle, link }), meta, groups);
      }
      extra(main, outside() ?? { x: box.x, y: box.y + box.h, w: box.w, h: label.size * LINE + 8 }, label);
      mains.set(cell.id, { el: main, box, kind: "rectangle" });
      return;
    } else if (kind === "swimlane") {
      const upright = style.get("horizontal") !== "0";
      const start = Math.min(num(style, "startSize", 23), upright ? box.h : box.w);
      main = push(element("rectangle", box, { ...paint(style, "transparent", "#000000"), backgroundColor: "transparent", angle, link }), meta, groups);
      const lane = [`dio-v-${cell.id}`, ...groups];
      main.groupIds = lane;
      // `fillColor` de uma raia pinta só o cabeçalho.
      const band: Box = upright ? { x: box.x, y: box.y, w: box.w, h: start } : { x: box.x, y: box.y, w: start, h: box.h };
      push(element("rectangle", band, { ...paint(style, "transparent", "#000000"), angle }), { part: "deco", id: cell.id }, lane);
      if (label.text) {
        const header: Box = upright ? { x: box.x, y: box.y, w: box.w, h: start } : { x: box.x + start / 2 - box.h / 2, y: box.y + box.h / 2 - start / 2, w: box.h, h: start };
        const text = push(textElement({ ...label, valign: "middle" }, header, null, false), { part: "label", id: cell.id }, lane);
        if (!upright) text.angle = -Math.PI / 2;
      }
    } else if (kind === "actor") {
      const extraStyle = paint(style, "#ffffff", "#000000");
      const head = element("ellipse", { x: box.x + box.w * 0.25, y: box.y, w: box.w * 0.5, h: box.h * 0.25 }, extraStyle);
      const limb = (points: Point[]) => polyline(box, points, extraStyle);
      main = carrier([head, limb([[0.5, 0.25], [0.5, 0.65]]), limb([[0, 0.4], [1, 0.4]]), limb([[0, 1], [0.5, 0.65], [1, 1]])]);
      extra(main, outside() ?? { x: box.x, y: box.y + box.h, w: box.w, h: label.size * LINE + 8 }, label);
    } else if (contour || POLYGONS[kind]) {
      const shape = polyline(box, contour ?? POLYGONS[kind], paint(style, "#ffffff", "#000000"));
      const rest = kind === "cylinder" ? [polyline(box, [[0, 0.12], [0.15, 0.21], [0.5, 0.24], [0.85, 0.21], [1, 0.12]], { ...paint(style, "#ffffff", "#000000"), backgroundColor: "transparent" })] : [];
      main = carrier([shape, ...rest]);
    } else {
      const roundness = style.get("rounded") === "1" && kind === "rectangle" ? { type: 3 } : null;
      main = push(element(kind, box, { ...paint(style, blank ? "transparent" : "#ffffff", blank ? "transparent" : "#000000"), roundness, angle, link }), meta, groups);
    }
    mains.set(cell.id, { el: main, box, kind: kind === "actor" || contour || POLYGONS[kind] || kind === "swimlane" ? "rectangle" : kind });

    if (kind === "text" || kind === "swimlane" || kind === "actor" || !label.text) return;
    const beside = outside();
    if (beside) return extra(main, beside, label);
    // Contêiner escreve o nome no alto, para não cair em cima do que está dentro.
    const text = push(textElement(label, box, main.id, true), { part: "label", id: cell.id }, main.groupIds);
    text.angle = angle;
    bind(main, text);
  };

  const edge = (cell: Cell) => {
    const style = styles.get(cell.id)!;
    const parent = cells.get(cell.parent);
    const origin: Point = parent?.vertex ? [boxOf(parent).x, boxOf(parent).y] : [0, 0];
    const move = (p: Point): Point => [p[0] + origin[0], p[1] + origin[1]];
    const anchor = (id: string | undefined, loose: Point | undefined, prefix: "exit" | "entry"): Anchor => {
      const target = id ? cells.get(id) : undefined;
      if (target?.vertex) {
        const box = boxOf(target);
        return { box, kind: mains.get(target.id)?.kind, fixed: fixedPoint(style, prefix, box) };
      }
      return { fixed: loose ? move(loose) : origin };
    };
    const a = anchor(cell.source, cell.sourcePoint, "exit");
    const b = anchor(cell.target, cell.targetPoint, "entry");
    const orthogonal = /orthogonal|elbow|entityRelation/i.test(style.get("edgeStyle") ?? "");
    const via = cell.points.map(move);
    let points: Point[];
    if (!via.length) points = autoRoute(a, b, orthogonal);
    else {
      points = [border(a, via[0], orthogonal), ...via, border(b, via[via.length - 1], orthogonal)];
      if (orthogonal) points = squared(points);
    }

    const bound = (id: string | undefined) => {
      const main = id ? mains.get(id) : undefined;
      return main && main.el.type !== "line" ? { elementId: main.el.id, focus: 0, gap: 1 } : null;
    };
    const start = head(style, "start");
    const end = head(style, "end");
    const el = path("arrow", points, {
      ...paint(style, "transparent", "#000000"),
      backgroundColor: "transparent",
      startArrowhead: start,
      endArrowhead: end,
      startBinding: bound(cell.source),
      endBinding: bound(cell.target),
      roundness: style.get("curved") === "1" ? { type: 2 } : null,
      elbowed: false,
    });
    const extraLabels = edgeLabels.get(cell.id) ?? [];
    const parts = [labelOf(style, filled(cell)).text, ...extraLabels.map((c) => labelOf(styles.get(c.id)!, filled(c)).text)].filter(Boolean);
    const text = parts.join(" / ");
    push(el, { part: "main", id: cell.id, cell, ancestors: ancestorsOf(cell), labels: extraLabels, text }, groupsOf(cell));
    for (const id of new Set([cell.source, cell.target])) {
      const main = id ? mains.get(id) : undefined;
      if (main && main.el.type !== "line") bind(main.el, el);
    }
    if (!text) return;
    const [p, q] = [points[Math.floor((points.length - 1) / 2)], points[Math.ceil((points.length - 1) / 2) || 1]];
    const mid: Box = { x: (p[0] + q[0]) / 2, y: (p[1] + q[1]) / 2, w: 0, h: 0 };
    const labelEl = push(textElement({ ...labelOf(style, ""), text, size: num(style, "fontSize", 11), align: "center", valign: "middle" }, mid, el.id, false), { part: "label", id: cell.id }, el.groupIds);
    bind(el, labelEl);
  };

  const drawable = page.cells.filter((c) => shown(c) && !cells.get(c.parent)?.edge && !isGroup(c));
  // A ordem das células é a das camadas; as arestas esperam as formas para se prender a elas.
  for (const c of drawable) if (c.vertex) vertex(c);
  for (const c of drawable) if (c.edge) edge(c);
  const order = new Map(page.cells.map((c, i) => [c.id, i]));
  elements.sort((x, y) => order.get((x.customData!.drawio as Meta).id)! - order.get((y.customData!.drawio as Meta).id)!);

  if (elements.length > LIMITS.elements) throw new DrawingFileError("Não foi possível abrir o arquivo: elementos demais.");
  for (const el of elements) (el.customData!.drawio as Meta).snap = snapshot(el);
  return { name: page.name, elements, files, warnings: [...warnings] };
};
