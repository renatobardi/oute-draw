// Quanto custa repintar a imagem inteira (#385). Um navegador que anima qualquer coisa num `<img>` repinta tudo a cada quadro: o
// que a imagem parada cobra uma vez, a animada cobra muitas vezes por segundo. Um desenho pesado demais sai parado. Os pesos são
// milissegundos medidos com `scripts/browser-check/fluxo-animado-pesado.mjs`, sem placa de vídeo, quase todos arredondados para cima; o servidor usa os mesmos
// (`tooHeavy` em `internal/render/motion.go`), e os dois conferem com `internal/render/testdata/peso-do-fluxo.json`.
import type { FlowElement } from "./order.ts";
import type { Slide } from "./path.ts";

const MAX_WEIGHT = 60;
const ONE = 0.006; // qualquer elemento
const POINT = 0.0045; // cada ponto de linha, traço livre ou seta
const LENGTH = 0.1; // um traço do comprimento da diagonal da tela
const HATCH = 0.02; // o mesmo, da trama de um preenchimento
const PAINT = 2; // um preenchimento do tamanho da tela
const LAYER = 2; // o que é translúcido, ou recortado pelo slide
const DASH = 0.0025; // cada traço do tracejado
const DOT = 0.01; // cada ponto do pontilhado
const LETTER = 0.0005; // cada letra
const GLYPH = 0.025; // cada letra diferente, a 16 px: o navegador só guarda desenhadas até certo número
const FIGURE = 30; // um emoji do tamanho da tela, escalado de novo a cada quadro
/** Acima deste tamanho a letra é um contorno. */
const KEPT_GLYPH = 256;
/** A maior largura da imagem que se conta como à vista de uma vez. */
const MAX_SHOWN = 1600;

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
  points: number;
}

const shapeOf = (el: FlowElement): Shape => {
  if (!Array.isArray(el.points)) return { x1: el.x, y1: el.y, x2: el.x + el.width, y2: el.y + el.height, long: 2 * (Math.abs(el.width) + Math.abs(el.height)), points: 0 };
  let [x1, y1, x2, y2, long] = [Infinity, Infinity, -Infinity, -Infinity, 0];
  let last: readonly number[] | null = null;
  let points = 0;
  for (const p of el.points as unknown[]) {
    if (!Array.isArray(p) || p.length < 2) continue;
    const [x, y] = [el.x + (p[0] as number), el.y + (p[1] as number)];
    [x1, y1, x2, y2] = [Math.min(x1, x), Math.min(y1, y), Math.max(x2, x), Math.max(y2, y)];
    if (last) long += Math.hypot(x - last[0], y - last[1]);
    last = [x, y];
    points++;
  }
  return last ? { x1, y1, x2, y2, long, points } : { x1: el.x, y1: el.y, x2: el.x, y2: el.y, long: 0, points: 0 };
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
  // O que cabe na tela de uma vez. A imagem se ajusta à página pela largura, ou fica no tamanho dela: uma muito mais alta ou
  // mais larga que a tela mostra um pedaço, e não uma miniatura.
  const wide = Math.min(w, MAX_SHOWN);
  const tall = Math.min(h, wide);
  const page = wide * tall;
  const across = Math.hypot(wide, tall);
  const part = (area: number) => Math.min(area / page, 1);
  const glyphs = new Set<string>();
  let total = 0;
  live.forEach((el, i) => {
    total += ONE;
    const see = number(el.opacity, 100) < 100;
    if (el.type === "text") {
      if (typeof el.text !== "string") return;
      const size = number(el.fontSize, 0) > 0 ? (el.fontSize as number) : 16;
      const lead = number(el.lineHeight, 0) > 0 ? (el.lineHeight as number) : 1.25;
      let [letters, line, longest, lines, figure] = [0, 0, 0, 1, false];
      for (const letter of el.text) {
        letters++;
        if (letter === "\n") {
          [line, lines] = [0, lines + 1];
          continue;
        }
        longest = Math.max(longest, ++line);
        figure ||= letter.codePointAt(0)! >= 0x2000;
        const glyph = `${letter}|${size}|${el.fontFamily}|${el.angle}`;
        if (glyphs.has(glyph)) continue;
        glyphs.add(glyph);
        const kept = Math.min(size, KEPT_GLYPH) / 16;
        total += GLYPH * Math.max(1, (kept * kept) / 2);
      }
      const area = part(lines * size * lead * longest * size);
      total += LETTER * letters + PAINT * area + (see ? LAYER * area : 0) + (figure && size > 200 ? FIGURE * area : 0);
      return;
    }
    const s = shapes[i];
    const [width, height] = [Math.abs(s.x2 - s.x1), Math.abs(s.y2 - s.y1)];
    const area = part(width * height);
    const stroke = number(el.strokeWidth, 1);
    const thick = (stroke > 0 ? stroke : 1) * (el.type === "freedraw" ? FREE_SCALE : 1);
    total += POINT * s.points + (LENGTH * s.long) / across + (PAINT * (s.long + thick * (s.points + 4)) * thick) / page;
    if (el.strokeStyle === "dashed") total += (DASH * s.long) / (11 + 2 * thick);
    if (el.strokeStyle === "dotted") total += (DOT * s.long) / (4 + thick);
    const filled = typeof el.backgroundColor === "string" && el.backgroundColor !== "" && el.backgroundColor !== "transparent";
    if (filled || el.type === "image") total += PAINT * area;
    const ways = !filled ? 0 : el.fillStyle === "cross-hatch" ? 2 : el.fillStyle === "hachure" || el.fillStyle === "zigzag" ? 1 : 0;
    if (ways) total += (HATCH * ways * Math.min(width * height, page)) / Math.max(4 * thick, 4, Math.max(width, height) / 200) / across;
    const layer = part((width + thick) * (height + thick));
    if (see) total += LAYER * layer;
    if (cut[i]) total += LAYER * layer;
  });
  // Escrito assim para que o que não é número conte como pesado.
  return !(total <= MAX_WEIGHT);
};
