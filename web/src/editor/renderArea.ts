// Uma área do desenho como SVG, pronta para ver ou gravar: a janela de exportar e as figuras do
// documento usam a mesma.
import { exportSvg, type EngineAppState, type EngineElement, type EngineFiles } from "../engine";
import { composeSvg, paddingFor, pickElements, type Composed, type ExportArea, type ExportBackground, type ExportFooter } from "./exportImage";

export interface AreaSource {
  elements: readonly EngineElement[];
  appState: EngineAppState;
  files: EngineFiles;
}

export const renderArea = async (
  source: AreaSource,
  area: ExportArea,
  look: { margin: boolean; background: ExportBackground; footer: ExportFooter | null },
): Promise<Composed> => {
  const frame = area.kind === "slide" ? source.elements.find((e) => e.id === area.id) : null;
  const padding = paddingFor(area, look.margin);
  const svg = await exportSvg({
    elements: pickElements<EngineElement>(source.elements, area),
    // As cores do tema escuro são convertidas na composição.
    appState: { ...source.appState, exportBackground: false, exportWithDarkMode: false },
    files: source.files,
    exportPadding: padding.engine,
    exportingFrame: frame,
  });
  const width = Number(svg.getAttribute("width"));
  const height = Number(svg.getAttribute("height"));
  if (area.kind !== "slide") svg.setAttribute("overflow", "visible");
  return composeSvg({
    content: new XMLSerializer().serializeToString(svg),
    width,
    height,
    padding: padding.compose,
    background: look.background,
    footer: look.footer,
  });
};

export const svgDataURL = (svg: string) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
