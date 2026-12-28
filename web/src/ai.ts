// O que a tela diz da IA: saldo, aviso e mensagens. Sem React, para testar com `node --test`.
import type { AiStatus } from "./api";
import type { Preview } from "./dsl/ops.ts";

/** O endereço que leva às Configurações, a partir do editor. */
// O endereço de antes dos workspaces: o app o leva às Configurações do workspace em uso (`parseRoute`).
export const SETTINGS_URL = "/?view=configuracoes";

/** Micro-dólares como "US$ 2,98", sempre para baixo: nunca mostra mais do que há. */
export const dollars = (micro: number) =>
  new Intl.NumberFormat("pt-BR", { style: "currency", currency: "USD" }).format(Math.trunc(micro / 10_000) / 100);

export type AiNotice =
  | { kind: "own"; text: string }
  | { kind: "credit"; text: string }
  | { kind: "empty"; text: string; canAddKey: boolean }
  | { kind: "off"; text: string };

/** Quem paga a próxima geração, na ordem do servidor: chave própria, depois o crédito do workspace. */
export const aiNotice = (s: AiStatus): AiNotice => {
  if (s.workspaceEnabled === false) return { kind: "off", text: "A IA está desligada neste workspace. Quem administra pode ligá-la nas Configurações." };
  if (s.hasOwnKey) {
    const model = s.activeModel ? `, modelo ${s.activeModel}` : "";
    return { kind: "own", text: `Usa a sua chave de ${s.activeName || "IA"} (termina em ${s.ownKeyHint}${model}). O crédito do workspace não é gasto.` };
  }
  if (s.creditEnabled && s.balanceMicro > 0) return { kind: "credit", text: `Crédito de IA do workspace: ${dollars(s.balanceMicro)}.` };
  if (s.creditEnabled) {
    return {
      kind: "empty",
      canAddKey: s.ownKeyAvailable,
      text: !s.grantedMicro
        ? `Este workspace não tem crédito de IA: ele vem uma vez por conta, no primeiro workspace que ela cria.${s.ownKeyAvailable ? " Salve uma chave de IA sua nas Configurações para usar a IA." : ""}`
        : s.ownKeyAvailable
        ? "O crédito de IA do workspace acabou. Salve uma chave de IA sua nas Configurações para continuar."
        : "O crédito de IA do workspace acabou.",
    };
  }
  if (s.ownKeyAvailable) return { kind: "empty", canAddKey: true, text: "Para usar a IA, salve uma chave de IA sua nas Configurações." };
  return { kind: "off", text: "A IA não está configurada neste servidor." };
};

/** Dito onde se pede algo à IA, antes do envio (LGPD: transferência internacional). */
export const AI_DATA_NOTICE = "O que você escreve, o código do diagrama e os anexos vão para um provedor de IA fora do Brasil.";

/** O mesmo, na conversa: ela não leva anexos nem é guardada (#561). */
export const CHAT_DATA_NOTICE = "O que você escreve e o código do diagrama vão para um provedor de IA fora do Brasil. A conversa não é guardada: ela some quando você sai do desenho.";

/** Pode pedir uma geração agora? Mermaid colado não passa pela IA. */
export const aiReady = (s: AiStatus | null) => s === null || aiNotice(s).kind === "own" || aiNotice(s).kind === "credit";

