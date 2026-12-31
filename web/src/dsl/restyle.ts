// Estilo do diagrama (issue #18): pinta os elementos que já estão no desenho, sem mover nós nem
// grupos. O "Aplicar" do código e o painel passam por aqui, então os dois desenham igual.
// Entram e saem elementos no formato do canvas; só o que a chave trocada governa é reescrito.

import { CAPTION, CONNECTOR, CONTRAST_ARROW_WIDTH, CONTRAST_COLORS, CONTRAST_PATTERNS, CONTRAST_WIDTH, INK, MUTED, PAPER, ROLE_COLORS, SIDE_SHADE, shade } from "./colors.ts";
import type { DslMeta, HandTexture, ModelFile } from "./compile.ts";
import { ROLE_IDS, readDoc, type SceneElement } from "./decompile.ts";
import { iconFiles, isIconId, isPiece, isTeamIcon, pieceFile } from "./icons.ts";
import { backFinder, tileFinder } from "./ink.ts";
import { LINE, NODE_TEXT, returnEdges, textWidth, type Box } from "./layout.ts";
import type { Cardinality, Diagram, DiagramStyle, Role } from "./model.ts";
import { crosses, overlapping, segments, spatial, type Segment } from "./route.ts";
import { PITCH, gapOf } from "./table.ts";
import { applyPalette, paletteOf, teamStyle } from "./team.ts";

export type StyleAspect = "color" | "finish" | "font" | "connector" | "text";
export const ASPECTS: StyleAspect[] = ["color", "finish", "font", "connector", "text"];

export type ResolvedStyle = Required<Pick<DiagramStyle, StyleAspect>>;

const CHOICES: { [K in StyleAspect]: readonly ResolvedStyle[K][] } = {
  color: ["pastel", "strong", "outline"],
  finish: ["clean", "sketch"],
  font: ["inter", "mono", "handwritten"],
  connector: ["elbow", "straight", "arc"],
  text: ["s", "m", "l"],
};

/** O estilo em vigor. O que vem do arquivo e não é conhecido vale o padrão (o primeiro). */
export const resolveStyle = (style: DiagramStyle | undefined): ResolvedStyle => {
  const out = {} as Record<string, string>;
  for (const key of ASPECTS) {
    const choices = CHOICES[key] as readonly string[];
    const value = style?.[key];
    out[key] = value && choices.includes(value) ? value : choices[0];
  }
  return out as ResolvedStyle;
};

/** Famílias do canvas: 6 é Inter, 3 a monoespaçada e 5 a manuscrita própria (`engine-assets.mjs`). */
export const FONTS = { inter: 6, mono: 3, handwritten: 5 } as const;

/** Tamanho do nome do nó; a manuscrita é menor no olho e ganha 4 px. */
export const nodeTextSize = (s: ResolvedStyle) => ({ s: NODE_TEXT, m: 15, l: 17 })[s.text] + (s.font === "handwritten" ? 4 : 0);

type Patch = Record<string, unknown>;

export interface Restyled {
  /** Por id, só o que muda. */
  patches: Map<string, Patch>;
  /** Ícones nas cores novas. */
  files: ModelFile[];
}

const isRole = (v: unknown): v is Role => ROLE_IDS.includes(v as Role);

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const box = (el: SceneElement): Box => ({ x: num(el.x), y: num(el.y), width: num(el.width), height: num(el.height) });
const round = (n: number) => Math.round(n * 10) / 10;

const dslOf = (el: SceneElement) => {
  const meta = el.customData?.dsl as DslMeta | undefined;
  return meta && typeof meta === "object" ? meta : undefined;
};

/**
 * O Alto contraste (#425) vale só durante o repintar, como a paleta (`restyle`). Nele a chave `color` não
 * escolhe nada: o traço é cheio, o preenchimento é o do papel e o papel se reconhece pelo traço e pela trama.
 */
let high = false;

/** Onde há traço e trama: quadrado, lado do bloco isométrico, grupo, forma feita à mão e linha do quadro da grade. */
type Part = "tile" | "block" | "group" | "shape" | "line";

/**
 * O traço e a trama que o repintar dá. No Alto contraste, os do papel (o grupo fica sem trama). Fora dele, tudo é contínuo e
 * sólido, menos o externo no bloco isométrico e o grupo no contorno, que são tracejados.
 */
const texture = (part: Part, role: Role, contrast: boolean, outline: boolean) => {
  if (contrast && part !== "line") return part === "group" ? { strokeStyle: CONTRAST_PATTERNS[role].strokeStyle, fillStyle: "solid" } : CONTRAST_PATTERNS[role];
  const dashed = (part === "block" && role === "externo") || (part === "group" && outline);
  return { strokeStyle: dashed ? "dashed" : "solid", fillStyle: "solid" };
};

/** Traço e fundo de um quadrado ou caixa de papel. `box`: o texto fica por dentro. */
const nodeColors = (role: Role, style: ResolvedStyle, inside: boolean) => {
  const c = ROLE_COLORS[role];
  if (high) return { strokeColor: c.stroke, backgroundColor: c.soft, strokeWidth: CONTRAST_WIDTH, text: INK, icon: c.stroke };
  if (style.color === "strong") {
    const fill = inside ? c.ink : c.stroke;
    return { strokeColor: fill, backgroundColor: fill, strokeWidth: 1, text: inside ? PAPER : INK, icon: PAPER };
  }
  if (style.color === "outline") return { strokeColor: c.stroke, backgroundColor: PAPER, strokeWidth: 1.25, text: INK, icon: c.stroke };
  return { strokeColor: `${c.stroke}40`, backgroundColor: c.soft, strokeWidth: 1, text: INK, icon: c.stroke };
};

const groupColors = (role: Role, style: ResolvedStyle) => {
  const { stroke } = ROLE_COLORS[role];
  if (high) return { strokeColor: stroke, backgroundColor: "transparent", strokeWidth: CONTRAST_WIDTH };
  if (style.color === "strong") return { strokeColor: stroke, backgroundColor: `${stroke}24`, strokeWidth: 1.5 };
  if (style.color === "outline") return { strokeColor: `${stroke}b3`, backgroundColor: "transparent", strokeWidth: 1.25 };
  return { strokeColor: `${stroke}73`, backgroundColor: `${stroke}12`, strokeWidth: 1 };
};

const PILL_BORDER = { pastel: "73", strong: "", outline: "b3" } as const;

const SHAPES = new Set(["rectangle", "diamond", "ellipse"]);
const FORMS = new Map<string, Form>([["diamond", "diamond"], ["ellipse", "ellipse"]]);

// ---------------------------------------------------------------- conectores

type Point = [number, number];

