// O Markdown de um agente vira a mudança que leva o documento gravado até ele (issue #517). Só o servidor chama
// (internal/dsl/document.go).
import { getSchema, type JSONContent } from "@tiptap/core";
import { Node as PMNode } from "@tiptap/pm/model";
import * as Y from "yjs";

import { MarkdownTooLarge, agentLines, losesInMarkdown, toAgentMarkdown } from "../document/markdown.ts";
import { DOC_FIELD, Figure, baseExtensions } from "../document/schema.ts";
import { toBase64 } from "../document/sync.ts";
import { emptiedSize } from "./emptied.ts";
import { keyOf, LISTS, mergeChildren, NotKept, Rewrites, type Reading } from "./mergeDocument.ts";
import { MarkdownRefused, markdownParser } from "./parseMarkdown.ts";
import type { Quoted } from "./quoted.ts";
import { open, type Opened, type Read } from "./records.ts";

/** O maior documento que a leitura aceita: `MaxDocument`, no servidor (internal/dsl/document.go). */
export const MAX_DOCUMENT = 1 << 20;

/**
 * O maior texto gravado que se lê de novo para achar o que não mudou, em caracteres: o dobro do que um agente pode
 * mandar (`MaxMarkdown`, no servidor). O que passa disso não teria como voltar igual.
 */
export const MAX_READING = 200_000;

/**
 * Sem o escopo `read`, o tamanho se recusa por duas contas que não se misturam, e a soma das duas cabe no documento: a
 * do texto, sozinho num documento, e a do gravado, que tem de deixar lugar para o maior texto que cabe sozinho.
 */
const MAX_ALONE = (MAX_DOCUMENT >> 2) * 3;
/** O resto, com folga para os cabeçalhos da mudança: o que o gravado pode ocupar depois de apagado. */
const MAX_MARKS = MAX_DOCUMENT - MAX_ALONE - 1024;
/**
 * O que um bloco do texto ainda ocupa quando a junção o põe e ele sai em seguida, com tudo o mais: menos do que isto.
 * Entra na conta do texto, que assim não depende de quantos deles a junção chegou a pôr.
 */
const MARK = 32;
/**
 * Quantos pedaços o gravado pode ter (cada trecho escrito de uma vez é um). Com mais do que isto, juntar o texto mais
 * pesado não cabe com folga no tempo e na memória de uma conversão, com ou sem o escopo `read`: quem não lê recebe a
 * recusa do gravado, a mesma para qualquer texto, e não uma resposta que mudaria com o texto.
 */
const MAX_PIECES = 100_000;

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
/** `unkept` só vem da troca de trechos: ela mudaria o que não trocou, e diz o que impede (`NotKept`). */
export type ApplyAnswer = Applied | { problem: string } | { unreadable: true } | { tooLarge: true } | { storedTooLarge: true } | { unkept: NotKept["where"] };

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
export const letGo = (levels = TRY_LEVELS): number => {
  let below = 0;
  try {
    if (levels > 0) below = letGo(levels - 1);
  } finally {
    below++;
  }
  return below;
};

/**
 * Se o gravado, sozinho, é pesado demais ou não deixa lugar para o maior texto que cabe sozinho: a recusa de quem não lê
 * que vem do gravado, e é a mesma para qualquer texto. Sem registro estragado, o que conta é o gravado com tudo apagado.
 * Com um, não há estado que substitua os registros: eles ficam, e ao lado deles vai a mudança que apaga tudo. As
 * medidas saem do documento já aberto, o único que se abre.
 */
const storedAloneIsTooLarge = (doc: Y.Doc, size: number, damaged: boolean) => {
  let pieces = 0;
  for (const structs of doc.store.clients.values()) pieces += structs.length;
  if (pieces > MAX_PIECES) return true;
  const emptied = emptiedSize(doc);
  return (damaged ? size + emptied.erasing : emptied.size) > MAX_MARKS;
};

/**
 * Os registros já abertos e lidos por quem chama, que depois lê neles o resultado. É a troca de trechos, e `quoted` diz
 * o que as trocas citaram.
 */
export type OpenedAndRead = Opened & { read: Read; quoted: Quoted };

/**
 * A mudança que leva o documento ao Markdown inteiro de um agente. Não há conversão pela metade: dá certo ou recusa.
 *
 * `blind` é quem não pode ler o documento: a junção é a mesma, e a recusa por tamanho não diz se um trecho do texto
 * já estava lá. Com `opened`, os registros não são abertos nem lidos de novo, e o texto novo não é lido de volta aqui:
 * quem chama lê o resultado.
 */
export const applyMarkdown = (updates: Uint8Array[], markdown: string, blind = false, opened?: OpenedAndRead): ApplyAnswer => {
  try {
    return apply(updates, markdown, blind, opened);
  } catch (error) {
    if (error instanceof MarkdownRefused) return { problem: error.message };
    if (error instanceof MarkdownTooLarge) return { tooLarge: true };
    if (error instanceof NotKept) return { unkept: error.where };
    throw error;
  }
};

