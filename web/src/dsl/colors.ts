// Cores que o desenho grava (as do papel claro; o canvas as converte no tema escuro). Esta é a única
// lista em hex: o editor, os modelos e a exportação leem daqui. `ui/tokens.test.ts` compara cada valor
// com o token de `ui/theme.css` e de `ui/tokens/colors.css`, e falha quando os dois se afastam.

import type { Role } from "./model.ts";

/**
 * `stroke` é o traço do papel (bordas e ícones); `soft`, o preenchimento suave; `ink`, o mesmo
 * tom escurecido quando preciso para texto: AA (4,5:1) sobre o papel e com o papel por cima.
 */
export const ROLE_COLORS: Record<Role, { stroke: string; soft: string; ink: string }> = {
  externo: { stroke: "#69625d", soft: "#f1eeeb", ink: "#69625d" },
  servico: { stroke: "#1f6cb0", soft: "#ddedff", ink: "#1f6cb0" },
  seguranca: { stroke: "#c13c36", soft: "#ffe7e4", ink: "#b5322d" },
  dados: { stroke: "#267b4c", soft: "#daf3e1", ink: "#22704a" },
  mensageria: { stroke: "#b17000", soft: "#fdecd1", ink: "#855400" },
  destaque: { stroke: "#b76c84", soft: "#f4c9d4", ink: "#8f4c64" },
  pessoa: { stroke: "#7a4fb5", soft: "#eee6f8", ink: "#7a4fb5" },
  ia: { stroke: "#09707a", soft: "#d9f0f2", ink: "#09707a" },
};

/** `--primary` do tema claro: a tinta do texto e das linhas. */
export const INK = "#1c1917";
/** `--canvas-background` do tema claro. */
export const PAPER = "#fbfaf8";
/** Conector: a tinta a 55% (docs/design/draw-v1, seção 5). */
export const CONNECTOR = `${INK}8c`;
/** O que a exportação pinta fora do desenho, por fundo: papel, texto do rodapé e linha. */
export const EXPORT_LOOK = {
  light: { paper: PAPER, text: "#79716b", line: INK },
  dark: { paper: "#131110", text: "#a6a09b", line: "#fafaf9" },
} as const;
/** `--presence-blue` e `--presence-sakura`, para quem só aceita hex (o cursor do documento). */
/** Traço da moldura do slide: o `--muted-foreground` do tema claro. */
export const SLIDE_FRAME = "#78716c";
export const PRESENCE_HEX = ["#0f68a2", "#a93b65"] as const;
export const MUTED = "#69625d";
/** Legenda do nó: mais escura que `MUTED`, para dar AA também sobre fundo de grupo e suave. */
export const CAPTION = "#5f5853";

/**
 * Paleta "Alto contraste" (#425). Traço escuro e preenchimento claro, medidos no papel claro: texto ≥ 7:1 e
 * traço ≥ 4,5:1 contra o papel e contra o preenchimento (`contrast.test.ts` confere, nos dois temas). `ink`
 * é o traço, que já dá 7:1 sobre o papel. Os preenchimentos de hachura e de cruzado são um tom médio, para a
 * trama aparecer sem tirar o 7:1 do texto por cima.
 */
export const CONTRAST_COLORS: Record<Role, { stroke: string; soft: string; ink: string }> = {
  externo: { stroke: "#3d3a37", soft: "#f0eeec", ink: "#3d3a37" },
  servico: { stroke: "#00396b", soft: "#cfe2f4", ink: "#00396b" },
  dados: { stroke: "#004d33", soft: "#c6e8d8", ink: "#004d33" },
  seguranca: { stroke: "#7a1800", soft: "#eab3a2", ink: "#7a1800" },
  mensageria: { stroke: "#5c3800", soft: "#e6bd72", ink: "#5c3800" },
  destaque: { stroke: "#6e1f55", soft: "#e5b6d6", ink: "#6e1f55" },
  pessoa: { stroke: "#4a2a80", soft: "#d6c6ee", ink: "#4a2a80" },
  ia: { stroke: "#00505a", soft: "#b9e0e4", ink: "#00505a" },
};

/** O par escuro de cada cor acima, para o tema escuro (a conta de inversão não dá 7:1 sobre o tom médio). */
export const CONTRAST_DARK_COLORS: Record<Role, { stroke: string; soft: string }> = {
  externo: { stroke: "#c4c0bc", soft: "#2a2826" },
  servico: { stroke: "#9acbf6", soft: "#1c2a38" },
  dados: { stroke: "#88cab4", soft: "#16302a" },
  seguranca: { stroke: "#ffae95", soft: "#3d2a25" },
  mensageria: { stroke: "#e5b878", soft: "#3a3022" },
  destaque: { stroke: "#f3afdd", soft: "#3b2833" },
  pessoa: { stroke: "#d9c4f5", soft: "#2a2038" },
  ia: { stroke: "#8fdce4", soft: "#13303a" },
};

/**
 * Como cada papel se distingue sem cor: o traço e a trama do preenchimento. Nenhum par se repete, então
 * um papel se reconhece em tons de cinza e por quem não vê a cor.
 */
export const CONTRAST_PATTERNS: Record<Role, { strokeStyle: "solid" | "dashed" | "dotted"; fillStyle: "solid" | "hachure" | "cross-hatch" }> = {
  externo: { strokeStyle: "solid", fillStyle: "solid" },
  servico: { strokeStyle: "dashed", fillStyle: "solid" },
  dados: { strokeStyle: "dotted", fillStyle: "solid" },
  seguranca: { strokeStyle: "solid", fillStyle: "hachure" },
  mensageria: { strokeStyle: "dashed", fillStyle: "cross-hatch" },
  destaque: { strokeStyle: "dotted", fillStyle: "hachure" },
  pessoa: { strokeStyle: "solid", fillStyle: "cross-hatch" },
  ia: { strokeStyle: "dashed", fillStyle: "hachure" },
};

/** Espessura do traço de nó e de grupo no Alto contraste, e a da seta (o ponteado fino some). */
export const CONTRAST_WIDTH = 2;
export const CONTRAST_ARROW_WIDTH = 1.5;

/**
 * Escurece um `#rrggbb` (ou `#rrggbbaa`, que mantém a transparência) em direção ao preto: é como as laterais do bloco da
 * vista isométrica (#447) saem do preenchimento do papel, com a paleta embutida ou a do time. Outro formato volta igual.
 */
export const shade = (color: string, amount: number): string => {
  const m = /^#([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(color);
  if (!m || !Number.isFinite(amount)) return color;
  const n = parseInt(m[1], 16);
  const channel = (shift: number) =>
    Math.round(((n >> shift) & 255) * (1 - amount))
      .toString(16)
      .padStart(2, "0");
  return `#${channel(16)}${channel(8)}${channel(0)}${m[2] ?? ""}`;
};

/** Quanto cada lateral escurece, e o corpo do cilindro: a da esquerda é a mais à sombra. */
export const SIDE_SHADE = { left: 0.22, right: 0.11, body: 0.14 } as const;
