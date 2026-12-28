// O Markdown de um agente vira a mudança que leva o documento gravado até ele (issue #517). Só o servidor chama
// (internal/dsl/document.go).
import { getSchema, type JSONContent } from "@tiptap/core";
import { Node as PMNode } from "@tiptap/pm/model";
import * as Y from "yjs";

import { MarkdownTooLarge, agentWriter, losesInMarkdown, toAgentMarkdown } from "../document/markdown.ts";
import { DOC_FIELD, Figure, baseExtensions } from "../document/schema.ts";
import { toBase64 } from "../document/sync.ts";
import { mergeChildren } from "./mergeDocument.ts";
import { MarkdownRefused, markdownParser } from "./parseMarkdown.ts";
import { open } from "./records.ts";

/** O maior documento que a leitura aceita: `MaxDocument`, no servidor (internal/dsl/document.go). */
export const MAX_DOCUMENT = 1 << 20;

export interface Applied {
  /** A mudança que leva os registros ao texto novo; vazia quando o texto já é o que está lá. */
  update: Uint8Array;
  /** O documento inteiro num registro só. */
  state: Uint8Array;
  warnings: string[];
}
export type ApplyAnswer = Applied | { problem: string } | { unreadable: true } | { tooLarge: true };

const LOST = "Um trecho alterado tinha algo que o Markdown não representa (por exemplo, célula que junta colunas): isso saiu dele.";
const DAMAGED = "Há registro do documento que não pôde ser lido: o estado junto não tem o que estava nele.";

/** A mudança que leva o documento ao Markdown inteiro de um agente. Não há conversão pela metade: dá certo ou recusa. */
export const applyMarkdown = (updates: Uint8Array[], markdown: string): ApplyAnswer => {
  try {
    return apply(updates, markdown);
  } catch (error) {
    if (error instanceof MarkdownRefused) return { problem: error.message };
    if (error instanceof MarkdownTooLarge) return { tooLarge: true };
    throw error;
  }
};

const apply = (updates: Uint8Array[], markdown: string): ApplyAnswer => {
  const parse = markdownParser();
  const schema = getSchema([...baseExtensions, Figure]);
  /** Os blocos como o editor os tem, conferidos contra o schema dele. */
  const nodesOf = (content: JSONContent[]): readonly PMNode[] => {
    if (!content.length) return [];
    const node = PMNode.fromJSON(schema, { type: "doc", content });
    node.check();
    return node.children;
  };
  const warnings = new Set<string>();

  // O Markdown antes do documento, e o tamanho antes de montar qualquer coisa: é o que se recusa mais barato. O que não
  // dá para ler de volta não se grava, porque ninguém conseguiria mudá-lo depois por aqui.
  const convert = () => {
    const { blocks, size, warnings: said } = parse(markdown);
    if (size > MAX_DOCUMENT) throw new MarkdownTooLarge(size);
    for (const w of said) warnings.add(w);
    toAgentMarkdown({ type: "doc", content: blocks });
    return nodesOf(blocks);
  };
  const fresh = convert();

  const { doc, damaged, unreadable } = open(updates);
  if (unreadable) return { unreadable: true };
  if (damaged) warnings.add(DAMAGED);

  /** O que já está gravado pode não caber na leitura, ou ela escrever algo que aqui se recusa. */
  const orElse = <T>(read: () => T, otherwise: T): T => {
    try {
      return read();
    } catch (error) {
      if (error instanceof MarkdownRefused || error instanceof MarkdownTooLarge) return otherwise;
      throw error;
    }
  };
  const write = agentWriter();
  const asRead = (nodes: JSONContent[]) =>
    orElse(() => nodesOf(parse(write({ type: "doc", content: nodes }).markdown).blocks).map((n) => n.toJSON() as JSONContent), nodes);

  const changes: Uint8Array[] = [];
  doc.on("update", (u: Uint8Array) => changes.push(u));
  doc.transact(() =>
    mergeChildren(doc, doc.getXmlFragment(DOC_FIELD), fresh, {
      asRead,
      changed: (node) => {
        if ([node].flat().some(losesInMarkdown)) warnings.add(LOST);
      },
    }),
  );
  const state = Y.encodeStateAsUpdate(doc);
  if (state.length > MAX_DOCUMENT) return { tooLarge: true };
  return { update: changes.length ? Y.mergeUpdates(changes) : new Uint8Array(), state, warnings: [...warnings] };
};

/** A mesma resposta como texto, que é o que sai do interpretador: os bytes vão em base64. */
export const applyMarkdownText = (updates: Uint8Array[], markdown: string): string => {
  const answer = applyMarkdown(updates, markdown);
  return JSON.stringify("state" in answer ? { ...answer, update: toBase64(answer.update), state: toBase64(answer.state) } : answer);
};
