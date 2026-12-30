// Estilo do time (#24): a paleta nomeada e os padrões do workspace, sobre o sistema de estilos da #18.
// Sem imports de runtime além dos módulos do DSL: os testes rodam isto direto no Node.

import { CONTRAST_COLORS, PAPER, ROLE_COLORS } from "./colors.ts";
import type { Diagram, PaletteName, Role } from "./model.ts";
import type { ResolvedStyle } from "./restyle.ts";

export const ROLES: readonly Role[] = ["externo", "servico", "seguranca", "dados", "mensageria", "destaque", "pessoa", "ia"];

export interface PaletteColor {
  name: string;
  stroke: string;
  soft: string;
}

/** O que o servidor guarda (`GET /api/team-style`): paleta por papel e os padrões de forma e conector. */
export interface TeamStyle extends ResolvedStyle {
  name: string;
  palette: Record<Role, PaletteColor>;
}

const NAMES: Record<Role, string> = { externo: "Externo", servico: "Serviço", seguranca: "Segurança", dados: "Dados", mensageria: "Mensageria", destaque: "Destaque", pessoa: "Pessoa", ia: "IA" };

/** "Padrão do Draw": o desenho de `docs/design/draw-v1`, igual ao que o servidor devolve sem nada salvo. */
export const OUTE_STYLE: TeamStyle = {
  name: "Padrão do Draw",
  palette: Object.fromEntries(ROLES.map((r) => [r, { name: NAMES[r], stroke: ROLE_COLORS[r].stroke, soft: ROLE_COLORS[r].soft }])) as Record<Role, PaletteColor>,
  color: "pastel",
  finish: "clean",
  font: "inter",
  connector: "elbow",
  text: "s",
};

/** A paleta embutida "Alto contraste" (#425), no formato do estilo do time. */
export const CONTRAST_PALETTE: Record<Role, PaletteColor> = Object.fromEntries(
  ROLES.map((r) => [r, { name: NAMES[r], stroke: CONTRAST_COLORS[r].stroke, soft: CONTRAST_COLORS[r].soft }]),
) as Record<Role, PaletteColor>;

/** A paleta que o desenho escolheu; sem escolha (ou com um nome que esta versão não conhece), a do time. */
export const paletteOf = (name: PaletteName | undefined): Record<Role, PaletteColor> =>
  name === "oute" ? OUTE_STYLE.palette : name === "contraste" ? CONTRAST_PALETTE : teamStyle().palette;

const OUTE_INK = Object.fromEntries(ROLES.map((r) => [r, ROLE_COLORS[r].ink])) as Record<Role, string>;

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const luminance = (hex: string) => {
  const [r, g, b] = rgb(hex).map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
export const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};
const darken = (hex: string, by: number) =>
  `#${rgb(hex)
    .map((v) => Math.round(v * (1 - by)).toString(16).padStart(2, "0"))
    .join("")}`;

/** O tom do traço escurecido até dar AA (4,5:1) sobre o papel e sobre o suave: é a cor do texto do papel. */
export const inkFor = (stroke: string, soft: string, paper: string): string => {
  let ink = stroke;
  for (let step = 0; step < 20 && (contrast(ink, soft) < 4.5 || contrast(ink, paper) < 4.5); step++) ink = darken(ink, 0.08);
  return ink;
};

const HEX = /^#[0-9a-f]{6}$/;

/** Pinta o que o compilador e o repintor leem. Cor que não é #rrggbb fica como estava. */
export const applyPalette = (palette: Partial<Record<Role, PaletteColor>>) => {
  for (const role of ROLES) {
    const c = palette[role];
    if (!c || !HEX.test(c.stroke) || !HEX.test(c.soft)) continue;
    const same = c.stroke === OUTE_STYLE.palette[role].stroke && c.soft === OUTE_STYLE.palette[role].soft;
    // O Alto contraste já traz o tom do texto: o traço, que dá 7:1 sobre o papel.
    const high = c.stroke === CONTRAST_COLORS[role].stroke && c.soft === CONTRAST_COLORS[role].soft;
    ROLE_COLORS[role] = { stroke: c.stroke, soft: c.soft, ink: same ? OUTE_INK[role] : high ? CONTRAST_COLORS[role].ink : inkFor(c.stroke, c.soft, PAPER) };
  }
};

let active: TeamStyle = OUTE_STYLE;
let source: (() => Promise<TeamStyle>) | undefined;
let loading: Promise<void> | undefined;

/** O estilo do time em vigor neste navegador. */
export const teamStyle = (): TeamStyle => active;

/** Passa a valer: a paleta pinta, e os padrões completam o que um diagrama novo não diz. */
export const applyTeamStyle = (style: TeamStyle) => {
  active = style;
  applyPalette(style.palette);
};

/** Roda `draw`, que não pode ser assíncrona, com outro estilo de time em vigor. */
export const inTeamStyle = <T>(style: TeamStyle, draw: () => T): T => {
  const was = active;
  applyTeamStyle(style);
  try {
    return draw();
  } finally {
    applyTeamStyle(was);
  }
};

/** De onde vem o estilo do time (o navegador aponta para a API; os testes, para nada). */
export const setTeamStyleSource = (fn: (() => Promise<TeamStyle>) | undefined) => {
  source = fn;
  loading = undefined;
};

/**
 * Espera o estilo do time chegar, uma vez. Falhar não trava nada: vale o que estava (o "Padrão do Draw"
 * no começo) e a próxima chamada tenta de novo.
 */
export const ensureTeamStyle = (): Promise<void> => {
  if (!source) return Promise.resolve();
  loading ??= source().then(applyTeamStyle, () => {
    loading = undefined;
  });
  return loading;
};

/** Os padrões do time que diferem do "Padrão do Draw": só estes entram num diagrama que não os escreveu. */
export const teamDefaults = (): Partial<ResolvedStyle> => {
  const out: Partial<Record<keyof ResolvedStyle, string>> = {};
  for (const key of ["color", "finish", "font", "connector", "text"] as const) if (active[key] !== OUTE_STYLE[key]) out[key] = active[key];
  return out as Partial<ResolvedStyle>;
};

/** O diagrama com os padrões do time nas chaves de estilo que o código não escreveu. */
export const withTeamDefaults = (d: Diagram): Diagram => {
  const defaults = teamDefaults();
  return Object.keys(defaults).length ? { ...d, style: { ...defaults, ...d.style } } : d;
};

/** Os cinco padrões de um estilo, como o painel e o repintor os pedem. */
export const aspectsOf = (s: ResolvedStyle): ResolvedStyle => ({ color: s.color, finish: s.finish, font: s.font, connector: s.connector, text: s.text });
