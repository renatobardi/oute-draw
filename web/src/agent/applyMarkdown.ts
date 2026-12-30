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
 * Sem o escopo `read`, o tamanho se recusa por duas contas que não se misturam, e a soma das duas cabe no documento: a
 * do texto, sozinho num documento, e a do gravado, com tudo apagado (as marcas do que já esteve lá).
 */
const MAX_ALONE = (MAX_DOCUMENT >> 2) * 3;
/** O resto, com folga para os cabeçalhos da mudança. */
const MAX_MARKS = MAX_DOCUMENT - MAX_ALONE - 1024;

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
/** `tooLarge` fala do Markdown; `storedTooLarge`, só do gravado, e é o mesmo para qualquer texto. */
export type ApplyAnswer = Applied | { problem: string } | { unreadable: true } | { tooLarge: true } | { storedTooLarge: true };

const LOST = "Um trecho alterado tinha algo que o Markdown não representa (por exemplo, célula que junta colunas): isso saiu dele.";
const REWRITTEN = "Um trecho com o mesmo texto de antes foi escrito de novo ou trocado de lugar: o que alguém digitava nele ao mesmo tempo pode ter se perdido.";
const DAMAGED = "Há registro do documento que não pôde ser lido: o estado junto não tem o que estava nele.";

/** O maior número que uma cópia do documento pode ter. */
const LAST_CLIENT = 0xffffffff;

/** Mais níveis de `try` do que montar ou abrir um documento chega a ter, um dentro do outro. */
const TRY_LEVELS = 1000;

/**
 * Solta o que o interpretador do servidor ainda guarda de um trabalho terminado. Ele não limpa a pilha dos blocos `try`
 * ao sair deles: cada nível fica com o escopo do último bloco que passou por ali, e toda transação do Yjs é um bloco
 * `try`. Um documento montado e largado continua assim na memória, até outro bloco chegar ao mesmo nível. Blocos vazios,
 * um dentro do outro, tomam esses lugares. Devolve quantos foram.
 */
const letGo = (levels = TRY_LEVELS): number => {
  let below = 0;
  try {
    if (levels > 0) below = letGo(levels - 1);
  } finally {
    below++;
  }
  return below;
};

/** O gravado com tudo apagado: o documento, a mudança que apagou e quanto ele ainda ocupa. */
const emptied = (updates: Uint8Array[]) => {
  const { doc } = open(updates);
  const made: Uint8Array[] = [];
  doc.on("update", (u: Uint8Array) => made.push(u));
  const fragment = doc.getXmlFragment(DOC_FIELD);
  doc.transact(() => fragment.delete(0, fragment.length));
  return { doc, made, size: Y.encodeStateAsUpdate(doc).length };
};

/** Só quanto ele ocupa: a cópia aberta para medir não fica na memória ao lado da que vai ser mudada. */
const emptiedSize = (updates: Uint8Array[]) => {
  const { size } = emptied(updates);
  letGo();
  return size;
};

/** Cada bloco do gravado, e cada cópia que escreveu nele, deixa apagado bem menos do que isto. */
const MARK = 96;

/**
 * Se o gravado com tudo apagado pode passar de `MAX_MARKS`. Do que está nos blocos do documento sobra uma marca por
 * bloco e por cópia, e o resto some: com poucos dos dois não é preciso medir, o que pede abrir o gravado outra vez, e
 * um documento grande aberto duas vezes não cabe na memória.
 */
const mayKeepTooMuch = (doc: Y.Doc) => {
  const fragment = doc.getXmlFragment(DOC_FIELD);
  // O que está fora dos blocos do documento não sai ao apagá-los: aí só medindo.
  if (doc.share.size > 1 || fragment._map.size > 0 || doc.store.pendingStructs || doc.store.pendingDs) return true;
  let marks = doc.store.clients.size;
  for (let item = fragment._start; item; item = item.right) marks++;
  return marks * MARK > MAX_MARKS;
};

/**
 * A mudança que leva o documento ao Markdown inteiro de um agente. Não há conversão pela metade: dá certo ou recusa.
 *
 * `blind` é quem não pode ler o documento: a junção é a mesma, e a recusa por tamanho não diz se um trecho do texto
 * já estava lá.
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

  /** O texto sozinho num documento, escrito por uma cópia de número `client`. */
  const alone = (client: number) => {
    const own = new Y.Doc();
    own.clientID = client;
    own.transact(() => mergeChildren(own, own.getXmlFragment(DOC_FIELD), fresh, new Rewrites(), { readingOf: () => null, changed: () => {} }));
    const update = Y.encodeStateAsUpdate(own);
    // Só os bytes ficam: com o documento montado ainda na memória, abrir e juntar o gravado leva um terço a mais.
    letGo();
    return update;
  };
  // Antes de abrir o gravado, que assim não decide se o texto é grande demais. O maior número é o que mais ocupa.
  const whole = blind ? alone(LAST_CLIENT) : null;
  if (whole && whole.length > MAX_ALONE) return { tooLarge: true };

  const { doc, damaged, unreadable } = open(updates);
  if (unreadable) return { unreadable: true };
  if (damaged) warnings.add(DAMAGED);
  // A conta do gravado. Apagar tudo não deixa mais do que o dobro do que está gravado: abaixo disso nem se mede. Com um
  // registro estragado não há estado que substitua os registros, e o dobro é o teto do que a mudança lhes soma.
  const size = updates.reduce((sum, u) => sum + u.length, 0);
  if (blind && 2 * size > MAX_MARKS && (damaged || (mayKeepTooMuch(doc) && emptiedSize(updates) > MAX_MARKS))) return { storedTooLarge: true };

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
  // Sempre dentro do próprio documento: uma mudança feita noutro pode trazer o número de cópia de quem já escreveu
  // aqui (o interpretador sorteia poucos), e o Yjs a ignoraria como já sabida.
  doc.transact(() =>
    mergeChildren(doc, doc.getXmlFragment(DOC_FIELD), fresh, rewrites, {
      readingOf,
      changed: (node) => {
        if ([node].flat().some(losesInMarkdown)) warnings.add(LOST);
      },
    }),
  );
  if (rewrites.any()) warnings.add(REWRITTEN);
  const answer = (made: Uint8Array[], state: Uint8Array): ApplyAnswer => ({
    update: made.length > 1 ? Y.mergeUpdates(made) : (made[0] ?? new Uint8Array()),
    state,
    damaged: damaged > 0,
    ownWarnings,
    warnings: [...warnings],
  });
  const state = Y.encodeStateAsUpdate(doc);
  if (state.length <= MAX_DOCUMENT) return answer(changes, state);
  if (!whole) return { tooLarge: true };

  // A junção não coube, e isso depende do que havia: para quem não pode saber, tudo sai e o texto entra inteiro, o que
  // cabe sempre depois das duas contas. O número de cópia tem de ser um que o documento não conhece.
  const bare = emptied(updates);
  let client = LAST_CLIENT;
  while (bare.doc.store.clients.has(client)) client--;
  Y.applyUpdate(bare.doc, client === LAST_CLIENT ? whole : alone(client));
  return answer(bare.made, Y.encodeStateAsUpdate(bare.doc));
};

/** A mesma resposta como texto, que é o que sai do interpretador: os bytes vão em base64. */
export const applyMarkdownText = (updates: Uint8Array[], markdown: string, blind = false): string => {
  const answer = applyMarkdown(updates, markdown, blind);
  return JSON.stringify("state" in answer ? { ...answer, update: toBase64(answer.update), state: toBase64(answer.state) } : answer);
};
