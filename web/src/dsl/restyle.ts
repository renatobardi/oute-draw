// Estilo do diagrama (issue #18): pinta os elementos que já estão no desenho, sem mover nós nem
// grupos. O "Aplicar" do código e o painel passam por aqui, então os dois desenham igual.
// Entram e saem elementos no formato do canvas; só o que a chave trocada governa é reescrito.

import { INK, MUTED, PAPER, ROLE_COLORS } from "./colors.ts";
import type { DslMeta, ModelFile } from "./compile.ts";
import { ROLE_IDS, type SceneElement } from "./decompile.ts";
import { iconFile, isIconId, isTeamIcon } from "./icons.ts";
import { LINE, NODE_TEXT, textWidth, type Box } from "./layout.ts";
import type { DiagramStyle, Role } from "./model.ts";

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

/** Traço e fundo de um quadrado ou caixa de papel. `box`: o texto fica por dentro. */
const nodeColors = (role: Role, style: ResolvedStyle, inside: boolean) => {
  const c = ROLE_COLORS[role];
  if (style.color === "strong") {
    const fill = inside ? c.ink : c.stroke;
    return { strokeColor: fill, backgroundColor: fill, strokeWidth: 1, text: inside ? PAPER : INK, icon: PAPER };
  }
  if (style.color === "outline") return { strokeColor: c.stroke, backgroundColor: PAPER, strokeWidth: 1.25, text: INK, icon: c.stroke };
  return { strokeColor: `${c.stroke}40`, backgroundColor: c.soft, strokeWidth: 1, text: INK, icon: c.stroke };
};

const groupColors = (role: Role, style: ResolvedStyle) => {
  const { stroke } = ROLE_COLORS[role];
  if (style.color === "strong") return { strokeColor: stroke, backgroundColor: `${stroke}24`, strokeWidth: 1.5, strokeStyle: "solid" };
  if (style.color === "outline") return { strokeColor: `${stroke}b3`, backgroundColor: "transparent", strokeWidth: 1.25, strokeStyle: "dashed" };
  return { strokeColor: `${stroke}73`, backgroundColor: `${stroke}12`, strokeWidth: 1, strokeStyle: "solid" };
};

const PILL_BORDER = { pastel: "73", strong: "", outline: "b3" } as const;