/** Geometria de uma conexão como o layout a fez, relativa ao quadrado de origem. */
export interface EdgeRoute {
  route: Point[];
  /** Onde o quadrado de destino estava em relação ao de origem: se mudou, a rota não vale mais. */
  rel: Point;
  /** Caixa do rótulo, também relativa à origem. */
  pill?: [number, number, number, number];
}

const RADIUS = 6;
/** Canto da ligação de volta que não pode ser uma curva só. */
const WIDE_RADIUS = 24;
const STEPS = 24;

const towards = ([x1, y1]: Point, [x2, y2]: Point, by: number): Point => {
  const length = Math.hypot(x2 - x1, y2 - y1) || 1;
  const t = Math.min(by, length / 2) / length;
  return [x1 + (x2 - x1) * t, y1 + (y2 - y1) * t];
};

const quadratic = (a: Point, c: Point, b: Point, t: number): Point => [
  (1 - t) ** 2 * a[0] + 2 * (1 - t) * t * c[0] + t ** 2 * b[0],
  (1 - t) ** 2 * a[1] + 2 * (1 - t) * t * c[1] + t ** 2 * b[1],
];

/** Cotovelo com os cantos arredondados (o canvas só desenha trechos retos ou a curva inteira). */
export const roundCorners = (points: Point[], radius = RADIUS): Point[] => {
  if (points.length < 3) return points;
  const out: Point[] = [points[0]];
  for (let i = 1; i < points.length - 1; i++) {
    const a = towards(points[i], points[i - 1], radius);
    const b = towards(points[i], points[i + 1], radius);
    out.push(a, quadratic(a, points[i], b, 0.25), quadratic(a, points[i], b, 0.5), quadratic(a, points[i], b, 0.75), b);
  }
  out.push(points[points.length - 1]);
  return out;
};

/** Curva que sai e chega na direção dos trechos do cotovelo. */
export const arc = (points: Point[]): Point[] => {
  if (points.length < 3) return points;
  const a = points[0];
  const z = points[points.length - 1];
  let c1 = points[1];
  let c2 = points[points.length - 2];
  if (points.length > 3) {
    // Volta em U: a curva cúbica só chega a 3/4 da altura dos controles; compensa para passar por fora.
    const side = (p: Point) => Math.sign((z[0] - a[0]) * (p[1] - a[1]) - (z[1] - a[1]) * (p[0] - a[0]));
    if (side(c1) !== 0 && side(c1) === side(c2)) {
      c1 = [a[0] + ((c1[0] - a[0]) * 4) / 3, a[1] + ((c1[1] - a[1]) * 4) / 3];
      c2 = [z[0] + ((c2[0] - z[0]) * 4) / 3, z[1] + ((c2[1] - z[1]) * 4) / 3];
    }
  }
  return Array.from({ length: STEPS + 1 }, (_, i): Point => {
    const t = i / STEPS;
    if (points.length === 3) return quadratic(a, points[1], z, t);
    const w = [(1 - t) ** 3, 3 * (1 - t) ** 2 * t, 3 * (1 - t) * t ** 2, t ** 3];
    return [w[0] * a[0] + w[1] * c1[0] + w[2] * c2[0] + w[3] * z[0], w[0] * a[1] + w[1] * c1[1] + w[2] * c2[1] + w[3] * z[1]];
  });
};

const centre = (b: Box): Point => [b.x + b.width / 2, b.y + b.height / 2];

/** Trecho da reta `a`→`z` (de 0 a 1) que fica dentro da caixa (recorte de Liang–Barsky). */
const clip = ([x1, y1]: Point, [x2, y2]: Point, b: Box): [number, number] | null => {
  let from = 0;
  let to = 1;
  for (const [p, q] of [[x1 - x2, x1 - b.x], [x2 - x1, b.x + b.width - x1], [y1 - y2, y1 - b.y], [y2 - y1, b.y + b.height - y1]]) {
    if (p === 0) {
      if (q < 0) return null;
    } else if (p < 0) from = Math.max(from, q / p);
    else to = Math.min(to, q / p);
  }
  return from < to ? [from, to] : null;
};

/** Contorno de um nó que não é retângulo: a ligação encosta nele, não na caixa em volta. */
type Form = "diamond" | "ellipse";

/** Trecho da reta `p`→`q` (de 0 a 1) dentro do contorno da forma, engordado de `by`; sem forma, da caixa. */
const clipForm = (p: Point, q: Point, b: Box, form: Form | undefined, by: number): [number, number] | null => {
  if (!form) return clip(p, q, grow(b, by));
  const [cx, cy] = centre(b);
  const rx = b.width / 2 + by;
  const ry = b.height / 2 + by;
  // Em unidades de raio, a forma é o círculo (elipse) ou o losango de raio 1: u = (x - cx) / rx, v = (y - cy) / ry.
  const [u1, v1, du, dv] = [(p[0] - cx) / rx, (p[1] - cy) / ry, (q[0] - p[0]) / rx, (q[1] - p[1]) / ry];
  if (form === "ellipse") {
    const a = du * du + dv * dv;
    if (a === 0) return null;
    const half = -(u1 * du + v1 * dv) / a;
    const disc = half * half - (u1 * u1 + v1 * v1 - 1) / a;
    if (disc <= 0) return null;
    const [t0, t1] = [half - Math.sqrt(disc), half + Math.sqrt(disc)];
    return t1 <= 0 || t0 >= 1 ? null : [Math.max(0, t0), Math.min(1, t1)];
  }
  // Losango: quatro semiplanos ±u ± v ≤ 1.
  let from = 0;
  let to = 1;
  for (const [su, sv] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
    const slope = su * du + sv * dv;
    const room = 1 - (su * u1 + sv * v1);
    if (slope === 0) {
      if (room < 0) return null;
    } else if (slope > 0) to = Math.min(to, room / slope);
    else from = Math.max(from, room / slope);
  }
  return from < to ? [from, to] : null;
};

const grow = (b: Box, by: number): Box => ({ x: b.x - by, y: b.y - by, width: b.width + 2 * by, height: b.height + 2 * by });

/** Um nó como obstáculo: o quadrado e, embaixo dele, o nome (a caixa sem ícone já o contém). */
interface Shape {
  tile: Box;
  name?: Box;
  /** Losango ou elipse; sem isto, o quadrado. */
  form?: Form;
}
const parts = (s: Shape) => (s.name ? [s.tile, s.name] : [s.tile]);

/**
 * Reta de um nó a outro: sai de onde termina o quadrado e o nome da origem e chega antes dos do
 * destino. `null`: passaria por cima de outro nó (`blocked`). `shift` separa a ida da volta.
 */
