// A troca de trechos do documento de um desenho (issue #519): numa abertura só, ele é lido, o texto é trocado e o
// resultado é juntado a ele e lido de novo. Só o servidor chama (internal/dsl/document.go).
import { MarkdownTooLarge, toAgentMarkdown } from "../document/markdown.ts";
import { toBase64 } from "../document/sync.ts";
import { applyMarkdown, letGo, type Applied } from "./applyMarkdown.ts";
import { contentOf, open } from "./records.ts";

/**
 * As trocas, feitas no Markdown lido: o texto que resulta, ou por que não há um. Quem as faz é o servidor, com o código
 * que troca trechos do código de um desenho (`drawReplaceOnce`, em internal/dsl/edits.go).
 */
export type Replace = (markdown: string) => { text: string } | Record<string, unknown>;

/** `markdown` é o documento como a leitura por agente o devolve depois da mudança. */
export type EditAnswer = (Applied & { markdown: string }) | Record<string, unknown>;

export const editDocument = (updates: Uint8Array[], replace: Replace): EditAnswer => {
  const opened = open(updates);
  if (opened.unreadable) return { unreadable: true };
  /** O documento como um agente o lê agora; `null` quando o Markdown dele passa do que se devolve. */
  const reading = (): string | null => {
    try {
      const json = contentOf(opened.doc);
      return json ? toAgentMarkdown(json).markdown : "";
    } catch (error) {
      if (error instanceof MarkdownTooLarge) return null;
      throw error;
    }
  };
  const before = reading();
  if (before === null) return { readTooLarge: true };
  const replaced = replace(before);
  if (typeof replaced.text !== "string") return replaced;
  // O que a leitura montou não fica na memória ao lado da junção.
  letGo();
  const applied = applyMarkdown(updates, replaced.text, false, opened);
  if (!("state" in applied)) return applied;
  // O que se lê de volta, que é o que a próxima troca cita: o mesmo documento, com a mudança já nele.
  letGo();
  const markdown = reading();
  if (markdown === null) return { readTooLarge: true };
  return { ...applied, markdown };
};

/** A mesma resposta como texto, que é o que sai do interpretador: os bytes vão em base64. */
export const editDocumentText = (updates: Uint8Array[], replace: Replace): string => {
  const answer = editDocument(updates, replace);
  return JSON.stringify("state" in answer ? { ...answer, update: toBase64(answer.update as Uint8Array), state: toBase64(answer.state as Uint8Array) } : answer);
};
