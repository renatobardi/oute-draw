// O que a tela diz da IA: saldo, aviso e mensagens. Sem React, para testar com `node --test`.
import type { AiStatus } from "./api";

/** O endereço que leva às Configurações, a partir do editor. */
export const SETTINGS_URL = "/?view=configuracoes";

/** Micro-dólares como "US$ 2,98", sempre para baixo: nunca mostra mais do que a pessoa tem. */
export const dollars = (micro: number) =>
  new Intl.NumberFormat("pt-BR", { style: "currency", currency: "USD" }).format(Math.trunc(micro / 10_000) / 100);

export type AiNotice =
  | { kind: "own"; text: string }
  | { kind: "credit"; text: string }
  | { kind: "empty"; text: string; canAddKey: boolean }
  | { kind: "off"; text: string };

/** Quem paga a próxima geração, na ordem do servidor: chave própria, depois crédito. */
export const aiNotice = (s: AiStatus): AiNotice => {
  if (s.hasOwnKey) return { kind: "own", text: `Usa a sua chave da Claude API (termina em ${s.ownKeyHint}). O crédito não é gasto.` };
  if (s.creditEnabled && s.balanceMicro > 0) return { kind: "credit", text: `Seu crédito de IA: ${dollars(s.balanceMicro)}.` };
  if (s.creditEnabled) {
    return {
      kind: "empty",
      canAddKey: s.ownKeyAvailable,
      text: s.ownKeyAvailable
        ? "Seu crédito de IA acabou. Salve a sua chave da Claude API nas Configurações para continuar."
        : "Seu crédito de IA acabou.",
    };
  }
  if (s.ownKeyAvailable) return { kind: "empty", canAddKey: true, text: "Para usar a IA, salve a sua chave da Claude API nas Configurações." };
  return { kind: "off", text: "A IA não está configurada neste servidor." };
};

/** Pode pedir uma geração agora? Mermaid colado não passa pela IA. */
export const aiReady = (s: AiStatus | null) => s === null || aiNotice(s).kind === "own" || aiNotice(s).kind === "credit";

/** O servidor responde em inglês; a chave salva responde 400 (recusada), 501 (sem DRAW_SECRET_KEY), 429/502 (conferência falhou). */
export const keyErrorText = (status: number): string => {
  switch (status) {
    case 400:
      return "Esta chave não foi aceita. Confira se copiou a chave inteira da Claude API.";
    case 501:
      return "Este servidor não guarda chaves próprias.";
    case 429:
      return "A Claude API pediu para esperar. Tente de novo em instantes.";
    case 502:
      return "Não foi possível conferir a chave agora. Tente de novo.";
    default:
      return "Não foi possível salvar a chave.";
  }
};
