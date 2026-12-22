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
