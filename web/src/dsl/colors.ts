// Cores que o desenho grava (as do papel claro; o canvas as converte no tema escuro). São as de
// `editor/style.ts`, repetidas aqui porque o compilador roda nos testes sem o editor.

import type { Role } from "./model.ts";

export const ROLE_COLORS: Record<Role, { stroke: string; soft: string }> = {
  externo: { stroke: "#69625d", soft: "#f1eeeb" },
  servico: { stroke: "#1f6cb0", soft: "#ddedff" },
  seguranca: { stroke: "#c13c36", soft: "#ffe7e4" },
  dados: { stroke: "#267b4c", soft: "#daf3e1" },
  mensageria: { stroke: "#b17000", soft: "#fdecd1" },
  destaque: { stroke: "#b76c84", soft: "#f4c9d4" },
};

export const INK = "#1c1917";
export const PAPER = "#fbfaf8";
export const MUTED = "#69625d";
