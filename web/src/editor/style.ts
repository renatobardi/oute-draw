// Papéis, cores e tamanhos do editor (docs/design/draw-v1, seções 3 a 5). Cores em hex:
// a biblioteca de desenho guarda e exporta hex, então as conversões de oklch já estão feitas.
import type { EngineElement, EngineStyle } from "../engine";

export type Theme = "light" | "dark";
export type Role = "externo" | "servico" | "seguranca" | "dados" | "mensageria" | "destaque";

interface RoleColors {
  id: Role;
  label: string;
  stroke: Record<Theme, string>;
  soft: Record<Theme, string>;
}

export const ROLES: RoleColors[] = [
  { id: "externo", label: "Externo", stroke: { light: "#69625d", dark: "#aaa39d" }, soft: { light: "#f1eeeb", dark: "#312d2a" } },
  { id: "servico", label: "Serviço", stroke: { light: "#1f6cb0", dark: "#73b0ee" }, soft: { light: "#ddedff", dark: "#192f46" } },
  { id: "seguranca", label: "Segurança", stroke: { light: "#c13c36", dark: "#f2897e" }, soft: { light: "#ffe7e4", dark: "#4a231f" } },
  { id: "dados", label: "Dados", stroke: { light: "#267b4c", dark: "#75be8f" }, soft: { light: "#daf3e1", dark: "#173523" } },
  { id: "mensageria", label: "Mensageria", stroke: { light: "#b17000", dark: "#e1ad63" }, soft: { light: "#fdecd1", dark: "#422f13" } },
  { id: "destaque", label: "Destaque", stroke: { light: "#b76c84", dark: "#f4c9d4" }, soft: { light: "#f4c9d4", dark: "#4d2d37" } },
];

/** Papel guardado no elemento (customData.role). */
export const roleOf = (el: EngineElement): Role | null => {
  const r = el.customData?.role;
  return ROLES.some((x) => x.id === r) ? (r as Role) : null;
};

/** Estilo que um papel aplica: traço e preenchimento suave, no tema dado. */
export const roleStyle = (role: Role, theme: Theme): EngineStyle => {
  const r = ROLES.find((x) => x.id === role)!;
  return { strokeColor: r.stroke[theme], backgroundColor: r.soft[theme], customData: { role } };
};

export const INK: Record<Theme, string> = { light: "#1c1917", dark: "#fafaf9" };
export const PAPER: Record<Theme, string> = { light: "#fbfaf8", dark: "#131110" };

/** Traço livre: tinta, e as cores fortes dos papéis. */
export const STROKE_SWATCHES = (theme: Theme) => [
  { label: "Tinta", color: INK[theme] },
  { label: "Vermelho", color: ROLES[2].stroke[theme] },
  { label: "Verde", color: ROLES[3].stroke[theme] },
  { label: "Azul", color: ROLES[1].stroke[theme] },
  { label: "Laranja", color: ROLES[4].stroke[theme] },
];

/** Fundo livre: a cor de papel de cada família, mais branco. */
export const FILL_SWATCHES = (theme: Theme) => [
  { label: "Branco", color: theme === "light" ? "#ffffff" : "#1f1c19" },
  { label: "Rosa", color: ROLES[5].soft[theme] },
  { label: "Verde", color: ROLES[3].soft[theme] },
  { label: "Azul", color: ROLES[1].soft[theme] },
  { label: "Amarelo", color: ROLES[4].soft[theme] },
];

export const FILL_STYLES = [
  { id: "hachure", label: "Hachura" },
  { id: "cross-hatch", label: "Cruzado" },
  { id: "solid", label: "Sólido" },
] as const;

export const STROKE_WIDTHS = [
  { id: 1, label: "Fino" },
  { id: 2, label: "Médio" },
  { id: 4, label: "Grosso" },
] as const;

export const STROKE_STYLES = [
  { id: "solid", label: "Sólido" },
  { id: "dashed", label: "Tracejado" },
  { id: "dotted", label: "Pontos" },
] as const;

export const RADIUS_SHAPE = { id: "round", label: "Arredondadas" } as const;

/** Atalhos mostrados na ajuda do editor. Os de mercado (Ctrl/Cmd) são os da biblioteca. */
export const SHORTCUTS: { group: string; items: [string, string][] }[] = [
  {
    group: "Ferramentas",
    items: [
      ["V", "Seleção"],
      ["H", "Mão (mover a tela)"],
      ["R", "Retângulo"],
      ["D", "Losango"],
      ["O", "Elipse"],
      ["A", "Seta"],
      ["L", "Linha"],
      ["P", "Traço livre"],
      ["T", "Texto"],
      ["E", "Borracha"],
      ["F", "Slide"],
    ],
  },
  {
    group: "Edição",
    items: [
      ["Ctrl/⌘ Z", "Desfazer"],
      ["Ctrl/⌘ Shift Z", "Refazer"],
      ["Ctrl/⌘ C / V", "Copiar e colar"],
      ["Ctrl/⌘ D", "Duplicar"],
      ["Ctrl/⌘ A", "Selecionar tudo"],
      ["Ctrl/⌘ G", "Agrupar"],
      ["Delete", "Excluir"],
    ],
  },
  {
    group: "Camadas e vista",
    items: [
      ["Ctrl/⌘ ]", "Trazer para frente"],
      ["Ctrl/⌘ [", "Enviar para trás"],
      ["Ctrl/⌘ +  /  −", "Aproximar / afastar"],
      ["Shift 0", "Zoom 100%"],
      ["Shift 1", "Caber na tela"],
    ],
  },
  {
    group: "Apresentação",
    items: [
      ["→ / Espaço", "Próximo slide"],
      ["←", "Slide anterior"],
      ["Esc", "Sair"],
    ],
  },
];
