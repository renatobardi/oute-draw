// Papéis, cores e tamanhos do editor (docs/design/draw-v1, seções 3 a 5). Cores em hex:
// a biblioteca de desenho guarda e exporta hex, então as conversões de oklch já estão feitas.
// O que se salva é sempre a cor do papel claro; no tema escuro o canvas a converte ao pintar.
import type { EngineElement } from "../engine";

export type Theme = "light" | "dark";
export type Role = "externo" | "servico" | "seguranca" | "dados" | "mensageria" | "destaque";

interface RoleColors {
  id: Role;
  label: string;
  stroke: string;
  soft: string;
}

export const ROLES: RoleColors[] = [
  { id: "externo", label: "Externo", stroke: "#69625d", soft: "#f1eeeb" },
  { id: "servico", label: "Serviço", stroke: "#1f6cb0", soft: "#ddedff" },
  { id: "seguranca", label: "Segurança", stroke: "#c13c36", soft: "#ffe7e4" },
  { id: "dados", label: "Dados", stroke: "#267b4c", soft: "#daf3e1" },
  { id: "mensageria", label: "Mensageria", stroke: "#b17000", soft: "#fdecd1" },
  { id: "destaque", label: "Destaque", stroke: "#b76c84", soft: "#f4c9d4" },
];

/** Papel guardado no elemento (customData.role). */
export const roleOf = (el: EngineElement): Role | null => {
  const r = el.customData?.role;
  return ROLES.some((x) => x.id === r) ? (r as Role) : null;
};

export const INK = "#1c1917";
export const PAPER = "#fbfaf8";

/** Traço livre: tinta, e as cores fortes dos papéis. */
export const STROKE_SWATCHES = [
  { label: "Tinta", color: INK },
  { label: "Vermelho", color: ROLES[2].stroke },
  { label: "Verde", color: ROLES[3].stroke },
  { label: "Azul", color: ROLES[1].stroke },
  { label: "Laranja", color: ROLES[4].stroke },
];

/** Fundo livre: a cor de papel de cada família, mais branco. */
export const FILL_SWATCHES = [
  { label: "Branco", color: "#ffffff" },
  { label: "Rosa", color: ROLES[5].soft },
  { label: "Verde", color: ROLES[3].soft },
  { label: "Azul", color: ROLES[1].soft },
  { label: "Amarelo", color: ROLES[4].soft },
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

export const ARROWHEADS = [
  { id: "none", label: "Nenhuma" },
  { id: "arrow", label: "Aberta" },
  { id: "triangle", label: "Cheia" },
  { id: "bar", label: "Barra" },
  { id: "circle", label: "Círculo" },
];

/** Famílias do motor: Inter, a manuscrita própria (ver `engine-assets.mjs`) e a mono. */
export const FONT_FAMILIES = [
  { id: 6, label: "Inter" },
  { id: 5, label: "Manuscrita" },
  { id: 3, label: "Mono" },
] as const;

export const FONT_SIZES = [
  { id: 16, label: "P" },
  { id: 20, label: "M" },
  { id: 28, label: "G" },
  { id: 36, label: "GG" },
];

/** Atalhos mostrados na ajuda do editor. Os de mercado (Ctrl/Cmd) são os do motor de canvas. */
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
      ["K", "Laser"],
      ["Q", "Manter ferramenta ativa"],
      ["?", "Esta ajuda"],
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
      ["Ctrl/⌘ Shift G", "Desagrupar"],
      ["Ctrl/⌘ Shift L", "Travar e destravar"],
      ["Shift H / V", "Inverter"],
      ["Ctrl/⌘ Shift setas", "Alinhar"],
      ["Alt H / V", "Distribuir"],
      ["Ctrl/⌘ K", "Link do elemento"],
      ["Ctrl/⌘ S", "Salvar em arquivo"],
      ["Ctrl/⌘ Shift E", "Exportar imagem"],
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