const straight = (from: Shape, to: Shape, blocked: (a: Point, b: Point) => boolean, shift: number): Point[] | null => {
  const a = centre(from.tile);
  const z = centre(to.tile);
  const length = Math.hypot(z[0] - a[0], z[1] - a[1]) || 1;
  const n: Point = [((z[1] - a[1]) / length) * shift, (-(z[0] - a[0]) / length) * shift];
  const p: Point = [a[0] + n[0], a[1] + n[1]];
  const q: Point = [z[0] + n[0], z[1] + n[1]];
  const reach = (s: Shape) => parts(s).map((b) => clipForm(p, q, b, b === s.tile ? s.form : undefined, 1));
  const start = Math.max(0, ...reach(from).map((c) => c?.[1] ?? 0));
  const end = Math.min(1, ...reach(to).map((c) => c?.[0] ?? 1));
  if (start >= end) return null;
  const at = (t: number): Point => [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t];
  const line = [at(start), at(end)];
  return blocked(line[0], line[1]) ? null : line;
};

/** Cotovelo novo, para quando os nós foram movidos à mão ou não há rota guardada. */
const elbowBetween = (from: Shape, to: Shape): Point[] => {
  const [ax, ay] = centre(from.tile);
  const [zx, zy] = centre(to.tile);
  if (Math.abs(zx - ax) >= Math.abs(zy - ay)) {
    const start: Point = [ax + (Math.sign(zx - ax) * from.tile.width) / 2, ay];
    const end: Point = [zx - (Math.sign(zx - ax) * to.tile.width) / 2, zy];
    const mid = (start[0] + end[0]) / 2;
    return Math.abs(zy - ay) < 1 ? [start, end] : [start, [mid, start[1]], [mid, end[1]], end];
  }
  // Na vertical, o que vai para baixo sai de baixo do nome.
  const bottom = (s: Shape) => Math.max(...parts(s).map((b) => b.y + b.height));
  const down = zy > ay;
  const start: Point = [ax, down ? bottom(from) : from.tile.y];
  const end: Point = [zx, down ? to.tile.y : bottom(to)];
  const mid = (start[1] + end[1]) / 2;
  return Math.abs(zx - ax) < 1 ? [start, end] : [start, [start[0], mid], [end[0], mid], end];
};

/** Do lado da entidade ao trecho em pé de uma relação refeita, e entre dois deles. */
const TABLE_AWAY = 24;
const TABLE_STEP = 8;

/**
 * Relação de uma tabela (#440) cuja entidade saiu do lugar: cada ponta fica na altura que o layout deu a ela, do lado que olha para a
 * outra. Do centro ao centro, as relações do mesmo lado chegariam todas ao mesmo ponto.
 */
const tableBetween = (data: Partial<EdgeRoute> & { i?: unknown; ends?: { from?: Cardinality; to?: Cardinality } }, a: Box, z: Box): Point[] | null => {
  if (!wellFormed(data)) return null;
  const [first, end] = [data.route[0], data.route[data.route.length - 1]];
  // A que mudou de lado fica entre as alturas das que já estavam nele.
  const height = (b: Box, y: number, was: boolean, is: boolean) => b.y + Math.max(0, Math.min(b.height, y + (was === is ? 0 : PITCH / 2)));
  const [ga, gz] = [data.ends?.from, data.ends?.to].map((c) => (c === "0..1" ? gapOf(c) : 0));
  const right = z.x - a.x - a.width;
  const left = a.x - z.x - z.width;
  // Relações vizinhas não descem pela mesma linha.
  const lane = Math.abs(Math.trunc(num(data.i))) % 5;
  const between = (from: number, to: number) => {
    const step = Math.min(TABLE_STEP, Math.abs(to - from) / 8);
    return (from + to) / 2 + (lane - 2) * step;
  };
  let [xa, xz, turn] = [0, 0, 0];
  let [outA, outZ] = [true, true]; // sai e chega pela direita
  if (Math.max(right, left) >= TABLE_AWAY) {
    const side = right >= left ? 1 : -1;
    xa = side > 0 ? a.x + a.width + ga : a.x - ga;
    xz = side > 0 ? z.x - gz : z.x + z.width + gz;
    turn = between(xa, xz);
    [outA, outZ] = [side > 0, side < 0];
  } else {
    // Uma sobre a outra: as duas pontas pela direita, por fora.
    xa = a.x + a.width + ga;
    xz = z.x + z.width + gz;
    turn = Math.max(xa, xz) + TABLE_AWAY + lane * TABLE_STEP;
  }
  const [ya, yz] = [height(a, first[1], first[0] > 0, outA), height(z, end[1] - data.rel[1], end[0] - data.rel[0] > 0, outZ)];
  return Math.abs(ya - yz) < 1 && (xa < turn) !== (xz < turn) ? [[xa, ya], [xz, yz]] : [[xa, ya], [turn, ya], [turn, yz], [xz, yz]];
};

// ---------------------------------------------------------------- o que a ligação de volta evita

/** Onde o nome pode ficar ao longo da linha, do preferido ao último. */
const ALONG = [0.5, 0.25, 0.75, 0.375, 0.625];

/** Nomes ao lado da linha, nunca em cima: primeiro em cima ou à direita, depois do outro lado. */
const beside = (points: Point[], size: Box): Point[] => {
  const lengths = points.slice(1).map((p, i) => Math.hypot(p[0] - points[i][0], p[1] - points[i][1]));
  const total = lengths.reduce((a, b) => a + b, 0);
  const spots = ALONG.map((t) => {
    let left = total * t;
    let i = 0;
    while (i < lengths.length - 1 && left > lengths[i]) left -= lengths[i++];
    const [a, b] = [points[i], points[i + 1]];
    return { at: towardsExact(a, b, left), flat: Math.abs(b[0] - a[0]) >= Math.abs(b[1] - a[1]) };
  });
  return [false, true].flatMap((other) =>
    spots.map(({ at, flat }): Point => {
      if (flat) return [at[0] - size.width / 2, other ? at[1] + 4 : at[1] - size.height - 4];
      return [other ? at[0] - 6 - size.width : at[0] + 6, at[1] - size.height / 2];
    }),
  );
};

/**
 * Nós, nomes e linhas de volta do quadro, por ladrilhos. Nome e linha de uma ligação mudam de
 * lugar quando ela é traçada: vale só o último de cada dono.
 */