const apply = (updates: Uint8Array[], markdown: string, blind: boolean, opened?: OpenedAndRead): ApplyAnswer => {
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
    const { blocks, size, warnings: said } = parse(markdown, opened?.quoted.trace);
    if (size > MAX_DOCUMENT) throw new MarkdownTooLarge(size);
    for (const w of said) warnings.add(w);
    if (!opened) toAgentMarkdown({ type: "doc", content: blocks });
    const nodes = nodesOf(blocks);
    opened?.quoted.trace.adopt(blocks, nodes);
    return nodes;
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
  // Antes de abrir o gravado, que assim não decide se o texto é grande demais. O maior número é o que mais ocupa. Cada
  // bloco do texto, e cada item de uma lista dele, é o que a junção pode pôr solto no documento.
  const whole = blind ? alone(LAST_CLIENT) : null;
  const loose = fresh.reduce((n, node) => n + 1 + (LISTS.includes(node.type.name) ? node.childCount : 0), 0);
  if (whole && whole.length + loose * MARK > MAX_ALONE) return { tooLarge: true };

  const size = updates.reduce((sum, u) => sum + u.length, 0);
  const answer = (made: Uint8Array[], state: Uint8Array, damaged: number): Applied => ({
    update: made.length > 1 ? Y.mergeUpdates(made) : (made[0] ?? new Uint8Array()),
    state,
    damaged: damaged > 0,
    ownWarnings,
    warnings: [...warnings],
  });

  const { doc, damaged, unreadable } = opened ?? open(updates);
  if (unreadable) return { unreadable: true };
  if (damaged) warnings.add(DAMAGED);
  if (blind && storedAloneIsTooLarge(doc, size, damaged > 0)) return { storedTooLarge: true };
  const before = Y.encodeStateVector(doc);

  // O que o servidor guarda tem de caber: o estado, ou, com um registro estragado, a mudança ao lado dos registros.
  // Quem lê recebe do servidor a recusa do que não coube ao lado deles, como sempre.
  const kept = (a: Applied) => (blind && a.damaged ? size + a.update.length : a.state.length);

  /** A junção com o gravado. `null` quando o resultado não cabe. */
  const join = (): Applied | null => {
    /** O documento gravado como quem mandou o Markdown o leu, para saber o que ele mudou. */
    const readingOf = (old: JSONContent[]): Reading[] | null => {
      let read, seen;
      try {
        // Quem chamou já leu estes mesmos blocos, com este mesmo teto: a leitura é a dele.
        if (opened && old === opened.read.content) {
          if (!opened.read.lines) return null;
          read = { markdown: opened.read.markdown, lines: opened.read.lines };
        } else read = agentLines({ type: "doc", content: old }, MAX_READING);
        // Na troca, as trocas citam posições da leitura que quem chamou fez: com outra, não se sabe o que citaram.
        if (opened && read.markdown !== opened.read.markdown) return null;
        seen = parse(read.markdown, opened?.quoted.trace);
      } catch (error) {
        // Não cabe no que se compara, ou a leitura escreve algo que aqui se recusa: não há como ter voltado igual.
        if (error instanceof MarkdownRefused || error instanceof MarkdownTooLarge) return null;
        throw error;
      }
      const nodes = nodesOf(seen.blocks).map((n) => n.toJSON() as JSONContent);
      opened?.quoted.trace.adopt(seen.blocks, nodes);
      const keys = nodes.map(keyOf);
      // Um bloco pode ser lido como vários, e vários como um: os que dividem alguma linha andam juntos.
      const out: Reading[] = [];
      let k = 0;
      for (const [i, [first, last]] of read.lines) {
        while (k < keys.length && seen.lines[k][1] <= first) k++;
        const before = out.at(-1);
        if (before && before.keys.length && k > 0 && before.lastLine >= first) before.old.push(i);
        else out.push({ old: [i], keys: [], nodes: [], lastLine: -1 });
        const group = out[out.length - 1];
        for (; k < keys.length && seen.lines[k][0] <= last; k++) {
          group.keys.push(keys[k]);
          group.nodes?.push(nodes[k]);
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
      mergeChildren(
        doc,
        doc.getXmlFragment(DOC_FIELD),
        fresh,
        rewrites,
        {
          readingOf,
          changed: (node) => {
            if ([node].flat().some(losesInMarkdown)) warnings.add(LOST);
          },
          // A troca de trechos não mexe no que não trocou.
          quoted: opened?.quoted,
        },
        opened?.read.content,
      ),
    );
    if (rewrites.any()) warnings.add(REWRITTEN);
    const joined = answer(changes, Y.encodeStateAsUpdate(doc), damaged);
    return kept(joined) <= MAX_DOCUMENT ? joined : null;
  };
  const joined = join();
  if (joined) return joined;
  if (!whole) return { tooLarge: true };

  // A junção não coube, e isso depende do que havia: para quem não pode saber, tudo sai e o texto entra inteiro, no
  // mesmo documento, o que cabe sempre depois das duas contas. O número de cópia tem de ser um que o documento não
  // conhece. A mudança é o que há agora a mais do que o gravado: do que a junção pôs, só as marcas.
  letGo();
  const fragment = doc.getXmlFragment(DOC_FIELD);
  doc.transact(() => fragment.delete(0, fragment.length));
  let client = LAST_CLIENT;
  while (doc.store.clients.has(client)) client--;
  Y.applyUpdate(doc, client === LAST_CLIENT ? whole : alone(client));
  const replaced = answer([Y.encodeStateAsUpdate(doc, before)], Y.encodeStateAsUpdate(doc), damaged);
  if (kept(replaced) > MAX_DOCUMENT) throw new Error("o texto sozinho não coube no lugar do gravado");
  return replaced;
};

/** A mesma resposta como texto, que é o que sai do interpretador: os bytes vão em base64. */
export const applyMarkdownText = (updates: Uint8Array[], markdown: string, blind = false): string => {
  const answer = applyMarkdown(updates, markdown, blind);
  return JSON.stringify("state" in answer ? { ...answer, update: toBase64(answer.update), state: toBase64(answer.state) } : answer);
};
