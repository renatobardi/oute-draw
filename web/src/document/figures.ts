// Figuras do documento: cada uma aponta para um slide ou para elementos do canvas e é desenhada de
// novo quando eles mudam. Aqui fica o que ela mostra e quando muda; sem DOM e sem o motor de canvas.
import { clipFramesFor, pickElements, type ExportArea } from "../editor/exportImage.ts";
import type { EngineElement, EngineFiles } from "../engine/types.ts";

export interface FigureRef {
  source: "slide" | "selection";
  /** O id do slide, ou os dos elementos escolhidos. */
  ids: string[];
}

/** Um slide sozinho na seleção vira figura de slide: acompanha o que entra nele depois. */
export const figureFor = (selected: readonly Pick<EngineElement, "id" | "type">[]): FigureRef =>
  selected.length === 1 && selected[0].type === "frame"
    ? { source: "slide", ids: [selected[0].id] }
    : { source: "selection", ids: selected.map((e) => e.id) };

export const areaOf = (ref: FigureRef): ExportArea =>
  ref.source === "slide" ? { kind: "slide", id: ref.ids[0] ?? "" } : { kind: "selection", ids: ref.ids };

/**
 * Caixa folgada: `x`/`y` de uma linha é o primeiro ponto e o giro não entra nas medidas, então o
 * elemento pode passar da própria caixa para qualquer lado. Sobrar só custa um desenho a mais.
 */
const mayTouch = (el: EngineElement, frame: EngineElement) => {
  const reach = Math.abs(el.width) + Math.abs(el.height) + 50;
  return el.x + reach > frame.x && el.x - reach < frame.x + frame.width && el.y + reach > frame.y && el.y - reach < frame.y + frame.height;
};

/** Os elementos que podem mudar a figura; vazio quando o slide ou a seleção não existe mais. */
export const figureElements = (elements: readonly EngineElement[], ref: FigureRef): EngineElement[] => {
  const picked = pickElements(elements, areaOf(ref));
  // O slide que só recorta a seleção também muda a figura.
  if (ref.source === "selection") return [...picked, ...clipFramesFor(elements, picked)];
  const frame = picked.find((e) => e.id === ref.ids[0] && e.type === "frame");
  return frame ? picked.filter((e) => e === frame || e.frameId === frame.id || mayTouch(e, frame)) : [];
};

/** Muda quando a figura precisa ser desenhada de novo; vazia quando não há o que desenhar. */
export const figureKey = (elements: readonly EngineElement[], files: EngineFiles, ref: FigureRef): string =>
  figureElements(elements, ref)
    .map((e) => `${e.id}:${e.version}:${e.versionNonce}${e.fileId && files[e.fileId] ? ":f" : ""}`)
    .join(",");
