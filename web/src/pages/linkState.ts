// Qual tela do link compartilhado mostrar. Sem React, para o teste rodar no Node.

export interface ShareInfo {
  mode: "view" | "edit";
  hasPassword: boolean;
}

export type LinkScreen = "loading" | "expired" | "revoked" | "unavailable" | "error" | "password" | "name" | "drawing";

/** Falha ao abrir o link: status HTTP (0 = sem rede) e o motivo, quando o servidor diz. */
export interface LinkFailure {
  status: number;
  reason?: string;
}

/**
 * Todo link morto responde 404. Com motivo "expired" ou "revoked" há tela própria; sem
 * motivo (endereço errado, desenho na lixeira) é "unavailable". Qualquer outra falha é
 * "error", e vale tentar de novo.
 */
export function linkScreen(s: { info: ShareInfo | null; failure: LinkFailure | null; access: string; name: string }): LinkScreen {
  if (s.failure) {
    const { status, reason } = s.failure;
    if (status !== 404) return "error";
    return reason === "expired" || reason === "revoked" ? reason : "unavailable";
  }
  if (!s.info) return "loading";
  if (s.info.hasPassword && !s.access) return "password";
  // Só quem pode mudar o desenho precisa de nome; quem só lê fica anônimo.
  if (s.info.mode === "edit" && !s.name) return "name";
  return "drawing";
}

/** O que a tela da senha diz quando o servidor não abre o link. */
export function unlockMessage(status: number): string {
  if (status === 401) return "Senha incorreta. Tente de novo.";
  if (status === 429) return "Muitas tentativas. Espere um pouco e tente de novo.";
  return "Não foi possível conferir a senha. Tente de novo.";
}