/** O servidor responde em inglês; a chave salva responde 400 (recusada), 501 (sem DRAW_SECRET_KEY), 429/502 (conferência falhou). */
export const keyErrorText = (status: number, provider = "provedor"): string => {
  switch (status) {
    case 400:
      return `Esta chave não foi aceita. Confira se copiou a chave inteira de ${provider}.`;
    case 501:
      return "Este servidor não guarda chaves próprias.";
    case 429:
      return `${provider} pediu para esperar. Tente de novo em instantes.`;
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

/** Começo da recusa de um modo em que a edição com IA não vale (`internal/server/ai_edit.go`). */
const EDIT_NOT_OFFERED = "A edição com IA ainda não vale";

/** Por que a IA não entregou a edição, em português. `invalid_edit`: duas respostas seguidas com operação que o Draw não aceita (id que não existe, operação mal formada). */
export const editFailureText = (status: number, code: string | undefined, problems: readonly string[] | undefined): string | null => {
  if (status !== 422 || code !== "invalid_edit") return null;
  // Recusada antes de a IA ser chamada (#439): o servidor já diz o motivo e o que fazer.
  if (problems?.length === 1 && problems[0].startsWith(EDIT_NOT_OFFERED)) return problems[0];
  const shown = (problems ?? []).slice(0, SHOWN_PROBLEMS);
  const head = "A IA não conseguiu propor uma edição válida, nem na segunda tentativa. O desenho não mudou. Reescreva o pedido citando o que quer mudar.";
  return shown.length ? `${head} O que ela errou: ${shown.join(" · ")}` : head;
};

/** O que se lê de um erro da API (`ApiError`), sem depender dela. */
export interface AiFailure {
  status?: number;
  message?: string;
  code?: string;
  problems?: string[];
}

/** Por que a conversa não respondeu, em português (#561). Em todos os casos o desenho ficou como estava. */
export const chatErrorText = (e: AiFailure): string => {
  const { status = 0, message = "", code, problems } = e;
  // Sem conexão, sem login, sem permissão e IA desligada já chegam em português de `api.ts`, como os dois limites.
  if ([401, 403].includes(status) || (status === 0 && "status" in e) || code === "ai_daily_limit" || code === "ai_input_too_large") return message;
  const invalid = diagramFailureText(status, code, problems) ?? editFailureText(status, code, problems);
  if (invalid) return invalid;
  if (status === 400 && problems?.length) return `O código do desenho não pôde ser lido: ${problems.slice(0, SHOWN_PROBLEMS).join(" · ")}`;
  if (status === 402) return "O crédito de IA do workspace acabou, e esta fala não foi enviada. Salve uma chave de IA sua nas Configurações para continuar.";
  if (status === 404) return "Este desenho não aceita mais mudanças: ele foi para a lixeira ou excluído.";
  if (status === 409) return code === "no_model" ? "Falta escolher o modelo da sua chave de IA. Escolha um em Configurações." : "Sua chave de IA salva não abre mais. Salve-a de novo nas Configurações.";
  if (status === 422) return "A IA recusou esta fala. Escreva de outro jeito.";
  if (status === 429) return "Muitas falas em pouco tempo. Espere alguns segundos e mande de novo.";
  if (status === 501) return "A IA não está configurada neste servidor.";
  if (status === 400 || status === 413) return `Esta fala não foi aceita. Escreva até ${CHAT_MAX.toLocaleString("pt-BR")} caracteres e mande de novo.`;
  return "A IA não respondeu. O desenho não mudou: mande de novo em instantes.";
};

/** O mesmo limite de `handleChat` no servidor. */
export const CHAT_MAX = 2000;

/** O código do desenho de quem pede mudou desde o pedido (outra pessoa mexeu, ou a pessoa mesma): a prévia não vale mais. */
export const editIsStale = (askedFor: string, now: string | null) => now !== askedFor;

const KIND = { node: "nó", edge: "ligação", group: "grupo" } as const;

export interface PreviewLine {
  /** `+` entra, `~` muda, `-` sai. */
  sign: "+" | "~" | "-";
  text: string;
}

// Controles, sinais de direção e espaços invisíveis: num nome, trocam a ordem ou escondem parte do que se lê. Os que
// juntam emoji ficam.
const UNSEEN = /[\u0000-\u001f\u007f-\u009f\u061c\u200b\u200e\u200f\u2028-\u202e\u2060-\u2069\ufeff]/g;

/** Um nome do desenho, que outra pessoa pode ter escrito, para uma linha da tela. */
export const plainName = (text: string): string => text.replace(UNSEEN, "");

/** A prévia como linhas para a tela: o que entra, o que muda (e o que mudou) e o que sai. */
export const previewLines = (p: Preview): PreviewLine[] =>
  [
    ...p.added.map((i): PreviewLine => ({ sign: "+", text: `${KIND[i.kind]} ${i.text}` })),
    ...p.changed.map((i): PreviewLine => ({ sign: "~", text: `${KIND[i.kind]} ${i.text}: ${(i.what ?? []).join("; ")}` })),
    ...p.removed.map((i): PreviewLine => ({ sign: "-", text: `${KIND[i.kind]} ${i.text}` })),
  ].map((l) => ({ ...l, text: plainName(l.text) }));

/** "2 entram, 1 muda, 3 saem": o resumo em cima da prévia. */
export const previewSummary = (p: Preview): string => {
  const part = (n: number, one: string, many: string) => (n ? [`${n} ${n === 1 ? one : many}`] : []);
  const parts = [...part(p.added.length, "entra", "entram"), ...part(p.changed.length, "muda", "mudam"), ...part(p.removed.length, "sai", "saem")];
  return parts.length ? parts.join(", ") : "Nada muda";
};

/** Os tetos de um anexo. O servidor confere os mesmos pelos bytes do arquivo (#149). */
const MB = 1024 * 1024;
export const MAX_IMAGE_BYTES = 5 * MB;
export const MAX_PDF_BYTES = 10 * MB;
export const MAX_PDF_PAGES = 10;
/** O `accept` do seletor de arquivo. */
export const ATTACH_ACCEPT = "image/png,image/jpeg,image/webp,application/pdf,.png,.jpg,.jpeg,.webp,.pdf";

const IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp"];
const IMAGE_EXTENSIONS = /\.(png|jpe?g|webp)$/i;
const PDF_EXTENSION = /\.pdf$/i;

/** "4,8 MB", "320 KB": o tamanho do anexo para a tela. */
export const fileSize = (bytes: number): string => {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1).replace(".", ",")} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
};

