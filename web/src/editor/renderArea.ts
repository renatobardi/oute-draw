// Uma área do desenho como SVG, pronta para ver ou gravar: a janela de exportar e as figuras do
// documento usam a mesma.
import { elementBounds, exportSvg, type EngineAppState, type EngineElement, type EngineFiles } from "../engine";
import { withPngMetadata } from "../engine/brand";
import { flowSvg } from "../motion/svg";
import type { Point } from "../motion/order";
import { clipFramesFor, composeSvg, ExportTooLargeError, FRAME_NAME_HEIGHT, paddingFor, pickElements, viewBoxFor, visibleBox, type Composed, type ExportArea, type ExportBackground, type ExportFooter } from "./exportImage";

export interface AreaSource {
  elements: readonly EngineElement[];
  appState: EngineAppState;
  files: EngineFiles;
}

export const renderArea = async (
  source: AreaSource,
  area: ExportArea,
  /** `flow` põe os pontos do fluxo animado por cima (#385); só faz sentido num SVG que vai ser visto como SVG. */
  look: { margin: boolean; background: ExportBackground; footer: ExportFooter | null; flow?: boolean },
): Promise<Composed> => {
  const frame = area.kind === "slide" ? source.elements.find((e) => e.id === area.id) : null;
  const padding = paddingFor(area, look.margin);
  const picked = pickElements<EngineElement>(source.elements, area);
  // No quadro inteiro os slides já vão junto; na seleção, o que ficou de fora ainda recorta.
  const clipFrames = area.kind === "selection" ? clipFramesFor(source.elements, picked) : [];
  const svg = await exportSvg({
    elements: picked,
    clipFrames,
    // As cores do tema escuro são convertidas na composição.
    appState: { ...source.appState, exportBackground: false, exportWithDarkMode: false },
    files: source.files,
    exportPadding: padding.engine,
    exportingFrame: frame,
  });
  if (clipFrames.length) cropToVisible(svg, source, picked, clipFrames, padding.engine);
  const width = Number(svg.getAttribute("width"));
  const height = Number(svg.getAttribute("height"));
  if (area.kind !== "slide") svg.setAttribute("overflow", "visible");
  let content = new XMLSerializer().serializeToString(svg);
  if (look.flow) {
    const frames = [...picked, ...clipFrames].filter((e) => e.type === "frame");
    const dots = flowSvg(picked, frame ? [-frame.x, -frame.y] : shiftOf(svg, picked, frames, padding.engine), frame);
    content = content.replace(/<\/svg>$/, () => `${dots}</svg>`);
  }
  return composeSvg({
    content,
    width,
    height,
    padding: padding.compose,
    background: look.background,
    footer: look.footer,
  });
};

/**
 * O deslocamento da cena para o SVG do motor: o que ele grava no recorte de um slide, ou, sem slide, o canto do que saiu
 * mais a margem.
 */
const shiftOf = (svg: SVGSVGElement, picked: readonly EngineElement[], frames: readonly EngineElement[], padding: number): Point => {
  for (const frame of frames) {
    const transform = [...svg.querySelectorAll("clipPath")].find((c) => c.id === frame.id)?.firstElementChild?.getAttribute("transform") ?? "";
    const view = viewBoxFor([0, 0, 0, 0], transform, frame, 0);
    if (view) return [view.x, view.y];
  }
  let [x, y] = [Infinity, Infinity];
  for (const el of picked) {
    const [x1, y1] = elementBounds(el);
    [x, y] = [Math.min(x, x1), Math.min(y, y1)];
  }
  return [padding - x, padding - y];
};

/** O motor enquadra a seleção com os slides de recorte dentro: reenquadra no que se vê. */
const cropToVisible = (
  svg: SVGSVGElement,
  source: AreaSource,
  picked: readonly EngineElement[],
  clipFrames: readonly EngineElement[],
  padding: number,
): void => {
  const rendering = source.appState.frameRendering as { enabled: boolean; name: boolean } | undefined;
  const box = visibleBox(picked, clipFrames, elementBounds, rendering?.enabled && rendering.name ? FRAME_NAME_HEIGHT : 0);
  const [frame] = clipFrames;
  const transform = [...svg.querySelectorAll("clipPath")].find((c) => c.id === frame.id)?.firstElementChild?.getAttribute("transform");
  const view = box && viewBoxFor(box, transform ?? "", frame, padding);
  if (!view) return;
  svg.setAttribute("viewBox", `${view.x} ${view.y} ${view.width} ${view.height}`);
  svg.setAttribute("width", String(view.width));
  svg.setAttribute("height", String(view.height));
};

export const svgDataURL = (svg: string) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;

/** O SVG pronto como PNG no tamanho dele. */
export const rasterPng = async (image: Composed): Promise<Blob> => {
  const img = new Image();
  img.src = svgDataURL(image.svg);
  await img.decode();
  const canvas = document.createElement("canvas");
  canvas.width = image.width;
  canvas.height = image.height;
  const context = canvas.getContext("2d");
  if (!context) throw new ExportTooLargeError();
  context.drawImage(img, 0, 0, image.width, image.height);
  const png = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!png) throw new ExportTooLargeError();
  return new Blob([withPngMetadata(new Uint8Array(await png.arrayBuffer()))], { type: "image/png" });
};
