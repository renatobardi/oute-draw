// A troca de trechos do documento de um desenho (issue #519): numa abertura só, ele é lido, o texto é trocado e o
// resultado é juntado a ele e lido de novo. Só o servidor chama (internal/dsl/document.go).
import type { JSONContent } from "@tiptap/core";

import { MarkdownTooLarge, agentLines, toAgentMarkdown } from "../document/markdown.ts";
import { toBase64 } from "../document/sync.ts";
import { applyMarkdown, letGo, MAX_READING, type Applied } from "./applyMarkdown.ts";
import { Quoted, type Edit } from "./quoted.ts";
import { contentOf, open } from "./records.ts";

/**
 * As trocas, feitas no Markdown lido: o texto que resulta e as trocas feitas, ou por que não há um. Quem as faz é o
 * servidor, com o código que troca trechos do código de um desenho (`drawReplaceOnce`, em internal/dsl/edits.go).
 */
export type Replace = (markdown: string) => { text: string; edits: readonly Edit[] } | Record<string, unknown>;

/** `markdown` é o documento como a leitura por agente o devolve depois da mudança. */
export type EditAnswer = (Applied & { markdown: string }) | Record<string, unknown>;

export const editDocument = (updates: Uint8Array[], replace: Replace): EditAnswer => {
  const opened = open(updates);
  if (opened.unreadable) return { unreadable: true };
  // A leitura de antes serve duas vezes: é o texto em que as trocas são feitas, e é como a junção sabe o que quem mandou
  // o texto novo tinha lido. Por isso vem com as linhas de cada bloco, e com o teto do que a junção compara.
  const content: JSONContent[] = contentOf(opened.doc)?.content ?? [];
  const doc = { type: "doc", content };
  let read: { markdown: string; lines: Map<number, [number, number]> | null } = { markdown: "", lines: null };
  try {
    if (content.length) read = agentLines(doc, MAX_READING);
  } catch (error) {
    if (!(error instanceof MarkdownTooLarge)) throw error;
    // Passa do que a junção compara: lê-se inteiro, para as trocas. Se o texto que resulta couber numa gravação, a junção
    // não tem com o que comparar e recusa a troca (`NotKept`, "reading").
    try {
      read = { markdown: toAgentMarkdown(doc).markdown, lines: null };
    } catch (error) {
      if (error instanceof MarkdownTooLarge) return { readTooLarge: true };
      throw error;
    }
  }
  const replaced = replace(read.markdown);
  if (typeof replaced.text !== "string") return replaced;
  // A junção não confere antes se o texto novo se lê de volta: ele é lido logo abaixo, do documento já mudado, e nada
  // é gravado se não couber.
  // O que as trocas citaram vai junto: fora disso, a junção não tira nem escreve de novo nada.
  const quoted = new Quoted(read.markdown, replaced.edits as readonly Edit[]);
  const applied = applyMarkdown(updates, replaced.text, false, { ...opened, read: { content, ...read }, quoted });
  if (!("state" in applied)) return applied;
  // O que se lê de volta, que é o que a próxima troca cita: o mesmo documento, com a mudança já nele.
  letGo();
  try {
    const json = contentOf(opened.doc);
    return { ...applied, markdown: json ? toAgentMarkdown(json).markdown : "" };
  } catch (error) {
    if (error instanceof MarkdownTooLarge) return { tooLarge: true };
    throw error;
  }
};

/** A mesma resposta como texto, que é o que sai do interpretador: os bytes vão em base64. */
export const editDocumentText = (updates: Uint8Array[], replace: Replace): string => {
  const answer = editDocument(updates, replace);
  return JSON.stringify("state" in answer ? { ...answer, update: toBase64(answer.update as Uint8Array), state: toBase64(answer.state as Uint8Array) } : answer);
};
