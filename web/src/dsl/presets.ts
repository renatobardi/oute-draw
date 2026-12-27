// Estilos prontos (#423): nomes para boas combinações das cinco chaves. A paleta não entra aqui, salvo no
// "Alto contraste" (#425), que traz a sua: os outros deixam a do time, ou a do "Padrão do Draw" quando o
// desenho a escolheu.
import type { PaletteName } from "./model.ts";
import type { ResolvedStyle } from "./restyle.ts";

export interface StylePreset {
  id: string;
  name: string;
  style: ResolvedStyle;
  /** A paleta embutida que o estilo pede; sem ela, o estilo não mexe na paleta. */
  palette?: PaletteName;
}

export const STYLE_PRESETS: readonly StylePreset[] = [
  { id: "padrao", name: "Padrão", style: { color: "pastel", finish: "clean", font: "inter", connector: "elbow", text: "s" } },
  { id: "apresentacao", name: "Apresentação", style: { color: "strong", finish: "clean", font: "inter", connector: "elbow", text: "l" } },
  { id: "quadro-branco", name: "Quadro branco", style: { color: "outline", finish: "sketch", font: "handwritten", connector: "straight", text: "m" } },
  { id: "anotacao", name: "Anotação", style: { color: "pastel", finish: "sketch", font: "handwritten", connector: "arc", text: "l" } },
  { id: "documento", name: "Documento", style: { color: "outline", finish: "clean", font: "inter", connector: "elbow", text: "m" } },
  { id: "alto-contraste", name: "Alto contraste", style: { color: "pastel", finish: "clean", font: "inter", connector: "elbow", text: "m" }, palette: "contraste" },
];