/**
 * O que está errado com o arquivo escolhido, antes de enviar (poupa o envio de um arquivo que o servidor recusaria).
 * É só o aviso cedo: quem decide é o servidor, pelos bytes. `null`: pode enviar.
 */
export const attachmentProblem = (f: { name: string; type: string; size: number }): string | null => {
  const pdf = f.type === "application/pdf" || (f.type === "" && PDF_EXTENSION.test(f.name));
  const image = IMAGE_TYPES.includes(f.type) || (f.type === "" && IMAGE_EXTENSIONS.test(f.name));
  if (!pdf && !image) return "Use uma foto ou print em PNG, JPEG ou WebP, ou um PDF.";
  if (f.size === 0) return "O arquivo está vazio.";
  if (pdf && f.size > MAX_PDF_BYTES) return `O PDF é maior que ${MAX_PDF_BYTES / MB} MB (tem ${fileSize(f.size)}).`;
  if (image && f.size > MAX_IMAGE_BYTES) return `A imagem é maior que ${MAX_IMAGE_BYTES / MB} MB (tem ${fileSize(f.size)}).`;
  return null;
};

/** Por que o servidor recusou o anexo ou não o leu, em português. `null`: não é erro de anexo. */
export const attachmentFailureText = (status: number, code: string | undefined): string | null => {
  if (status === 501 && code === "vision_not_configured") return "Ler foto e PDF não está configurado neste servidor.";
  if (status === 422 && code === "attachment_refused") return "O modelo escolhido não leu o anexo. Escolha em Configurações um modelo que leia imagens e PDF.";
  if (status !== 400) return null;
  switch (code) {
    case "attachment_type":
      return "O servidor só lê PNG, JPEG, WebP ou PDF. O tipo é conferido pelo conteúdo do arquivo, não pelo nome.";
    case "attachment_too_large":
      return `Arquivo grande demais: imagem até ${MAX_IMAGE_BYTES / MB} MB, PDF até ${MAX_PDF_BYTES / MB} MB.`;
    case "pdf_too_many_pages":
      return `O PDF tem mais de ${MAX_PDF_PAGES} páginas. Envie só as páginas do diagrama.`;
    case "pdf_corrupt":
      return "Não foi possível ler este PDF. Ele pode estar corrompido ou incompleto.";
    case "attachment_missing":
      return "O arquivo não chegou ao servidor. Escolha-o de novo.";
    default:
      return null;
  }
};
