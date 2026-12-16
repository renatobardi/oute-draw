// Cores que o desenho grava (as do papel claro; o canvas as converte no tema escuro). São as de
// `editor/style.ts`, repetidas aqui porque o compilador roda nos testes sem o editor.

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

export const INK = "#1c1917";
export const PAPER = "#fbfaf8";
export const MUTED = "#69625d";
/** Legenda do nó: mais escura que `MUTED`, para dar AA também sobre fundo de grupo e suave. */
export const CAPTION = "#5f5853";
