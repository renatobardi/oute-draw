// Geometria comum das peças isométricas (#451). Todas vivem num quadro de 64 × 64, na projeção 2:1
// (para cada 2 px à direita, 1 px para baixo), e se desenham só com caminhos de cor chapada: sem
// gradiente, máscara, recorte nem texto, que é o que o pintor do servidor (`internal/svgicon`) aceita.

/** `top`, `left` e `right` são faces preenchidas; `line` é só traço, sem preenchimento. */
export type Tone = "top" | "left" | "right" | "line";
export interface Part {
  tone: Tone;
  d: string;
}
/** Um arquivo por peça; `id` é o nome canônico, `pt` e `en` são as palavras da linguagem. */
export interface Piece {
  id: string;
  /** O nome que a Biblioteca mostra. */
  label: string;
  pt: string;
  en: string;
  /** O papel que a peça tem quando entra sem código. */
  role: "externo" | "servico" | "seguranca" | "dados" | "mensageria" | "destaque";
  parts: Part[];
}
type Point = readonly [number, number];

/** Lado do quadro das peças. É a medida comum dos kits (#452 a #454): a peça cabe em 64 × 64. */
export const PIECE_FRAME = 64;

const n = (v: number) => String(Math.round(v * 10) / 10);
export const poly = (pts: readonly Point[]) => `M${pts.map(([x, y]) => `${n(x)} ${n(y)}`).join("L")}Z`;
export const stroke = (pts: readonly Point[]) => `M${pts.map(([x, y]) => `${n(x)} ${n(y)}`).join("L")}`;

/** Os quatro cantos da base de um prisma de lados `a` (para a direita e para baixo) e `b` (para a esquerda e para baixo). */
export const corners = (cx: number, cy: number, a: number, b: number, lift = 0) => ({
  front: [cx + a - b, cy + (a + b) / 2 - lift] as Point,
  right: [cx + a + b, cy + (a - b) / 2 - lift] as Point,
  left: [cx - a - b, cy - (a - b) / 2 - lift] as Point,
  back: [cx - a + b, cy - (a + b) / 2 - lift] as Point,
});

const up = (p: Point, h: number): Point => [p[0], p[1] - h];
const between = (p: Point, q: Point, t: number): Point => [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t];

/** Prisma de base `a × b` com centro da base em `(cx, cy)`, `h` de altura, erguido `lift`. Três faces, de trás para a frente. */
export const prism = (cx: number, cy: number, a: number, b: number, h: number, lift = 0): Part[] => {
  const c = corners(cx, cy, a, b, lift);
  return [
    { tone: "left", d: poly([c.left, c.front, up(c.front, h), up(c.left, h)]) },
    { tone: "right", d: poly([c.front, c.right, up(c.right, h), up(c.front, h)]) },
    { tone: "top", d: poly([up(c.back, h), up(c.right, h), up(c.front, h), up(c.left, h)]) },
  ];
};

/** Um ponto da face direita do prisma: `t` de 0 (frente) a 1 (canto da direita), `z` a altura. */
export const onRight = (cx: number, cy: number, a: number, b: number, t: number, z: number, lift = 0): Point => {
  const c = corners(cx, cy, a, b, lift);
  return up(between(c.front, c.right, t), z);
};
/** Um ponto da face esquerda: `t` de 0 (frente) a 1 (canto da esquerda). */
export const onLeft = (cx: number, cy: number, a: number, b: number, t: number, z: number, lift = 0): Point => {
  const c = corners(cx, cy, a, b, lift);
  return up(between(c.front, c.left, t), z);
};

/** Traço horizontal na face direita, na altura `z`, de `t0` a `t1`. */
export const rightLine = (cx: number, cy: number, a: number, b: number, z: number, t0 = 0.12, t1 = 0.88, lift = 0): Part => ({
  tone: "line",
  d: stroke([onRight(cx, cy, a, b, t0, z, lift), onRight(cx, cy, a, b, t1, z, lift)]),
});
export const leftLine = (cx: number, cy: number, a: number, b: number, z: number, t0 = 0.12, t1 = 0.88, lift = 0): Part => ({
  tone: "line",
  d: stroke([onLeft(cx, cy, a, b, t0, z, lift), onLeft(cx, cy, a, b, t1, z, lift)]),
});

/** Quadrilátero dentro da face direita: de `t0` a `t1` na largura, de `z0` a `z1` na altura. */
export const rightPanel = (cx: number, cy: number, a: number, b: number, t0: number, t1: number, z0: number, z1: number, tone: Tone, lift = 0): Part => ({
  tone,
  d: poly([onRight(cx, cy, a, b, t0, z0, lift), onRight(cx, cy, a, b, t1, z0, lift), onRight(cx, cy, a, b, t1, z1, lift), onRight(cx, cy, a, b, t0, z1, lift)]),
});

/** Pontinho de luz, em círculo de raio `r`. */
export const dot = (p: Point, r = 1.1): Part => ({
  tone: "top",
  d: `M${n(p[0] - r)} ${n(p[1])}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0Z`,
});
