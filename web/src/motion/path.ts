// Por onde e quando cada ponto do fluxo animado anda (#385). Puro: a camada do editor e o SVG exportado usam o mesmo.
import { arrowPoints, MAX_POINTS, type FlowElement, type Order, type Point } from "./order.ts";

/** Quanto um ponto leva numa seta, e a pausa antes de recomeçar. Num caminho longo os passos encurtam. Iguais às do servidor. */
export const STEP_MS = 700;
const QUICK_MS = 40;
const ROUND_MS = 30_000;
export const PAUSE_MS = 600;

export const stepMs = (steps: number) => Math.min(STEP_MS, Math.max(QUICK_MS, ROUND_MS / Math.max(1, steps)));

export interface Slide {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

/** A seta é desenhada em curva pelos pontos dela. */
const curved = (el: FlowElement, points: readonly Point[]) => !!el.roundness && points.length > 2 && el.elbowed !== true;

/** Os dois controles do trecho `i - 1` → `i`, a mesma curva que o desenho usa (Catmull-Rom como cúbica). */
const controls = (p: readonly Point[], i: number): [Point, Point] => {
  const [before, a, b, after] = [p[Math.max(i - 2, 0)], p[i - 1], p[i], p[Math.min(i + 1, p.length - 1)]];
  return [
    [a[0] + (b[0] - before[0]) / 6, a[1] + (b[1] - before[1]) / 6],
    [b[0] - (after[0] - a[0]) / 6, b[1] - (after[1] - a[1]) / 6],
  ];
};

const CURVE_STEPS = 12;

const sampled = (p: readonly Point[]): Point[] => {
  const out: Point[] = [p[0]];
  for (let i = 1; i < p.length; i++) {
    const [c1, c2] = controls(p, i);
    for (let s = 1; s <= CURVE_STEPS; s++) {
      const t = s / CURVE_STEPS;
      const u = 1 - t;
      const mix = (k: 0 | 1) => u * u * u * p[i - 1][k] + 3 * u * u * t * c1[k] + 3 * u * t * t * c2[k] + t * t * t * p[i][k];
      out.push([mix(0), mix(1)]);
    }
  }
  return out;
};

const middle = (p: readonly Point[]): Point => {
  let [x1, y1, x2, y2] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [x, y] of p) [x1, y1, x2, y2] = [Math.min(x1, x), Math.min(y1, y), Math.max(x2, x), Math.max(y2, y)];
  return [(x1 + x2) / 2, (y1 + y2) / 2];
};

const angleOf = (el: FlowElement) => (typeof el.angle === "number" && Number.isFinite(el.angle) ? el.angle : 0);

/** O caminho de um ponto, em trechos retos na cena, com a distância acumulada até cada vértice. */
export interface Track {
  points: Point[];
  lengths: number[];
  back: boolean;
  /** O slide que recorta a seta: fora dele o ponto não aparece. */
  slide: Slide | null;
}

export const trackOf = (el: FlowElement, back: boolean, slide: Slide | null = null): Track | null => {
  const raw = arrowPoints(el);
  if (!raw) return null;
  let points = curved(el, raw) ? sampled(raw) : raw;
  const angle = angleOf(el);
  if (angle) {
    const [cx, cy] = middle(points);
    const [sin, cos] = [Math.sin(angle), Math.cos(angle)];
    points = points.map(([x, y]) => [cx + (x - cx) * cos - (y - cy) * sin, cy + (x - cx) * sin + (y - cy) * cos] as Point);
  }
  const lengths = [0];
  for (let i = 1; i < points.length; i++) lengths.push(lengths[i - 1] + Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]));
  return { points, lengths, back, slide };
};

/** Onde o ponto está na fração `t` (0 a 1) do caminho, ou `null` quando o slide o esconde. */
export const pointAt = (track: Track, t: number): Point | null => {
  const { points, lengths, slide } = track;
  const total = lengths[lengths.length - 1];
  const want = Math.min(1, Math.max(0, track.back ? 1 - t : t)) * total;
  let lo = 0;
  let hi = lengths.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (lengths[mid] <= want) lo = mid;
    else hi = mid;
  }
  const span = lengths[hi] - lengths[lo];
  const f = span > 0 ? (want - lengths[lo]) / span : 0;
  const x = points[lo][0] + (points[hi][0] - points[lo][0]) * f;
  const y = points[lo][1] + (points[hi][1] - points[lo][1]) * f;
  if (slide && (x < slide.x || y < slide.y || x > slide.x + slide.width || y > slide.y + slide.height)) return null;
  return [x, y];
};

/** O plano de uma animação: por passo, os caminhos que correm nele. */
export interface Plan {
  steps: Track[][];
  stepMs: number;
}

const slidesById = (elements: readonly FlowElement[]) => new Map(elements.filter((el) => el.type === "frame" && !el.isDeleted).map((el) => [el.id, el as Slide]));

export const planOf = (order: Order, elements: readonly FlowElement[]): Plan => {
  const slides = slidesById(elements);
  const steps: Track[][] = Array.from({ length: order.steps }, () => []);
  for (const { arrow, step, back } of order.legs) {
    const track = trackOf(arrow, back, slides.get(arrow.frameId as string) ?? null);
    if (track) steps[step].push(track);
  }
  return { steps, stepMs: stepMs(order.steps) };
};

/** Quanto dura uma volta, sem a pausa. */
export const lengthMs = (plan: Plan) => plan.steps.length * plan.stepMs;

/** O passo e a fração dele em `ms`, ou `null` na pausa e depois do fim. */
export const momentAt = (plan: Plan, ms: number): { step: number; t: number } | null => {
  if (!(ms >= 0) || ms >= lengthMs(plan)) return null;
  const step = Math.floor(ms / plan.stepMs);
  return { step, t: ms / plan.stepMs - step };
};

/** O que a apresentação ou a exportação de um slide mostra: as setas dele e as soltas que passam por ele. */
export const onSlide = <T extends FlowElement>(elements: readonly T[], slide: Slide): T[] =>
  elements.filter((el) => {
    if (el.type !== "arrow") return true;
    if (typeof el.frameId === "string" && el.frameId !== slide.id) return false;
    // Pontos demais numa seta só: ela fica na conta, e é `tooMuch` que recusa, sem percorrer o traço.
    if (Array.isArray(el.points) && el.points.length > MAX_POINTS) return true;
    const track = trackOf(el, false);
    if (!track) return false;
    let [x1, y1, x2, y2] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const [x, y] of track.points) [x1, y1, x2, y2] = [Math.min(x1, x), Math.min(y1, y), Math.max(x2, x), Math.max(y2, y)];
    return x1 <= slide.x + slide.width && x2 >= slide.x && y1 <= slide.y + slide.height && y2 >= slide.y;
  });
