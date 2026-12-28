// Papéis, cores e tamanhos do editor (docs/design/draw-v1, seções 3 a 5). As cores vêm de
// `dsl/colors.ts`, a única lista em hex. O que se salva é sempre a cor do papel claro; no tema
// escuro o canvas a converte ao pintar.
import { INK, PAPER, ROLE_COLORS } from "../dsl/colors.ts";
import type { EngineElement } from "../engine";

export type Theme = "light" | "dark";
export type Role = "externo" | "servico" | "seguranca" | "dados" | "mensageria" | "destaque" | "pessoa" | "ia";

interface RoleColors {
  id: Role;
  label: string;
  stroke: string;
  soft: string;
}

const LABELS: [Role, string][] = [
  ["externo", "Externo"],
  ["servico", "Serviço"],
  ["seguranca", "Segurança"],
  ["dados", "Dados"],
  ["mensageria", "Mensageria"],
  ["destaque", "Destaque"],
  ["pessoa", "Pessoa"],
  ["ia", "IA"],
];
export const ROLES: RoleColors[] = LABELS.map(([id, label]) => ({ id, label, stroke: ROLE_COLORS[id].stroke, soft: ROLE_COLORS[id].soft }));

/** Papel guardado no elemento (customData.role). */
export const roleOf = (el: EngineElement): Role | null => {
  const r = el.customData?.role;
  return ROLES.some((x) => x.id === r) ? (r as Role) : null;
};

export { INK, PAPER };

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
  // Pé de galinha (#440): quantos, numa relação entre tabelas.
  { id: "crowfoot_one", label: "Um" },
  { id: "circle_outline", label: "Zero ou um" },
  { id: "crowfoot_one_or_many", label: "Um ou muitos" },
  { id: "crowfoot_many", label: "Muitos" },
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
      ["H", "Mão (mover o papel)"],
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
      ["Ctrl/⌘ setas", "Próximo nó, já ligado (com um nó selecionado)"],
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