const obstacleMap = () => {
  const nodes = spatial<{ box: Box; owner: string }>();
  const names = new Map<string, Box>();
  const nameCells = spatial<{ box: Box; owner: string }>();
  const lines = new Map<string, Point[]>();
  const lineCells = spatial<{ segment: Segment; owner: string; points: Point[] }>();
  const bounds = ([[x1, y1], [x2, y2]]: Segment) => [Math.min(x1, x2), Math.min(y1, y2), Math.max(x1, x2), Math.max(y1, y2)] as const;
  // Encostar na borda não conta.
  const hits = (s: Segment, b: Box) => clip(s[0], s[1], grow(b, -0.5)) !== null;
  /** Nenhuma linha de volta de outra ligação passa por cima deste nome. */
  const uncrossed = (box: Box, owner: string) =>
    !lineCells.some(box.x, box.y, box.x + box.width, box.y + box.height, (o) => o.owner !== owner && lines.get(o.owner) === o.points && hits(o.segment, box));
  return {
    node(owner: string, box: Box) {
      nodes.add({ box, owner }, box.x, box.y, box.x + box.width, box.y + box.height);
    },
    /** A reta encosta num nó que não é das duas pontas. */
    blocked: (a: Point, b: Point, ends: string[]) => nodes.some(...bounds([a, b]), (o) => !ends.includes(o.owner) && clip(a, b, o.box) !== null),
    name(owner: string, box: Box) {
      names.set(owner, box);
      nameCells.add({ box, owner }, box.x, box.y, box.x + box.width, box.y + box.height);
    },
    line(owner: string, points: Point[]) {
      lines.set(owner, points);
      for (const segment of segments(points)) lineCells.add({ segment, owner, points }, ...bounds(segment));
    },
    /** A linha não passa por nó que não é das duas pontas, nem por nome que não é o dela. */
    clears(points: Point[], owner: string, ends: string[]) {
      return !segments(points).some(
        (s) =>
          nodes.some(...bounds(s), (o) => !ends.includes(o.owner) && hits(s, o.box)) ||
          nameCells.some(...bounds(s), (o) => o.owner !== owner && names.get(o.owner) === o.box && hits(s, o.box)),
      );
    },
    uncrossed,
    /** O nome não fica em cima de nó, de outro nome nem de linha de volta. */
    fits(box: Box, owner: string) {
      const [x2, y2] = [box.x + box.width, box.y + box.height];
      return (
        !nodes.some(box.x, box.y, x2, y2, (o) => overlapping(box, o.box)) &&
        !nameCells.some(box.x, box.y, x2, y2, (o) => o.owner !== owner && names.get(o.owner) === o.box && overlapping(box, o.box)) &&
        uncrossed(box, owner)
      );
    },
  };
};

const isPoint = (p: unknown): p is Point => Array.isArray(p) && p.length === 2 && p.every((n) => typeof n === "number" && Number.isFinite(n));

/** O layout produz pouco mais de dez pontos por ligação; uma rota com milhares foi escrita por fora do app. */
const ROUTE_POINTS = 64;
const wellFormed = <T extends Partial<EdgeRoute>>(data: T | undefined): data is T & EdgeRoute =>
  !!data && Array.isArray(data.route) && data.route.length >= 2 && data.route.length <= ROUTE_POINTS && data.route.every(isPoint) && isPoint(data.rel);

/** A ponta da rota está no contorno do nó. Embaixo de um ícone fica o nome, e a ponta sai de baixo dele. */
const onOutline = ([x, y]: Point, { tile, form, name }: Shape): boolean => {
  const [cx, cy] = centre(tile);
  const [rx, ry] = [tile.width / 2 || 1, tile.height / 2 || 1];
  const [u, v] = [Math.abs(x - cx), Math.abs(y - cy)];
  const out = form === "diamond" ? (u / rx + v / ry - 1) * Math.min(rx, ry) : form === "ellipse" ? (Math.hypot(u / rx, v / ry) - 1) * Math.min(rx, ry) : Math.max(u - rx, v - ry);
  return out >= -2 && (!!name || out <= 6);
};

/**
 * Rota guardada, se ainda vale: os dois nós continuam na mesma posição um do outro e do mesmo tamanho. O tamanho não é guardado:
 * quem foi redimensionado tem a ponta fora do contorno, ou a rota por cima dele.
 */
const storedRoute = (data: Partial<EdgeRoute> | undefined, from: Shape, to: Shape): Point[] | null => {
  if (!wellFormed(data)) return null;
  const [a, z] = [from.tile, to.tile];
  if (Math.abs(z.x - a.x - data.rel[0]) > 1 || Math.abs(z.y - a.y - data.rel[1]) > 1) return null;
  const route = data.route.map(([x, y]) => [a.x + x, a.y + y] as Point);
  if (!onOutline(route[0], from) || !onOutline(route[route.length - 1], to)) return null;
  const inside = [grow(a, -2), grow(z, -2)];
  return segments(route).some((s) => inside.some((b) => crosses(s, b))) ? null : route;
};

/** A ligação ainda está onde o código a pôs: a rota guardada vale para estes dois nós. */
export const routeHolds = (edge: SceneElement, from: SceneElement, to: SceneElement): boolean => {
  const shape = (el: SceneElement): Shape => ({ tile: box(el), form: FORMS.get(el.type), ...((dslOf(el) as { icon?: unknown } | undefined)?.icon ? { name: box(el) } : {}) });
  return storedRoute(dslOf(edge) as unknown as Partial<EdgeRoute>, shape(from), shape(to)) !== null;
};

function towardsExact([x1, y1]: Point, [x2, y2]: Point, by: number): Point {
  const t = by / (Math.hypot(x2 - x1, y2 - y1) || 1);
  return [x1 + (x2 - x1) * t, y1 + (y2 - y1) * t];
}

/** Os pontos absolutos de uma linha, no formato do canvas. */
export const lineGeometry = (points: Point[]) => {
  const [x, y] = points[0];
  const local = points.map(([px, py]) => [round(px - x), round(py - y)]);
  const xs = local.map((p) => p[0]);
  const ys = local.map((p) => p[1]);
  return { x: round(x), y: round(y), width: round(Math.max(...xs) - Math.min(...xs)), height: round(Math.max(...ys) - Math.min(...ys)), points: local };
};

// ---------------------------------------------------------------- aplicação

export const restyle = (
  all: readonly SceneElement[],
  wanted: DiagramStyle | undefined,
  aspects: readonly StyleAspect[] = ASPECTS,
  /** Sem isto, vale o quadro todo. */
  only?: ReadonlySet<string>,
  /** O desenho como estava antes da troca. Sem ele, os elementos acabaram de sair do layout, e nada neles é da mão. */
  before?: readonly SceneElement[],
): Restyled => {
  // A paleta vale só durante o repintar: o desenho que escolheu o "Padrão do Draw" não muda a dos outros.
  applyPalette(paletteOf(wanted?.palette));
  high = wanted?.palette === "contraste";
  try {
    return restyleWith(all, wanted, aspects, only, before);
  } finally {
    high = false;
    applyPalette(teamStyle().palette);
  }
};

