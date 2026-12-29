// O Markdown de um agente vira a mudança que leva o documento gravado até ele (issue #517). Só o servidor chama
// (internal/dsl/document.go).
import { getSchema, type JSONContent } from "@tiptap/core";
import { Node as PMNode } from "@tiptap/pm/model";
import * as Y from "yjs";

import { MarkdownTooLarge, agentLines, losesInMarkdown, toAgentMarkdown } from "../document/markdown.ts";
import { DOC_FIELD, Figure, baseExtensions } from "../document/schema.ts";
import { toBase64 } from "../document/sync.ts";
import { keyOf, mergeChildren, Rewrites, type Reading } from "./mergeDocument.ts";
import { MarkdownRefused, markdownParser } from "./parseMarkdown.ts";
import { open } from "./records.ts";

/** O maior documento que a leitura aceita: `MaxDocument`, no servidor (internal/dsl/document.go). */
export const MAX_DOCUMENT = 1 << 20;

/**
 * O maior texto gravado que se lê de novo para achar o que não mudou, em caracteres: o dobro do que um agente pode
 * mandar (`MaxMarkdown`, no servidor). O que passa disso não teria como voltar igual.
 */
const MAX_READING = 200_000;

/**
 * O maior documento que um texto pode fazer sozinho, sem o escopo `read`: a folga até `MAX_DOCUMENT` é das marcas do
 * que sai, que assim não decidem a recusa.
 */
const MAX_ALONE = MAX_DOCUMENT - (MAX_DOCUMENT >> 3);

export interface Applied {
  /** A mudança que leva os registros ao texto novo; vazia quando o texto já é o que está lá. */
  update: Uint8Array;
  /** O documento inteiro num registro só. */
  state: Uint8Array;
  /** Algum registro não pôde ser lido: `state` não tem tudo o que está gravado, e não pode ficar no lugar dele. */
  damaged: boolean;
  warnings: string[];
  /** Os avisos que falam só do Markdown recebido, para quem não pode saber o que havia no documento. */
  ownWarnings: string[];
}
export type ApplyAnswer = Applied | { problem: string } | { unreadable: true } | { tooLarge: true };

const LOST = "Um trecho alterado tinha algo que o Markdown não representa (por exemplo, célula que junta colunas): isso saiu dele.";
const REWRITTEN = "Um trecho com o mesmo texto de antes foi escrito de novo ou trocado de lugar: o que alguém digitava nele ao mesmo tempo pode ter se perdido.";
const DAMAGED = "Há registro do documento que não pôde ser lido: o estado junto não tem o que estava nele.";

/**
 * A mudança que leva o documento ao Markdown inteiro de um agente. Não há conversão pela metade: dá certo ou recusa.
 *
 * `blind` é quem não pode ler o documento: tudo o que havia sai e o texto entra inteiro, sem comparar um com o outro.
 * Assim a recusa por tamanho sai do Markdown, e não diz se um trecho dele já estava lá.
 */
export const applyMarkdown = (updates: Uint8Array[], markdown: string, blind = false): ApplyAnswer => {
  try {
    return apply(updates, markdown, blind);
  } catch (error) {
    if (error instanceof MarkdownRefused) return { problem: error.message };
    if (error instanceof MarkdownTooLarge) return { tooLarge: true };
    throw error;
  }
};

const apply = (updates: Uint8Array[], markdown: string, blind: boolean): ApplyAnswer => {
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
  const ownWarnings = [...warnings];

  /** Sem ler não há com o que comparar um bloco: todos entram como novos. */
  const unseen = { readingOf: () => null, changed: () => {} };
  if (blind) {
    // O tamanho do texto sozinho, num documento à parte: antes de abrir o gravado, que não decide se ele é grande demais.
    const own = new Y.Doc();
    own.transact(() => mergeChildren(own, own.getXmlFragment(DOC_FIELD), fresh, new Rewrites(), unseen));
    if (Y.encodeStateAsUpdate(own).length > MAX_ALONE) return { tooLarge: true };
  }

  const { doc, damaged, unreadable } = open(updates);
  if (unreadable) return { unreadable: true };
  if (damaged) warnings.add(DAMAGED);

  /** O documento gravado como quem mandou o Markdown o leu, para saber o que ele mudou. */
  const readingOf = (old: JSONContent[]): Reading[] | null => {
    let read, seen;
    try {
      read = agentLines({ type: "doc", content: old }, MAX_READING);
      seen = parse(read.markdown);
    } catch (error) {
      // Não cabe no que se compara, ou a leitura escreve algo que aqui se recusa: não há como ter voltado igual.
      if (error instanceof MarkdownRefused || error instanceof MarkdownTooLarge) return null;
      throw error;
    }
    const keys = nodesOf(seen.blocks).map((n) => keyOf(n.toJSON() as JSONContent));
    // Um bloco pode ser lido como vários, e vários como um: os que dividem alguma linha andam juntos.
    const out: Reading[] = [];
    let k = 0;
    for (const [i, [first, last]] of read.lines) {
      while (k < keys.length && seen.lines[k][1] <= first) k++;
      const before = out.at(-1);
      if (before && before.keys.length && k > 0 && before.lastLine >= first) before.old.push(i);
      else out.push({ old: [i], keys: [], lastLine: -1 });
      const group = out[out.length - 1];
      for (; k < keys.length && seen.lines[k][0] <= last; k++) {
        group.keys.push(keys[k]);
        group.lastLine = seen.lines[k][1] - 1;
      }
    }
    return out;
  };

  const rewrites = new Rewrites();
  const changes: Uint8Array[] = [];
  doc.on("update", (u: Uint8Array) => changes.push(u));
  const fragment = doc.getXmlFragment(DOC_FIELD);
  // Sempre dentro do próprio documento: uma mudança feita noutro pode trazer o número de cópia de quem já escreveu
  // aqui (o interpretador sorteia poucos), e o Yjs a ignoraria como já sabida.
  doc.transact(() => {
    if (blind) fragment.delete(0, fragment.length);
    mergeChildren(
      doc,
      fragment,
      fresh,
      rewrites,
      blind
        ? unseen
        : {
            readingOf,
            changed: (node) => {
              if ([node].flat().some(losesInMarkdown)) warnings.add(LOST);
            },
          },
    );
  });
  if (rewrites.any()) warnings.add(REWRITTEN);
  const state = Y.encodeStateAsUpdate(doc);
  if (state.length > MAX_DOCUMENT) return { tooLarge: true };
  return { update: changes.length > 1 ? Y.mergeUpdates(changes) : (changes[0] ?? new Uint8Array()), state, damaged: damaged > 0, ownWarnings, warnings: [...warnings] };
};

/** A mesma resposta como texto, que é o que sai do interpretador: os bytes vão em base64. */
export const applyMarkdownText = (updates: Uint8Array[], markdown: string, blind = false): string => {
  const answer = applyMarkdown(updates, markdown, blind);
  return JSON.stringify("state" in answer ? { ...answer, update: toBase64(answer.update), state: toBase64(answer.state) } : answer);
};