const SHAPES = new Set(["rectangle", "diamond", "ellipse"]);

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
export const roundCorners = (points: Point[]): Point[] => {
  if (points.length < 3) return points;
  const out: Point[] = [points[0]];
  for (let i = 1; i < points.length - 1; i++) {
    const a = towards(points[i], points[i - 1], RADIUS);
    const b = towards(points[i], points[i + 1], RADIUS);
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

const grow = (b: Box, by: number): Box => ({ x: b.x - by, y: b.y - by, width: b.width + 2 * by, height: b.height + 2 * by });

/** Um nó como obstáculo: o quadrado e, embaixo dele, o nome (a caixa sem ícone já o contém). */
interface Shape {
  tile: Box;
  name?: Box;
}
const parts = (s: Shape) => (s.name ? [s.tile, s.name] : [s.tile]);

/**
 * Reta de um nó a outro: sai de onde termina o quadrado e o nome da origem e chega antes dos do
 * destino. `null`: passaria por cima de outro nó. `shift` separa a ida da volta.
 */
const straight = (from: Shape, to: Shape, others: Shape[], shift: number): Point[] | null => {
  const a = centre(from.tile);
  const z = centre(to.tile);
  const length = Math.hypot(z[0] - a[0], z[1] - a[1]) || 1;
  const n: Point = [((z[1] - a[1]) / length) * shift, (-(z[0] - a[0]) / length) * shift];
  const p: Point = [a[0] + n[0], a[1] + n[1]];
  const q: Point = [z[0] + n[0], z[1] + n[1]];
  const start = Math.max(0, ...parts(from).map((b) => clip(p, q, grow(b, 1))?.[1] ?? 0));
  const end = Math.min(1, ...parts(to).map((b) => clip(p, q, grow(b, 1))?.[0] ?? 1));
  if (start >= end) return null;
  const at = (t: number): Point => [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t];
  const line = [at(start), at(end)];
  return others.some((s) => parts(s).some((b) => clip(line[0], line[1], b))) ? null : line;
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

const isPoint = (p: unknown): p is Point => Array.isArray(p) && p.length === 2 && p.every((n) => typeof n === "number" && Number.isFinite(n));

/** Rota guardada, se ainda vale: os dois quadrados continuam na mesma posição um do outro. */
const storedRoute = (data: Partial<EdgeRoute> | undefined, from: Box, to: Box): Point[] | null => {
  if (!data || !Array.isArray(data.route) || data.route.length < 2 || !data.route.every(isPoint) || !isPoint(data.rel)) return null;
  if (Math.abs(to.x - from.x - data.rel[0]) > 1 || Math.abs(to.y - from.y - data.rel[1]) > 1) return null;
  return data.route.map(([x, y]) => [from.x + x, from.y + y] as Point);
};

/** Meio do caminho, e se o trecho ali é mais deitado que em pé. */
const middle = (points: Point[]) => {
  const lengths = points.slice(1).map((p, i) => Math.hypot(p[0] - points[i][0], p[1] - points[i][1]));
  let left = lengths.reduce((a, b) => a + b, 0) / 2;
  let i = 0;
  while (i < lengths.length - 1 && left > lengths[i]) left -= lengths[i++];
  const [a, b] = [points[i], points[i + 1]];
  return { at: towardsExact(a, b, left), flat: Math.abs(b[0] - a[0]) >= Math.abs(b[1] - a[1]) };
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
): Restyled => {
  const style = resolveStyle(wanted);
  const does = new Set(aspects);
  const live = all.filter((el) => !el.isDeleted);
  const byId = new Map(live.map((el) => [el.id, el]));
  const patches = new Map<string, Patch>();
  const files = new Map<string, ModelFile>();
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
  const roleOfTile = (tile: SceneElement): Role => {
    const m = dslOf(tile) as { eff?: unknown };
    return isRole(tile.customData?.role) ? (tile.customData!.role as Role) : isRole(m.eff) ? m.eff : "externo";
  };
  const iconOf = (tile: SceneElement) => {
    const icon = (dslOf(tile) as { icon?: unknown }).icon;
    return isIconId(icon) ? icon : undefined;
  };
  /** O ícone do time tem cores próprias: num quadrado cheio elas sumiriam, então ele fica no suave. */
  const iconStyle = (icon: string): ResolvedStyle => (isTeamIcon(icon) && style.color === "strong" ? { ...style, color: "pastel" } : style);
  // Caixa sem ícone tem o texto por dentro.
  const tileOfPart = (el: SceneElement) => {
    if (typeof el.containerId === "string") return tiles.get(el.containerId);
    const m = dslOf(el);
    return m?.k === "nlabel" || m?.k === "ncaption" || m?.k === "icon" ? nodeOf.get(m.id) : undefined;
  };

  const label = (el: SceneElement, tile: SceneElement) => {
    const icon = iconOf(tile);
    const patch: Patch = {};
    if (does.has("color")) patch.strokeColor = nodeColors(roleOfTile(tile), icon ? iconStyle(icon) : style, !icon).text;
    if (does.has("font") || does.has("text")) {
      const size = nodeTextSize(style);
      const lines = String(el.text ?? "").split("\n");
      const width = Math.max(...lines.map((l) => textWidth(l, size, style.font === "mono")));
      const height = round(size * LINE * lines.length);
      const at = box(el);
      patch.fontFamily = FONTS[style.font];
      patch.fontSize = size;
      patch.width = width;
      patch.height = height;
      // Sem arredondar: é a mesma conta do compilador, e um resto aqui deslocaria o próximo "Aplicar".
      patch.x = at.x + at.width / 2 - width / 2;
      // Embaixo do ícone o nome cresce para baixo; dentro da caixa continua no meio.
      patch.y = icon && typeof el.containerId !== "string" ? at.y : at.y + at.height / 2 - height / 2;
    }
    set(el, patch);
  };

  /** Arquivo nulo: o ícone não está disponível aqui, e a imagem que já existe fica. */
  const recolor = (el: SceneElement, icon: string, role: Role) => {
    const file = iconFile(icon, nodeColors(role, iconStyle(icon), false).icon);
    if (!file) return;
    files.set(file.id, file);
    set(el, { fileId: file.id });
  };

  // Conector do código que ganhou um papel fica com a cor dele.
  if (does.has("color")) {
    for (const el of live) {
      if (el.type === "arrow" && dslOf(el)?.k === "edge" && isRole(el.customData?.role)) set(el, { strokeColor: ROLE_COLORS[el.customData!.role as Role].stroke });
    }
  }

  for (const el of live) {
    const m = dslOf(el);
    const sketch: Patch = does.has("finish") ? { roughness: style.finish === "sketch" ? 1 : 0 } : {};

    if (m?.k === "node") {
      const icon = iconOf(el);
      const { strokeColor, backgroundColor, strokeWidth } = nodeColors(roleOfTile(el), icon ? iconStyle(icon) : style, !icon);
      set(el, { ...sketch, ...(does.has("color") ? { strokeColor, backgroundColor, strokeWidth } : {}) });
    } else if (m?.k === "group") {
      set(el, { ...sketch, ...(does.has("color") ? groupColors(groupRoles.get(m.gid)!, style) : {}) });
    } else if (m?.k === "gpill") {
      const role = groupRoles.get(m.gid) ?? "externo";
      set(el, { ...sketch, ...(does.has("color") ? { strokeColor: `${ROLE_COLORS[role].stroke}${PILL_BORDER[style.color]}` } : {}) });
    } else if (m?.k === "gname") {
      if (does.has("color")) set(el, { strokeColor: ROLE_COLORS[groupRoles.get(m.gid) ?? "externo"].ink });
    } else if (m?.k === "epill") {
      set(el, sketch);
    } else if (m?.k === "icon") {
      const tile = nodeOf.get(m.id);
      const icon = tile && iconOf(tile);
      if (tile && icon && does.has("color")) recolor(el, icon, roleOfTile(tile));
    } else if (m?.k === "ncaption") {
      continue;
    } else if (!m && el.type === "image") {
      // Ícone posto pela biblioteca: acompanha o papel que tiver.
      const icon = el.customData?.icon;
      if (isIconId(icon) && isRole(el.customData?.role) && does.has("color")) recolor(el, icon, el.customData.role);
    } else if (el.type === "text" && tileOfPart(el)) {
      label(el, tileOfPart(el)!);
    } else if (!m && isRole(el.customData?.role) && does.has("color")) {
      // Elemento feito à mão que ganhou um papel: acompanha o modo de cor do quadro.
      const role = el.customData!.role as Role;
      if (SHAPES.has(el.type)) {
        const { strokeColor, backgroundColor, text } = nodeColors(role, style, true);
        set(el, { strokeColor: style.color === "pastel" ? ROLE_COLORS[role].stroke : strokeColor, backgroundColor });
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
    const name = live.find((t) => t.type === "text" && dslOf(t)?.k === "nlabel" && (dslOf(t) as { id: string }).id === m.id);
    const patch: Patch = {};
    const filled = !iconOf(tile) && style.color === "strong";
    if (does.has("color")) patch.strokeColor = filled ? PAPER : MUTED;
    if (name && (does.has("font") || does.has("text"))) {
      const above = box({ ...name, ...patches.get(name.id) });
      patch.x = above.x + above.width / 2 - box(el).width / 2;
      patch.y = above.y + above.height;
    }
    set(el, patch);
  }

  // Conectores do código. Seta feita à mão fica com o traçado de quem a desenhou. Com o conector
  // reto, o nome que cresce também muda onde a linha começa.
  const reroute = does.has("connector") || (style.connector === "straight" && (does.has("font") || does.has("text")));
  const shapeOf = (tile: SceneElement): Shape => {
    const id = (dslOf(tile) as { id: string }).id;
    const text = iconOf(tile)
      ? live.find((el) => el.type === "text" && (el.containerId === tile.id || (dslOf(el)?.k === "nlabel" && (dslOf(el) as { id: string }).id === id)))
      : undefined;
    if (!text) return { tile: box(tile) };
    // Com as medidas que o nome terá depois desta troca, e a legenda embaixo dele.
    const name = box({ ...text, ...patches.get(text.id) });
    const caption = live.find((el) => dslOf(el)?.k === "ncaption" && (dslOf(el) as { id: string }).id === id);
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

  for (const { el, meta, from, to } of arrows) {
    if (meta?.k === "edge" && does.has("finish")) set(el, { roughness: style.finish === "sketch" ? 1 : 0 });
    if (!reroute || meta?.k !== "edge" || !from || !to) continue;
    const a = box(from);
    const z = box(to);
    const data = meta as unknown as Partial<EdgeRoute>;
    const stored = storedRoute(data, a, z);
    const route = stored ?? (from === to ? null : elbowBetween(shapes.get(from)!, shapes.get(to)!));
    // Laço num nó movido: sem rota que valha, a linha fica como está.
    if (!route) continue;
    let points: Point[] | null = null;
    if (style.connector === "straight" && from !== to) {
      // Com um nó ou um nome no caminho, a ligação continua dando a volta.
      const others = [...shapes].filter(([t]) => t !== from && t !== to).map(([, s]) => s);
      points = straight(shapes.get(from)!, shapes.get(to)!, others, linked.has(`${to.id} ${from.id}`) ? 8 : 0);
    } else if (style.connector === "arc") points = arc(route);
    const direct = style.connector !== "elbow" && points !== null;
    points ??= roundCorners(route);
    const { points: local, ...geometry } = lineGeometry(points);
    set(el, { ...geometry, points: local, roundness: null });

    const labels = live.filter((p) => {
      const pm = dslOf(p);
      return (pm?.k === "epill" || pm?.k === "elabel") && pm.edge === el.id;
    });
    if (!labels.length) continue;
    const pill = labels.find((p) => dslOf(p)!.k === "epill");
    const size = box(pill ?? labels[0]);
    let at: Point;
    if (!direct && stored && data.pill?.length === 4) at = [a.x + data.pill[0], a.y + data.pill[1]];
    else {
      // Ao lado da linha, nunca em cima.
      const mid = middle(points);
      at = mid.flat ? [mid.at[0] - size.width / 2, mid.at[1] - size.height - 4] : [mid.at[0] + 6, mid.at[1] - size.height / 2];
    }
    for (const p of labels) {
      const own = box(p);
      set(p, { x: round(at[0] + (size.width - own.width) / 2), y: round(at[1] + (size.height - own.height) / 2) });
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

