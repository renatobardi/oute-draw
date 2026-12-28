// Quanto custa repintar a imagem inteira (#385). Um navegador que anima qualquer coisa num `<img>` repinta tudo a cada quadro: o
// que a imagem parada cobra uma vez, a animada cobra muitas vezes por segundo. Um desenho pesado demais sai parado. Os pesos são
// milissegundos medidos com `scripts/browser-check/fluxo-animado-pesado.mjs`, sem placa de vídeo; o servidor usa os mesmos
// (`weight` em `internal/render/motion.go`), e os dois conferem com `internal/render/testdata/peso-do-fluxo.json`.
import type { FlowElement } from "./order.ts";
import type { Slide } from "./path.ts";

const MAX_WEIGHT = 60;
const ONE = 0.02; // qualquer elemento
const LENGTH = 0.15; // um traço do comprimento da diagonal da imagem
const PAINT = 1.5; // um preenchimento do tamanho dela
const LAYER = 2; // o que é translúcido, ou recortado pelo slide
const DASH = 0.0025; // cada traço do tracejado
const DOT = 0.01; // cada ponto do pontilhado
const LETTER = 0.0005; // cada letra

const MAX_SIDE = 1e9;
const PADDING = 24;
/** O traço livre sai mais grosso que a espessura dele, como no servidor. */
const FREE_SCALE = 3;

interface Shape {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  long: number;
}

const shapeOf = (el: FlowElement): Shape => {
  if (!Array.isArray(el.points)) return { x1: el.x, y1: el.y, x2: el.x + el.width, y2: el.y + el.height, long: 2 * (Math.abs(el.width) + Math.abs(el.height)) };
  let [x1, y1, x2, y2, long] = [Infinity, Infinity, -Infinity, -Infinity, 0];
  let last: readonly number[] | null = null;
  for (const p of el.points as unknown[]) {
    if (!Array.isArray(p) || p.length < 2) continue;
    const [x, y] = [el.x + (p[0] as number), el.y + (p[1] as number)];
    [x1, y1, x2, y2] = [Math.min(x1, x), Math.min(y1, y), Math.max(x2, x), Math.max(y2, y)];
    if (last) long += Math.hypot(x - last[0], y - last[1]);
    last = [x, y];
  }
  return last ? { x1, y1, x2, y2, long } : { x1: el.x, y1: el.y, x2: el.x, y2: el.y, long: 0 };
};

const number = (v: unknown, otherwise: number) => (typeof v === "number" ? v : otherwise);

/** Pesado demais para ser repintado a cada quadro. Com `slide`, conta só o que ele mostra. */
export const tooHeavy = (elements: readonly FlowElement[], slide: Slide | null = null): boolean => {
  const live = elements.filter((el) => {
    if (el.isDeleted) return false;
    if (!slide || el.id === slide.id || el.frameId === slide.id) return true;
    if (typeof el.frameId === "string" || el.type === "frame") return false;
    const s = shapeOf(el);
    return s.x1 <= slide.x + slide.width && s.x2 >= slide.x && s.y1 <= slide.y + slide.height && s.y2 >= slide.y;
  });
  const frames = new Map(live.filter((el) => el.type === "frame").map((el) => [el.id, el]));
  const shapes = live.map(shapeOf);
  const cut = live.map((el, i) => {
    const f = frames.get(el.frameId as string);
    const s = shapes[i];
    if (slide && !f) return el.id !== slide.id; // solto por cima do slide: a imagem é do tamanho dele
    return !!f && (s.x1 < f.x || s.y1 < f.y || s.x2 > f.x + f.width || s.y2 > f.y + f.height);
  });
  let [x1, y1, x2, y2] = [Infinity, Infinity, -Infinity, -Infinity];
  live.forEach((_, i) => {
    if (cut[i]) return;
    const s = shapes[i];
    [x1, y1, x2, y2] = [Math.min(x1, s.x1, s.x2), Math.min(y1, s.y1, s.y2), Math.max(x2, s.x1, s.x2), Math.max(y2, s.y1, s.y2)];
  });
  const [w, h] = [x2 - x1 + 2 * PADDING, y2 - y1 + 2 * PADDING];
  // Fora de qualquer escala, ou não é número.
  if (!(w <= MAX_SIDE && h <= MAX_SIDE)) return true;
  const page = w * h;
  const across = Math.hypot(w, h);
  let total = 0;
  live.forEach((el, i) => {
    total += ONE;
    if (el.type === "text") {
      if (typeof el.text === "string") total += LETTER * el.text.length;
      return;
    }
    const s = shapes[i];
    const [width, height] = [Math.abs(s.x2 - s.x1), Math.abs(s.y2 - s.y1)];
    const area = Math.min((width * height) / page, 1);
    const stroke = number(el.strokeWidth, 1);
    const thick = (stroke > 0 ? stroke : 1) * (el.type === "freedraw" ? FREE_SCALE : 1);
    total += (LENGTH * s.long) / across + (PAINT * s.long * thick) / page;
    if (el.strokeStyle === "dashed") total += (DASH * s.long) / (11 + 2 * thick);
    if (el.strokeStyle === "dotted") total += (DOT * s.long) / (4 + thick);
    const filled = typeof el.backgroundColor === "string" && el.backgroundColor !== "" && el.backgroundColor !== "transparent";
    if (filled || el.type === "image") total += PAINT * area;
    const ways = !filled ? 0 : el.fillStyle === "cross-hatch" ? 2 : el.fillStyle === "hachure" || el.fillStyle === "zigzag" ? 1 : 0;
    if (ways) total += (LENGTH * ways * Math.min(width * height, page)) / Math.max(4 * thick, 4, Math.max(width, height) / 200) / across;
    if (number(el.opacity, 100) < 100) total += LAYER * area;
    if (cut[i]) total += LAYER * area;
  });
  // Escrito assim para que o que não é número conte como pesado.
  return !(total <= MAX_WEIGHT);
};
