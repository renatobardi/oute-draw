// O que a tela diz da IA: saldo, aviso e mensagens. Sem React, para testar com `node --test`.
import type { AiStatus } from "./api";
import type { Preview } from "./dsl/ops.ts";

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

/** Quantos achados do servidor a tela mostra. */
const SHOWN_PROBLEMS = 3;

/**
 * Por que a IA não entregou o diagrama, em português. `invalid_diagram`: a IA errou a linguagem duas
 * vezes (depois de uma nova tentativa com o erro); os achados vêm do servidor, linha:coluna e texto.
 */
export const diagramFailureText = (status: number, code: string | undefined, problems: readonly string[] | undefined): string | null => {
  if (status !== 422 || code !== "invalid_diagram") return null;
  const shown = (problems ?? []).slice(0, SHOWN_PROBLEMS);
  const head = "A IA não conseguiu escrever um diagrama válido, nem na segunda tentativa. Reescreva a descrição ou peça em partes menores.";
  return shown.length ? `${head} O que ela errou: ${shown.join(" · ")}` : head;
};

/** Por que a IA não entregou a edição, em português. `invalid_edit`: duas respostas seguidas com operação que o Draw não aceita (id que não existe, operação mal formada). */
export const editFailureText = (status: number, code: string | undefined, problems: readonly string[] | undefined): string | null => {
  if (status !== 422 || code !== "invalid_edit") return null;
  const shown = (problems ?? []).slice(0, SHOWN_PROBLEMS);
  const head = "A IA não conseguiu propor uma edição válida, nem na segunda tentativa. O desenho não mudou. Reescreva o pedido citando o que quer mudar.";
  return shown.length ? `${head} O que ela errou: ${shown.join(" · ")}` : head;
};

/** O código do desenho de quem pede mudou desde o pedido (outra pessoa mexeu, ou a pessoa mesma): a prévia não vale mais. */
export const editIsStale = (askedFor: string, now: string | null) => now !== askedFor;

const KIND = { node: "nó", edge: "ligação", group: "grupo" } as const;

export interface PreviewLine {
  /** `+` entra, `~` muda, `-` sai. */
  sign: "+" | "~" | "-";
  text: string;
}

/** A prévia como linhas para a tela: o que entra, o que muda (e o que mudou) e o que sai. */
export const previewLines = (p: Preview): PreviewLine[] => [
  ...p.added.map((i): PreviewLine => ({ sign: "+", text: `${KIND[i.kind]} ${i.text}` })),
  ...p.changed.map((i): PreviewLine => ({ sign: "~", text: `${KIND[i.kind]} ${i.text}: ${(i.what ?? []).join("; ")}` })),
  ...p.removed.map((i): PreviewLine => ({ sign: "-", text: `${KIND[i.kind]} ${i.text}` })),
];

/** "2 entram, 1 muda, 3 saem": o resumo em cima da prévia. */
export const previewSummary = (p: Preview): string => {
  const part = (n: number, one: string, many: string) => (n ? [`${n} ${n === 1 ? one : many}`] : []);
  const parts = [...part(p.added.length, "entra", "entram"), ...part(p.changed.length, "muda", "mudam"), ...part(p.removed.length, "sai", "saem")];
  return parts.length ? parts.join(", ") : "Nada muda";
};