const restyleWith = (
  all: readonly SceneElement[],
  wanted: DiagramStyle | undefined,
  aspects: readonly StyleAspect[] = ASPECTS,
  /** Sem isto, vale o quadro todo. */
  only?: ReadonlySet<string>,
  before?: readonly SceneElement[],
): Restyled => {
  const style = resolveStyle(wanted);
  const does = new Set(aspects);
  const live = all.filter((el) => !el.isDeleted);
  const doc = before && readDoc(before)?.doc;
  const painted = doc?.style;
  const wasContrast = painted?.palette === "contraste";
  const old = new Map((before ?? []).map((el) => [el.id, el]));
  const byId = new Map(live.map((el) => [el.id, el]));
  const patches = new Map<string, Patch>();
  const files = new Map<string, ModelFile>();
  const fileOf = iconFiles();
  const set = (el: SceneElement, patch: Patch) => patches.set(el.id, { ...patches.get(el.id), ...patch });

  // Quadrado de cada nó (por id do canvas e do código) e papel de nós e grupos.
  const tiles = new Map<string, SceneElement>();
  const groupRoles = new Map<string, Role>();
  const nodeOf = new Map<string, SceneElement>();
  for (const el of live) {
    const m = dslOf(el);
    const role = isRole(el.customData?.role) ? (el.customData!.role as Role) : undefined;
    if (m?.k === "node") {
      tiles.set(el.id, el);
      nodeOf.set(m.id, el);
    } else if (m?.k === "group") groupRoles.set(m.gid, role ?? (isRole(m.eff) ? m.eff : "externo"));
  }
  // O nome e a legenda de cada nó: o primeiro de cada, sem percorrer o desenho a cada nó.
  const nameTexts = new Map<unknown, { el: SceneElement; at: number }>();
  const boundTexts = new Map<unknown, { el: SceneElement; at: number }>();
  const captions = new Map<unknown, SceneElement>();
  live.forEach((el, at) => {
    const m = dslOf(el);
    if (m?.k === "ncaption" && !captions.has(m.id)) captions.set(m.id, el);
    if (el.type !== "text") return;
    if (typeof el.containerId === "string" && !boundTexts.has(el.containerId)) boundTexts.set(el.containerId, { el, at });
    if (m?.k === "nlabel" && !nameTexts.has(m.id)) nameTexts.set(m.id, { el, at });
  });
  const roleOfTile = (tile: SceneElement): Role => {
    const m = dslOf(tile) as { eff?: unknown };
    return isRole(tile.customData?.role) ? (tile.customData!.role as Role) : isRole(m.eff) ? m.eff : "externo";
  };
  /** Bloco da vista isométrica (#447): o texto fica no losango do topo e o externo é tracejado. */
  const isoOf = (tile: SceneElement) => !!(dslOf(tile) as { iso?: unknown }).iso;
  /** Cartão da grade (#441): como no bloco, o ícone e o texto ficam dentro. */
  const cardOf = (tile: SceneElement) => !!(dslOf(tile) as { at?: unknown }).at;
  const insideOf = (tile: SceneElement) => isoOf(tile) || cardOf(tile);
  const partOf = (tile: SceneElement): Part => (isoOf(tile) ? "block" : "tile");
  /** O papel com que o elemento estava pintado: o de um quadrado ou grupo do código, ou o que foi dado à forma feita à mão. */
  const oldRole = (el: SceneElement | undefined, part: Part): Role | undefined => {
    const was = el && old.get(el.id);
    if (!was) return undefined;
    return part === "shape" ? (isRole(was.customData?.role) ? (was.customData!.role as Role) : undefined) : roleOfTile(was);
  };
  /**
   * O repintar só troca o traço e a trama que são iguais aos que ele mesmo tinha posto, no visual de antes: o resto é da mão,
   * e fica. `holder` é quem tem o papel (nas laterais do bloco, o quadrado do topo).
   */
  const weave = (el: SceneElement, part: Part, role: Role, holder: SceneElement = el): Patch => {
    const now = texture(part, role, high, style.color === "outline");
    if (!before) return now;
    // A cor e a espessura dizem que o Alto contraste pintou, e com que papel, mesmo sem a paleta no desenho (o "Aplicar" a
    // tira). Num time com essas mesmas cores elas não dizem nada.
    const dyed = ROLE_IDS.find((r) => CONTRAST_COLORS[r].stroke === el.strokeColor);
    const marked = dyed && (wasContrast || (el.strokeWidth === CONTRAST_WIDTH && teamStyle().palette[dyed].stroke !== el.strokeColor)) ? dyed : undefined;
    const was = marked ?? oldRole(holder, part);
    const contrast = part !== "line" && (!!marked || (wasContrast && !!was));
    const gave = texture(part, was ?? role, contrast, painted?.color === "outline");
    const patch: Patch = {};
    // O que é da mão e por acaso é igual ao que o app daria fica anotado no próprio elemento (`customData.byHand`), que a
    // cópia leva junto: sem a nota, a próxima repintura o tomaria por seu (a trama cruzada posta antes do Alto contraste num
    // papel que também a tem sumiria na saída). O desenho pode vir de fora: a nota só é lida por chave.
    const noted = el.customData?.byHand as HandTexture | undefined;
    const note: HandTexture = {};
    for (const key of ["strokeStyle", "fillStyle"] as const) {
      const value = el[key] ?? "solid";
      if (value === gave[key] && noted?.[key] !== value) patch[key] = now[key];
      else if (value === now[key]) note[key] = value;
    }
    const kept = Object.keys(note).length ? note : undefined;
    if (JSON.stringify(kept) !== JSON.stringify(noted)) {
      const { byHand: _, ...rest } = el.customData ?? {};
      patch.customData = kept ? { ...rest, byHand: kept } : rest;
    }
    // Na forma feita à mão a espessura também é da mão: só a do Alto contraste entra e sai.
    if (part === "shape" && (high || (contrast && el.strokeWidth === CONTRAST_WIDTH))) patch.strokeWidth = high ? CONTRAST_WIDTH : 1;
    return patch;
  };
  const iconOf = (tile: SceneElement) => {
    const icon = (dslOf(tile) as { icon?: unknown }).icon;
    return isIconId(icon) ? icon : undefined;
  };
  /** O ícone do time tem cores próprias: num quadrado cheio elas sumiriam, então ele fica no suave. */
  const iconStyle = (icon: string | undefined): ResolvedStyle => (icon && isTeamIcon(icon) && style.color === "strong" ? { ...style, color: "pastel" } : style);
  // Caixa sem ícone tem o texto por dentro.
  const behind = tileFinder(live);
  const backOf = backFinder(live, behind);
  const tileOfPart = (el: SceneElement) => {
    const tile = behind(el);
    return tile && tiles.has(tile.id) ? tile : undefined;
  };

  /** O texto no tipo e no tamanho do estilo, com o meio no mesmo lugar. */
  const sized = (el: SceneElement): Patch => {
    const size = nodeTextSize(style);
    const lines = String(el.text ?? "").split("\n");
    const width = Math.max(...lines.map((l) => textWidth(l, size, style.font === "mono")));
    const height = round(size * LINE * lines.length);
    const at = box(el);
    // Sem arredondar: é a mesma conta do compilador, e um resto aqui deslocaria o próximo "Aplicar".
    return { fontFamily: FONTS[style.font], fontSize: size, width, height, x: at.x + at.width / 2 - width / 2, y: at.y + at.height / 2 - height / 2 };
  };

  const label = (el: SceneElement, tile: SceneElement) => {
    const icon = iconOf(tile);
    const patch: Patch = {};
    if (does.has("color")) patch.strokeColor = nodeColors(roleOfTile(tile), iconStyle(icon), !icon || insideOf(tile)).text;
    if (does.has("font") || does.has("text")) {
      const at = box(el);
      Object.assign(patch, sized(el));
      const { width, height } = patch as { width: number; height: number };
      // O campo e a primeira célula de uma linha da tabela (#440) crescem para a direita.
      patch.x = (el as { textAlign?: unknown }).textAlign === "left" && (dslOf(el)?.k === "nfield" || dslOf(el)?.k === "cell") ? at.x : at.x + at.width / 2 - width / 2;
      // Embaixo do ícone o nome cresce para baixo; dentro da caixa continua no meio.
      patch.y = icon && !insideOf(tile) && typeof el.containerId !== "string" ? at.y : at.y + at.height / 2 - height / 2;
    }
    set(el, patch);
  };

  /** O elemento depois desta troca tem hachura ou cruzado, e o papel aparece entre as linhas. */
  const hatched = (el: SceneElement | undefined) => !!el && ((patches.get(el.id)?.fillStyle ?? el.fillStyle) ?? "solid") !== "solid";

  /** Arquivo nulo: o ícone não está disponível aqui, e a imagem que já existe fica. */
  const recolor = (el: SceneElement, icon: string, role: Role, over?: SceneElement) => {
    // A figura do time não depende da cor. E o nome pode ter outra figura hoje (o ícone foi excluído e um novo
    // entrou com o mesmo nome): o desenho antigo fica com a que ele tinha.
    if (icon.startsWith("team:") && typeof el.fileId === "string") return;
    // A peça tem três tons e contorno: o papel e o modo de cor do estilo escolhem todos (#451).
    const color = nodeColors(role, style, false).icon;
    const file = isPiece(icon) ? pieceFile(icon, role, high ? "outline" : style.color) : fileOf(icon, color === PAPER && hatched(over) ? INK : color);
    if (!file) return;
    files.set(file.id, file);
    set(el, { fileId: file.id });
  };

  // Conector do código que ganhou um papel fica com a cor dele.
  if (does.has("color")) {
    for (const el of live) {
      if (el.type === "arrow" && dslOf(el)?.k === "edge" && isRole(el.customData?.role)) set(el, { strokeColor: ROLE_COLORS[el.customData!.role as Role].stroke });
    }
    // No Alto contraste a seta é cheia e um pouco mais grossa (a cor a 55% não dá 4,5:1), e o nome dela, escuro.
    // Ao sair, volta o que era: só o que ainda tem a cara que a paleta deu.
    for (const el of live) {
      const k = dslOf(el)?.k;
      if (el.type === "arrow" && (k === "edge" || k === "msg")) {
        if (high) set(el, { strokeColor: isRole(el.customData?.role) ? ROLE_COLORS[el.customData!.role as Role].stroke : INK, strokeWidth: CONTRAST_ARROW_WIDTH });
        else if (el.strokeWidth === CONTRAST_ARROW_WIDTH) set(el, { strokeWidth: 1.25, ...(el.strokeColor === INK ? { strokeColor: CONNECTOR } : {}) });
      } else if (k === "elabel") {
        if (high) set(el, { strokeColor: INK });
        else if (el.strokeColor === INK) set(el, { strokeColor: MUTED });
      }
    }
  }

  for (const el of live) {
    const m = dslOf(el);
    const sketch: Patch = does.has("finish") ? { roughness: style.finish === "sketch" ? 1 : 0 } : {};

    if (m?.k === "node") {
      const icon = iconOf(el);
      const { strokeColor, backgroundColor, strokeWidth } = nodeColors(roleOfTile(el), iconStyle(icon), !icon || insideOf(el));
      // O quadrado da peça não se pinta: a peça é o desenho (#451). Invisível, fica contínuo e sólido, sem trama de paleta.
      const own =
        icon && isPiece(icon) && !cardOf(el)
          ? { strokeColor: "transparent", backgroundColor: "transparent", strokeWidth: 1, strokeStyle: "solid", fillStyle: "solid" }
          : { ...(does.has("color") ? weave(el, partOf(el), roleOfTile(el)) : {}), strokeColor, backgroundColor, strokeWidth };
      set(el, { ...sketch, ...(does.has("color") ? own : {}) });
    } else if (m?.k === "nside") {
      // Lateral do bloco: o tom do papel do nó, mais escuro; assim vale também na paleta do time (#447).
      const tile = nodeOf.get(m.id);
      // O arquivo pode vir de fora: uma `part` que não é lateral nem corpo não ganha cor inventada.
      const amount = SIDE_SHADE[m.part as keyof typeof SIDE_SHADE];
      if (tile && amount !== undefined && does.has("color")) {
        const { strokeColor, backgroundColor, strokeWidth } = nodeColors(roleOfTile(tile), iconStyle(iconOf(tile)), true);
        set(el, { ...sketch, ...weave(el, partOf(tile), roleOfTile(tile), tile), strokeColor, backgroundColor: shade(backgroundColor, amount), strokeWidth });
      } else set(el, sketch);
    } else if (m?.k === "group") {
      const role = groupRoles.get(m.gid)!;
      set(el, { ...sketch, ...(does.has("color") ? { ...weave(el, "group", role), ...groupColors(role, style) } : {}) });
    } else if (m?.k === "gpill") {
      const role = groupRoles.get(m.gid) ?? "externo";
      set(el, { ...sketch, ...(does.has("color") ? { strokeColor: `${ROLE_COLORS[role].stroke}${high ? "" : PILL_BORDER[style.color]}` } : {}) });
    } else if (m?.k === "gname") {
      if (does.has("color")) set(el, { strokeColor: ROLE_COLORS[groupRoles.get(m.gid) ?? "externo"].ink });
    } else if (m?.k === "epill" || m?.k === "life") {
      set(el, sketch);
    } else if (m?.k === "icon") {
      continue;
    } else if (m?.k === "nrule" || m?.k === "nkey") {
      // Tabela (#440): os traços têm a cor da borda e a marca de chave, a do papel; no quadro cheio, os dois ficam claros.
      const tile = tileOfPart(el);
      const line = m.k === "nrule";
      const patch: Patch = line ? { ...sketch } : {};
      if (tile && does.has("color")) {
        const role = roleOfTile(tile);
        const strong = !high && style.color === "strong";
        patch.strokeColor = line ? (strong ? `${PAPER}80` : nodeColors(role, style, true).strokeColor) : strong ? PAPER : ROLE_COLORS[role].ink;
      }
      set(el, patch);
    } else if (m?.k === "board" || m?.k === "brule") {
      // Grade (#441): o quadro e os traços, na cor da borda de um grupo externo, sempre cheios e sem fundo.
      const { strokeColor, strokeWidth } = groupColors("externo", style);
      set(el, { ...sketch, ...(does.has("color") ? { ...weave(el, "line", "externo"), strokeColor, strokeWidth } : {}) });
    } else if (m?.k === "bname") {
      if (does.has("font") || does.has("text")) set(el, sized(el));
    } else if (m?.k === "ncaption") {
      continue;
    } else if (!m && el.type === "image") {
      // Ícone ou peça (#451) posta pela biblioteca: acompanha o papel que tiver, e a peça, o modo de cor do estilo.
      const icon = el.customData?.icon;
      if (isIconId(icon) && isRole(el.customData?.role) && does.has("color")) recolor(el, icon, el.customData.role);
    } else if (el.type === "text" && tileOfPart(el)) {
      label(el, tileOfPart(el)!);
    } else if (!m && isRole(el.customData?.role) && does.has("color")) {
      // Elemento feito à mão que ganhou um papel: acompanha o modo de cor do quadro.
      const role = el.customData!.role as Role;
      if (SHAPES.has(el.type)) {
        const { strokeColor, backgroundColor, text } = nodeColors(role, style, true);
        set(el, { strokeColor: style.color === "pastel" || high ? ROLE_COLORS[role].stroke : strokeColor, backgroundColor, ...weave(el, "shape", role) });
        // O texto de dentro só muda para aparecer no fundo cheio, e volta quando ele sai.
        for (const t of live) if (t.type === "text" && t.containerId === el.id && (text === PAPER || t.strokeColor === PAPER)) set(t, { strokeColor: text });
      } else if (el.type === "text") set(el, { strokeColor: ROLE_COLORS[role].ink });
      else set(el, { strokeColor: ROLE_COLORS[role].stroke });
    }
  }

  // Legenda: embaixo do nome, com o tamanho que ele tiver depois desta troca.
  for (const el of live) {
    const m = dslOf(el);
    if (m?.k !== "ncaption") continue;
    const tile = nodeOf.get(m.id);
    if (!tile) continue;
    const name = nameTexts.get(m.id)?.el;
    const patch: Patch = {};
    const iso = isoOf(tile);
    // No bloco a legenda está numa lateral, que é cheia no modo forte e mais escura que o papel nos outros.
    const filled = !high && (insideOf(tile) || !iconOf(tile)) && style.color === "strong";
    if (does.has("color")) patch.strokeColor = filled ? PAPER : high || iso ? INK : CAPTION;
    if (name && !iso && (does.has("font") || does.has("text"))) {
      const above = box({ ...name, ...patches.get(name.id) });
      patch.x = above.x + above.width / 2 - box(el).width / 2;
      patch.y = above.y + above.height;
    }
    set(el, patch);
  }

  for (const el of live) {
    const m = dslOf(el);
    if (m?.k !== "icon" || !does.has("color")) continue;
    const tile = tileOfPart(el);
    const icon = tile && iconOf(tile);
    if (tile && icon) recolor(el, icon, roleOfTile(tile), tile);
  }

  // Texto, traço de tabela, chave e ícone claros só sobre fundo cheio: sobre hachura ou cruzado, vão na tinta escura.
  // Vale também na repintura que não mexe em cor (só a fonte, por exemplo).
  for (const el of live) {
    if (dslOf(el)?.k === "icon") {
      const tile = tileOfPart(el);
      const icon = tile && iconOf(tile);
      const ink = icon && hatched(tile) && (patches.get(el.id)?.fileId ?? el.fileId) === fileOf(icon, PAPER)?.id ? fileOf(icon, INK) : null;
      if (ink) {
        files.set(ink.id, ink);
        set(el, { fileId: ink.id });
      }
      continue;
    }
    const color = String(patches.get(el.id)?.strokeColor ?? el.strokeColor);
    if (color.startsWith(PAPER) && hatched(backOf(el))) set(el, { strokeColor: INK });
  }

  // Conectores do código. Seta feita à mão fica com o traçado de quem a desenhou. Com o conector
  // reto ou em arco, o nome que cresce também muda por onde a linha pode passar.
  // Na vista isométrica as linhas valem como o layout as projetou: o conector não as refaz.
  const reroute = wanted?.view !== "isometric" && (does.has("connector") || (style.connector !== "elbow" && (does.has("font") || does.has("text"))));
  const shapeOf = (tile: SceneElement): Shape => {
    const id = (dslOf(tile) as { id: string }).id;
    const [bound, loose] = [boundTexts.get(tile.id), nameTexts.get(id)];
    const text = iconOf(tile) ? (bound && loose ? (bound.at < loose.at ? bound : loose) : (bound ?? loose))?.el : undefined;
    const form = FORMS.get(tile.type);
    if (!text) return { tile: box(tile), ...(form ? { form } : {}) };
    // Com as medidas que o nome terá depois desta troca, e a legenda embaixo dele.
    const name = box({ ...text, ...patches.get(text.id) });
    const caption = captions.get(id);
    if (caption) {
      const under = box({ ...caption, ...patches.get(caption.id) });
      const x = Math.min(name.x, under.x);
      return { tile: box(tile), name: { x, y: name.y, width: Math.max(name.x + name.width, under.x + under.width) - x, height: under.y + under.height - name.y } };
    }
    return { tile: box(tile), name };
  };
  const nodeAt = (binding: unknown) => {
    const el = byId.get(String((binding as { elementId?: unknown } | null)?.elementId ?? ""));
    if (!el) return undefined;
    return tiles.has(el.id) ? el : tileOfPart(el);
  };
  const arrows = live
    .filter((el) => el.type === "arrow")
    .map((el) => ({ el, meta: dslOf(el), from: nodeAt(el.startBinding), to: nodeAt(el.endBinding) }));
  const shapes = new Map(reroute ? [...tiles.values()].map((t) => [t, shapeOf(t)]) : []);
  const linked = new Set(arrows.flatMap((a) => (a.from && a.to ? [`${a.from.id} ${a.to.id}`] : [])));
  const labelsOf = new Map<string, SceneElement[]>();
  for (const el of reroute ? live : []) {
    const pm = dslOf(el);
    if (pm?.k !== "epill" && pm?.k !== "elabel") continue;
    labelsOf.set(pm.edge, [...(labelsOf.get(pm.edge) ?? []), el]);
  }

  // O que o diagrama liga de volta: as mesmas ligações que o layout desviou.
  const drawn = arrows.flatMap((a) => (a.meta?.k === "edge" ? [{ id: a.el.id, meta: a.meta }] : [])).sort((a, b) => num(a.meta.i) - num(b.meta.i));
  const isBack = !reroute ? [] : returnEdges({ edges: drawn.map((a) => a.meta) } as unknown as Diagram);
  // Na raia nenhuma ligação passa sobre um passo (#439), nem na tabela sobre uma entidade (#440): todas são conferidas como as de volta, com qualquer conector.
  const isEntity = (el: SceneElement) => (dslOf(el) as { table?: unknown }).table === 1;
  const table = [...tiles.values()].some(isEntity);
  const strict = live.some((el) => {
    const m = dslOf(el) as { doc?: { kind?: unknown } } | undefined;
    return table || m?.doc?.kind === "swimlane";
  });
  const back = new Set(drawn.filter((_, i) => strict || isBack[i]).map((a) => a.id));

  for (const { el, meta } of arrows) {
    if ((meta?.k === "edge" || meta?.k === "msg") && does.has("finish")) set(el, { roughness: style.finish === "sketch" ? 1 : 0 });
  }

  // Ligações a traçar, com a rota do cotovelo de cada uma e o lugar do nome nela.
  const edges = arrows.flatMap(({ el, meta, from, to }) => {
    if (!reroute || meta?.k !== "edge" || !from || !to) return [];
    const a = box(from);
    const data = meta as unknown as Partial<EdgeRoute>;
    const stored = storedRoute(data, shapes.get(from)!, shapes.get(to)!);
    const relation = !stored && from !== to && isEntity(from) && isEntity(to) ? tableBetween(data, a, box(to)) : null;
    const route = stored ?? relation ?? (from === to ? null : elbowBetween(shapes.get(from)!, shapes.get(to)!));
    // Laço num nó movido: sem rota que valha, a linha fica como está.
    if (!route) return [];
    const labels = labelsOf.get(el.id) ?? [];
    const pill = labels.find((p) => dslOf(p)!.k === "epill") ?? labels[0];
    const size = pill && box(pill);
    const kept: Point | null = size && stored && data.pill?.length === 4 ? [a.x + data.pill[0], a.y + data.pill[1]] : null;
    return [{ el, from, to, route, labels, size, kept, back: back.has(el.id) }];
  });

  // Com o cotovelo nada se move do que o layout conferiu.
  const avoid = style.connector === "elbow" ? null : obstacleMap();
  if (avoid) {
    for (const [tile, shape] of shapes) for (const b of parts(shape)) avoid.node(tile.id, b);
    for (const el of live) if (dslOf(el)?.k === "gpill") avoid.name(el.id, box(el));
    for (const e of edges) {
      if (e.back) avoid.line(e.el.id, e.route);
      if (e.size) avoid.name(e.el.id, e.kept ? { ...e.size, x: e.kept[0], y: e.kept[1] } : e.size);
    }
  }

  // As de volta por último: desviam também do nome das outras já no lugar novo.
  for (const e of [...edges.filter((e) => !e.back), ...edges.filter((e) => e.back)]) {
    const { el, from, to, route, size, kept } = e;
    let direct: Point[] | null = null;
    if (avoid && style.connector === "straight" && from !== to) {
      // Com um nó ou um nome no caminho, a ligação continua dando a volta.
      direct = straight(shapes.get(from)!, shapes.get(to)!, (a, b) => avoid.blocked(a, b, [from.id, to.id]), linked.has(`${to.id} ${from.id}`) ? 8 : 0);
    } else if (style.connector === "arc") direct = arc(route);

    // Do traçado preferido ao cotovelo como o layout fez, que já desviou de tudo.
    const lines: { points: Point[]; direct: boolean }[] = direct ? [{ points: direct, direct: true }] : [];
    if (e.back && style.connector === "arc") lines.push({ points: roundCorners(route, WIDE_RADIUS), direct: false });
    lines.push({ points: roundCorners(route), direct: false });
    if (e.back && avoid) lines.push({ points: route, direct: false });

    // Sem nenhuma que sirva (nó movido à mão), vale o cotovelo arredondado.
    let points = roundCorners(route);
    let at: Point | null = null;
    const ends = [box(from), box(to)].map((b) => grow(b, -2));
    for (const line of lines) {
      // Na tabela (#440) os lados são altos, e a curva pode entrar numa das duas que ela liga: vale o cotovelo.
      if (table && line.direct && segments(line.points).some((s) => ends.some((b) => clip(s[0], s[1], b)))) continue;
      if (e.back && avoid && !avoid.clears(line.points, el.id, [from.id, to.id])) continue;
      let spot = line.direct ? null : kept;
      if (size && !spot) {
        const spots = beside(line.points, size);
        // Sem onde pôr o nome ao lado desta linha, vale a próxima.
        const at = (s: Point): Box => ({ ...size, x: s[0], y: s[1] });
        // A ligação que não é de volta aceita encostar num nó, como antes; só não numa linha de volta.
        const found = avoid ? (spots.find((s) => avoid.fits(at(s), el.id)) ?? (e.back ? undefined : spots.find((s) => avoid.uncrossed(at(s), el.id)))) : spots[0];
        if (!found) continue;
        spot = found;
      }
      points = line.points;
      at = spot;
      break;
    }
    if (size && !at) at = kept ?? beside(points, size)[0];
    if (avoid) {
      if (e.back) avoid.line(el.id, points);
      if (size) avoid.name(el.id, { ...size, x: at![0], y: at![1] });
    }
    const { points: local, ...geometry } = lineGeometry(points);
    set(el, { ...geometry, points: local, roundness: null });
    if (!size) continue;
    for (const p of e.labels) {
      const own = box(p);
      set(p, { x: round(at![0] + (size.width - own.width) / 2), y: round(at![1] + (size.height - own.height) / 2) });
    }
  }

  // Só o que de fato muda: elemento igual não ganha versão nova nem vai para quem colabora.
  for (const [id, patch] of patches) {
    const el = byId.get(id) as unknown as Patch;
    for (const [key, value] of Object.entries(patch)) if (JSON.stringify(el[key]) === JSON.stringify(value)) delete patch[key];
    if (!Object.keys(patch).length) patches.delete(id);
  }
  if (only) for (const id of patches.keys()) if (!only.has(id)) patches.delete(id);
  const used = new Set([...patches.values()].map((p) => p.fileId));
  return { patches, files: [...files.values()].filter((f) => !only || used.has(f.id)) };
};

