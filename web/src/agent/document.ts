// Segunda entrada que o servidor Go executa (internal/dsl): o documento de um desenho em Markdown, para a
// exportação do workspace. É o mesmo Markdown que o botão "Exportar em Markdown" baixa, sem as figuras:
// elas são recortes do desenho, que vai no mesmo pacote. E o caminho de volta: o Markdown de um agente vira a
// mudança que leva o documento gravado até ele.
import "./documentHost.ts";
import { MarkdownTooLarge, toAgentMarkdown, toMarkdown } from "../document/markdown.ts";
import type { Edit } from "./quoted.ts";
import { contentOf, open } from "./records.ts";

const read = (updates: Uint8Array[]) => {
  const { doc, ...rest } = open(updates);
  return { ...rest, json: contentOf(doc) };
};

/** "" quando não há texto. */
export const documentMarkdown = (updates: Uint8Array[]): string => {
  const { unreadable, json } = read(updates);
  if (unreadable) throw new Error("nenhum registro do documento pôde ser lido");
  return json ? toMarkdown(json) : "";
};

/** A leitura por agente: com o endereço de cada figura e o que o Markdown deixou de fora. */
export const documentForAgent = (updates: Uint8Array[]): { unreadable: boolean; tooLarge: boolean; markdown: string; warnings: string[] } => {
  const { unreadable, damaged, json } = read(updates);
  const answer = { unreadable, tooLarge: false, markdown: "", warnings: [] as string[] };
  if (unreadable) return answer;
  if (json) {
    try {
      Object.assign(answer, toAgentMarkdown(json));
    } catch (error) {
      if (!(error instanceof MarkdownTooLarge)) throw error;
      return { ...answer, tooLarge: true };
    }
  }
  if (damaged) answer.warnings.push("Há registro do documento que não pôde ser lido: o texto pode estar incompleto.");
  return answer;
};

const bytes = (updates: ArrayBuffer[]) => updates.map((u) => new Uint8Array(u));

const apply = async (blind: boolean, markdown: string, updates: ArrayBuffer[]) => {
  const { applyMarkdownText } = await import("./applyMarkdown.ts");
  return applyMarkdownText(bytes(updates), markdown, blind);
};

/** As trocas de trechos: o servidor as faz no texto lido (internal/dsl/edits.go). */
declare const drawReplaceOnce: (markdown: string, edits: string, limit: number) => Record<string, unknown>;

const edit = async (edits: string, limit: string, updates: ArrayBuffer[]) => {
  const { editDocumentText } = await import("./editDocument.ts");
  return editDocumentText(bytes(updates), (markdown) => ({ ...drawReplaceOnce(markdown, edits, Number(limit)), edits: JSON.parse(edits) as Edit[] }));
};

Object.assign(globalThis, {
  drawDocument: (...updates: ArrayBuffer[]) => documentMarkdown(bytes(updates)),
  drawDocumentForAgent: (...updates: ArrayBuffer[]) => JSON.stringify(documentForAgent(bytes(updates))),
  // Carregado só na hora: o script roda de novo a cada chamada, e a leitura não paga pelo que não usa.
  drawApplyMarkdown: (markdown: string, ...updates: ArrayBuffer[]) => apply(false, markdown, updates),
  // O mesmo para quem não tem o escopo read.
  drawApplyMarkdownUnread: (markdown: string, ...updates: ArrayBuffer[]) => apply(true, markdown, updates),
  // A troca de trechos: ler, trocar, juntar e ler de novo, com o documento aberto uma vez.
  drawEditDocument: (edits: string, limit: string, ...updates: ArrayBuffer[]) => edit(edits, limit, updates),
});
