// Qual tela do link compartilhado mostrar. Sem React, para o teste rodar no Node.

export interface ShareInfo {
  mode: "view" | "edit";
  hasPassword: boolean;
}

export type LinkScreen = "loading" | "unavailable" | "error" | "password" | "name" | "drawing";

/**
 * O servidor responde 404 igual para link inválido, expirado, revogado e desenho na
 * lixeira: todos caem em "unavailable". Qualquer outra falha é "error", e vale tentar de novo.
 */
export function linkScreen(s: { info: ShareInfo | null; errorStatus: number | null; access: string; name: string }): LinkScreen {
  if (s.errorStatus !== null) return s.errorStatus === 404 ? "unavailable" : "error";
  if (!s.info) return "loading";
  if (s.info.hasPassword && !s.access) return "password";
  // Só quem pode mudar o desenho precisa de nome; quem só lê fica anônimo.
  if (s.info.mode === "edit" && !s.name) return "name";
  return "drawing";
}
