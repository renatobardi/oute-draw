// De onde sai o pulso (#385) e por que a animação não liga. Puro.
import { flowOrder, MAX_ARROWS, pulseOrder, tooMuch, type FlowElement, type Point } from "./order.ts";

import { onSlide, type Slide } from "./path.ts";
import { tooHeavy } from "./weight.ts";

/** Quantos elementos, no máximo, são tentados: um ponto do papel pode estar sob muitas formas. */
const TRIES = 12;

const holds = (el: FlowElement, [x, y]: Point) => {
  // O ponto é levado para o lado da forma sem giro.
  const angle = typeof el.angle === "number" ? -el.angle : 0;
  const [cx, cy] = [el.x + el.width / 2, el.y + el.height / 2];
  const [dx, dy] = [x - cx, y - cy];
  const [px, py] = [dx * Math.cos(angle) - dy * Math.sin(angle), dx * Math.sin(angle) + dy * Math.cos(angle)];
  return Math.abs(px) <= el.width / 2 && Math.abs(py) <= el.height / 2;
};

/** Os nós sob um ponto da cena, do menor para o maior: o de dentro vale antes do grupo que o contém. */
export const nodesAt = (elements: readonly FlowElement[], at: Point): string[] =>
  elements
    .filter((el) => !el.isDeleted && !["arrow", "line", "freedraw", "frame"].includes(el.type) && holds(el, at))
    .sort((a, b) => a.width * a.height - b.width * b.height)
    .map((el) => el.id);

/** O primeiro de `ids` de onde sai uma seta, ou `null`. */
export const pulseStart = (elements: readonly FlowElement[], ids: readonly string[]): string | null =>
  tooMuch(elements) ? null : (ids.slice(0, TRIES).find((id) => pulseOrder(elements, id).legs.length > 0) ?? null);

/** Por que o desenho não anima, para dizer a quem pediu; vazio quando anima. */
export const flowRefusal = (elements: readonly FlowElement[]): string => {
  if (tooMuch(elements)) return `Este desenho tem setas demais para animar. O limite é de ${MAX_ARROWS.toLocaleString("pt-BR")} setas.`;
  return flowOrder(elements).legs.length ? "" : "Não há setas para animar.";
};

/** O mesmo para o arquivo exportado, que ainda é repintado inteiro a cada quadro por quem o abre. */
export const exportRefusal = (elements: readonly FlowElement[], slide: Slide | null): string =>
  flowRefusal(slide ? onSlide(elements, slide) : elements) || (tooHeavy(elements, slide) ? "Este desenho é pesado demais para sair animado." : "");
