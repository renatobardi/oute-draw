// O fluxo animado dentro do SVG exportado (#385): só marcação declarativa (SMIL), sem script nem endereço. Do desenho
// entram números, já formatados aqui; nenhum id, texto ou link dele. O servidor escreve o mesmo em `internal/render/motion.go`.
import { PAPER, ROLE_COLORS } from "../dsl/colors.ts";
import { flowOrder, tooMuch, type FlowElement, type Point } from "./order.ts";
import { tooHeavy } from "./weight.ts";
import { lengthMs, onSlide, PAUSE_MS, planOf, type Slide } from "./path.ts";

const MAX = 1e9;
const n = (v: number) => (Number.isFinite(v) ? String(Math.round(Math.min(MAX, Math.max(-MAX, v)) * 100) / 100) : "0");

/** Quem pede menos movimento ao sistema vê a imagem parada. */
const CALM = "<style>@media (prefers-reduced-motion:reduce){.fluxo{display:none}}</style>";

/** O mesmo SVG com os pontos escondidos: a prévia de quem pede menos movimento. */
export const calmSvg = (svg: string) => svg.replace('<g class="fluxo"', '<g class="fluxo" display="none"');

/**
 * Os pontos que andam pelas setas, para pôr no fim do SVG. `shift` leva a cena para as coordenadas do SVG; com `slide`, só o
 * que ele mostra. Vazio quando não há seta, ou quando há demais para animar.
 */
export const flowSvg = (elements: readonly FlowElement[], shift: Point, slide: Slide | null = null): string => {
  const shown = slide ? onSlide(elements, slide) : elements;
  if (tooMuch(shown) || tooHeavy(elements, slide)) return "";
  const order = flowOrder(shown);
  if (!order.legs.length) return "";
  const plan = planOf(order, shown);
  const round = lengthMs(plan) + PAUSE_MS;
  const at = (ms: number) => String(Math.round((ms / round) * 1e5) / 1e5);
  const loop = `dur="${(round / 1000).toFixed(3)}s" repeatCount="indefinite"`;
  const defs: string[] = [];
  const clips = new Map<string, string>();
  const clip = (s: Slide | null) => {
    if (!s) return "";
    if (!clips.has(s.id)) {
      clips.set(s.id, `fluxo-${clips.size}`);
      defs.push(`<clipPath id="${clips.get(s.id)}"><rect x="${n(s.x)}" y="${n(s.y)}" width="${n(s.width)}" height="${n(s.height)}"/></clipPath>`);
    }
    return ` clip-path="url(#${clips.get(s.id)})"`;
  };
  const dots = plan.steps.flatMap((tracks, step) => {
    const [start, end] = [at(step * plan.stepMs), at((step + 1) * plan.stepMs)];
    const seen = step === 0 ? `values="1;0" keyTimes="0;${end}"` : `values="0;1;0" keyTimes="0;${start};${end}"`;
    return tracks.map((track) => {
      const d = track.points.map(([x, y], i) => `${i ? "L" : "M"}${n(x)} ${n(y)}`).join("");
      return (
        `<g${clip(track.slide)}><circle r="6" opacity="0">` +
        `<animateMotion ${loop} calcMode="linear" keyPoints="${track.back ? "1;1;0;0" : "0;0;1;1"}" keyTimes="0;${start};${end};1" path="${d}"/>` +
        `<animate attributeName="opacity" ${loop} calcMode="discrete" ${seen}/></circle></g>`
      );
    });
  });
  return `${CALM}<g class="fluxo" transform="translate(${n(shift[0])} ${n(shift[1])})" fill="${ROLE_COLORS.destaque.stroke}" stroke="${PAPER}" stroke-width="1.5">${defs.join("")}${dots.join("")}</g>`;
};
