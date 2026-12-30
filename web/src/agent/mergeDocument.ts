// Leva o documento gravado ao conteúdo novo pela menor mudança que dá: o que não mudou continua sendo o mesmo
// conteúdo no Yjs, e o que alguém escreve nele ao mesmo tempo não se perde (issue #517).
//
// O `updateYFragment` do editor compara os blocos pela ponta: com um parágrafo novo no começo e outra mudança no
// fim, ele reescreveria cada bloco do meio com o texto do vizinho. Aqui os blocos iguais são achados antes, e ele só
// cuida do texto de cada bloco que mudou.
import type { JSONContent } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import { updateYFragment, yXmlFragmentToProsemirrorJSON } from "@tiptap/y-tiptap";
import * as Y from "yjs";

import { mergeText, startComparing } from "./mergeText.ts";
import type { Quoted } from "./quoted.ts";

type YChild = Y.XmlElement | Y.XmlText;
type Span = [oldFrom: number, oldTo: number, newFrom: number, newTo: number];

export const attrsKey = (attrs: object | null | undefined): string => {
  let out = "";
  for (const name of Object.keys(attrs ?? {}).sort()) {
    const value = (attrs as Record<string, unknown>)[name];
    if (value !== null && value !== undefined) out += `${JSON.stringify(name)}:${JSON.stringify(value)},`;
  }
  return out;
};
const joinKey = (type: string | undefined, attrs: object | null | undefined, marks: readonly string[], text: string | undefined, children: readonly string[]) =>
  `${type}{${attrsKey(attrs)}}<${marks.length > 1 ? [...marks].sort().join() : marks.join()}>${text ? JSON.stringify(text) : ""}[${children.join()}]`;

/** As chaves já feitas: a de um bloco leva as dos filhos, e cada uma é usada de novo quando se desce até eles. */
const made = new WeakMap<object, string>();
const once = <T extends object>(node: T, make: () => string): string => {
  let key = made.get(node);
  if (key === undefined) made.set(node, (key = make()));
  return key;
};

/** O mesmo conteúdo dá sempre a mesma chave: atributo ou conteúdo vazio não conta, e a ordem de atributos e marcas também não. */
export const keyOf = (node: JSONContent | JSONContent[]): string =>
  once(node, () =>
    Array.isArray(node)
      ? node.map(keyOf).join()
      : joinKey(node.type, node.attrs, (node.marks ?? []).map((m) => `${m.type}{${attrsKey(m.attrs)}}`), node.text, (node.content ?? []).map(keyOf)),
  );
/** A mesma chave, de um nó do editor. */
const keyOfNode = (node: PMNode): string =>
  once(node, () => joinKey(node.type.name, node.attrs, node.marks.map((m) => `${m.type.name}{${attrsKey(m.attrs)}}`), node.text, node.children.map(keyOfNode)));

/** Os filhos de um trecho do Yjs, um a um, como o editor os lê. */
export const childrenOf = (y: Y.XmlFragment) => yXmlFragmentToProsemirrorJSON(y).content as (JSONContent | JSONContent[])[];

/** A maior sequência crescente, em posições de `list`. */
const increasing = (list: readonly number[]): number[] => {
  const tails: number[] = [];
  const before = new Array<number>(list.length).fill(-1);
  list.forEach((value, i) => {
    let lo = 0;
    let hi = tails.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (list[tails[mid]] < value) lo = mid + 1;
      else hi = mid;
    }
    if (lo) before[i] = tails[lo - 1];
    tails[lo] = i;
  });
  const out: number[] = [];
  for (let i = tails.at(-1) ?? -1; i >= 0; i = before[i]) out.push(i);
  return out.reverse();
};

/**
 * Os pares de iguais entre `a` e `b`, na ordem, e em `gaps` o que sobrou entre eles. As pontas iguais saem primeiro;
 * no meio, o que é único dos dois lados serve de âncora. O tempo cresce com o tamanho, e não com o quadrado dele.
 */
export const align = (a: readonly string[], b: readonly string[], span: Span, gaps: Span[], pairs: [number, number][], rounds = 8) => {
  let [a0, a1, b0, b1] = span;
  while (a0 < a1 && b0 < b1 && a[a0] === b[b0]) pairs.push([a0++, b0++]);
  while (a0 < a1 && b0 < b1 && a[a1 - 1] === b[b1 - 1]) pairs.push([--a1, --b1]);
  if (a0 === a1 && b0 === b1) return;
  const places = new Map<string, { inA: number; inB: number; a: number; b: number }>();
  const at = (key: string) => {
    let place = places.get(key);
    if (!place) places.set(key, (place = { inA: 0, inB: 0, a: 0, b: 0 }));
    return place;
  };
  if (rounds > 0 && a0 < a1 && b0 < b1) {
    for (let i = a0; i < a1; i++) Object.assign(at(a[i]), { a: i }).inA++;
    for (let i = b0; i < b1; i++) Object.assign(at(b[i]), { b: i }).inB++;
  }
  const unique = [...places.values()].filter((p) => p.inA === 1 && p.inB === 1).sort((x, y) => x.a - y.a);
  const anchors = increasing(unique.map((p) => p.b)).map((i) => unique[i]);
  if (!anchors.length) {
    gaps.push([a0, a1, b0, b1]);
    return;
  }
  for (const next of anchors) {
    align(a, b, [a0, next.a, b0, next.b], gaps, pairs, rounds - 1);
    pairs.push([next.a, next.b]);
    [a0, b0] = [next.a + 1, next.b + 1];
  }
  align(a, b, [a0, a1, b0, b1], gaps, pairs, rounds - 1);
};

/**
 * `align` sem cruzar os pares certos (`forced`): o que está entre dois deles é alinhado só entre si. O par certo de
 * chaves iguais é um par; o outro fica no trecho mudado, com o que está em volta.
 */
const alignAround = (a: readonly string[], b: readonly string[], forced: readonly [number, number][], pairs: [number, number][]) => {
  let [a0, b0] = [0, 0];
  for (const [a1, b1] of [...forced, [a.length, b.length]]) {
    align(a, b, [a0, a1, b0, b1], [], pairs);
    if (a1 < a.length && a[a1] === b[b1]) pairs.push([a1, b1]);
    [a0, b0] = [a1 + 1, b1 + 1];
  }
};

/** Os trechos entre os pares, em `[de, até)` dos dois lados. */
const between = (pairs: readonly [number, number][], n: number, m: number): Span[] => {
  const out: Span[] = [];
  let [a0, b0] = [0, 0];
  for (const [a1, b1] of [...[...pairs].sort(([x], [y]) => x - y), [n, m]]) {
    if (a0 < a1 || b0 < b1) out.push([a0, a1, b0, b1]);
    [a0, b0] = [a1 + 1, b1 + 1];
  }
  return out;
};

const textOf = (node: JSONContent | JSONContent[]): string => (Array.isArray(node) ? node.map(textOf).join("") : (node.text ?? "") + (node.content ? textOf(node.content) : ""));

/** O quanto o começo e o fim de dois textos são iguais, de 0 a 1. */
const likeness = (a: string, b: string) => {
  const most = Math.min(a.length, b.length);
  let same = 0;
  while (same < most && a[same] === b[same]) same++;
  let end = 0;
  while (end < most - same && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  return (same + end) / Math.max(1, a.length, b.length);
};

/** Acima disto, os blocos de um trecho mudado são pareados pela ordem, sem procurar o mais parecido. */
const MAX_COMPARED = 2_500;
const SAMPLE = 200;

/**
 * Dentro de um trecho mudado, que bloco velho vira que bloco novo: do mesmo tipo, na ordem, o mais parecido. Com
 * `strict`, o trecho grande demais para comparar que tem bloco igual dos dois lados e mudou de tamanho é recusado: pela
 * ordem, um bloco que não mudou receberia o texto do vizinho.
 */
const pairUp = (old: readonly (JSONContent | JSONContent[])[], fresh: readonly PMNode[], strict = false, forced: readonly [number, number][] = []): Map<number, number> => {
  if (forced.length) {
    // Os pares certos primeiro, e o resto é pareado entre eles.
    const out = new Map<number, number>();
    let [i0, j0] = [0, 0];
    for (const [i1, j1] of [...forced, [old.length, fresh.length]]) {
      for (const [i, j] of pairUp(old.slice(i0, i1), fresh.slice(j0, j1), strict)) out.set(i0 + i, j0 + j);
      if (i1 < old.length && (old[i1] as JSONContent).type === fresh[j1].type.name) out.set(i1, j1);
      [i0, j0] = [i1 + 1, j1 + 1];
    }
    return out;
  }
  const same = (i: number, j: number) => (old[i] as JSONContent).type === fresh[j].type.name;
  const pairs = new Map<number, number>();
  const [n, m] = [old.length, fresh.length];
  if (n * m > MAX_COMPARED) {
    if (strict && n !== m) {
      const keys = new Set(fresh.map(keyOfNode));
      if (old.some((o) => keys.has(keyOf(o)))) throw new NotKept("many");
    }
    for (let i = 0; i < Math.min(n, m); i++) if (same(i, i)) pairs.set(i, i);
    return pairs;
  }
  const sample = (text: string) => (text.length > 2 * SAMPLE ? text.slice(0, SAMPLE) + text.slice(-SAMPLE) : text);
  const before = old.map((o) => sample(textOf(o)));
  const after = fresh.map((f) => sample(f.textContent));
  const best = Array.from({ length: n + 1 }, () => new Float64Array(m + 1));
  const score = Array.from({ length: n }, () => new Float64Array(m));
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--) {
      // Na troca, o bloco que voltou como era vale mais que o parecido: sem texto, dois iguais não se parecem em nada.
      score[i][j] = !same(i, j) ? -1 : strict && keyOf(old[i]) === keyOfNode(fresh[j]) ? 2 : 0.01 + likeness(before[i], after[j]);
      best[i][j] = Math.max(best[i + 1][j], best[i][j + 1], score[i][j] < 0 ? 0 : score[i][j] + best[i + 1][j + 1]);
    }
  for (let i = 0, j = 0; i < n && j < m; ) {
    if (score[i][j] >= 0 && best[i][j] === score[i][j] + best[i + 1][j + 1]) pairs.set(i++, j++);
    else if (best[i][j] === best[i + 1][j]) i++;
    else j++;
  }
  return pairs;
};

/**
 * Um trecho do documento como a leitura o mostra: os blocos gravados, por posição, e a chave de cada bloco lido deles.
 * `nodes` são esses blocos lidos, um por chave.
 */
export interface Reading {
  old: number[];
  keys: string[];
  nodes?: JSONContent[];
  lastLine: number;
}

/**
 * A junção parou: mudaria algo que o texto novo não mudou. Só acontece na troca de trechos. `where` diz o que impede: o
 * bloco que a leitura junta a outro ou reparte ("block"), os filhos de um bloco que a leitura não devolve um a um
 * ("inside"), a leitura que não dá para comparar ("reading"), blocos iguais demais entre as trocas ("many"), uma quebra
 * de linha posta no meio de um texto ou tirada de entre dois ("break"), o texto de um bloco grande demais para comparar
 * ("text") e o que nenhum `old` citou, que sairia ou seria escrito de novo ("uncited").
 */
export class NotKept extends Error {
  readonly where: "block" | "inside" | "reading" | "many" | "break" | "text" | "uncited";
  constructor(where: NotKept["where"]) {
    super(`a junção mudaria o que o texto novo não mudou (${where})`);
    this.where = where;
  }
}

/**
 * As palavras de um texto, separadas por um espaço: ir para Markdown e voltar mexe em espaço, formatação e pontuação.
 * Um texto só de símbolos (`...`) não tem palavra nenhuma, e vale como está.
 */
const wordsOf = (text: string) => ` ${text.replace(SYMBOLS, " ").trim() || text.replace(/\s+/g, "")} `;
const SYMBOLS = /[\s!-/:-@[-`{-~]+/g;

/** Só as letras: uma marca que a leitura escreve torto põe um asterisco no meio de uma palavra. */
const lettersOf = (words: string) => words.replaceAll(" ", "");
/** `text` está em `all`, os dois em palavras. Um texto muito curto precisa estar como palavra, ou estaria em qualquer lugar. */
const contains = (all: string, letters: string, text: string) => all.includes(text) || (text.length > 5 && letters.includes(lettersOf(text)));

/** As palavras de cada parágrafo, título ou bloco de código, na ordem. */
const textblocksOf = (node: JSONContent | JSONContent[], out: string[] = []): string[] => {
  if (Array.isArray(node)) for (const n of node) textblocksOf(n, out);
  else if (node.type === "text") out.push(wordsOf(node.text ?? ""));
  else if (node.content?.some((c) => c.type === "text")) out.push(wordsOf(node.content.map((c) => (c.type === "text" ? c.text : " ")).join("")));
  else for (const n of node.content ?? []) textblocksOf(n, out);
  return out;
};

/**
 * O que a junção apagou e o que escreveu, para saber se algum texto foi apagado num lugar e escrito em outro: aí, o
 * que alguém digitava nele ao mesmo tempo se perde, e quem mandou o Markdown precisa saber.
 */
export class Rewrites {
  private deleted = new Set<string>();
  private replaced = new Set<string>();
  private written: string[] = [];
  private raw = "";

  gone(node: JSONContent | JSONContent[]) {
    for (const text of textblocksOf(node)) if (text.trim()) this.deleted.add(text);
  }
  came(node: PMNode) {
    textblocksOf(node.toJSON() as JSONContent, this.written);
    this.raw += node.textContent.replace(/\s+/g, "");
  }
  /** Um texto que virou outro no mesmo lugar guarda o que se digita nele, mas pode ter ficado com o do vizinho. */
  turned(from: JSONContent | JSONContent[], to: PMNode) {
    if (textOf(from) === to.textContent) return;
    const before = textblocksOf(from);
    const at = this.written.length;
    this.came(to);
    if (before.length === 1 && before[0] !== this.written[at] && before[0].trim()) this.replaced.add(before[0]);
  }
  /** Algum texto que saiu de um lugar está em outro. */
  any(): boolean {
    if (!this.deleted.size && !this.replaced.size) return false;
    if (this.written.some((text) => this.replaced.has(text))) return true;
    const all = this.written.join("");
    const letters = lettersOf(all);
    for (const text of this.deleted) if (contains(all, letters, text) || (!text.replace(SYMBOLS, "") && this.raw.includes(text.trim()))) return true;
    return false;
  }
}

export interface MergeHooks {
  /**
   * O documento como quem mandou o Markdown o leu, na ordem. Um trecho pode ter um bloco lido como vários, ou vários
   * lidos como um; sem chave nenhuma, é o que a leitura não mostra. `null` quando não dá para comparar.
   */
  readingOf(old: JSONContent[]): Reading[] | null;
  /** Um bloco gravado que foi mudado ou apagado. */
  changed(node: JSONContent | JSONContent[]): void;
  /**
   * O que as trocas citaram, na troca de trechos: o que o texto novo não mudou tem de ficar como está gravado, e o que
   * nenhum `old` citou não sai nem é escrito de novo. Sem como garantir, a junção para com `NotKept`.
   */
  quoted?: Quoted;
}

/** Para os filhos de um bloco, na junção de `strict`: o bloco como foi lido, e a quem avisar do que é reescrito. */
interface Seen {
  read?: JSONContent;
  quoted: Quoted;
  changed(node: JSONContent | JSONContent[]): void;
}

/** Só as letras de um bloco: é o que a leitura não muda, mesmo quando escreve espaço, quebra ou formatação de outro jeito. */
const lettersIn = (node: JSONContent | JSONContent[]) => lettersOf(wordsOf(textOf(node)));

/**
 * Os filhos gravados de um bloco e os do mesmo bloco como foi lido, um a um: o mesmo tipo e as mesmas letras. O
 * parágrafo vazio ao lado de outro conteúdo não aparece na leitura e fica sem par. As listas do mesmo tipo que estão
 * juntas são lidas como uma só, e repartem os itens dela pela conta dos seus. `null` quando não dá para parear: a
 * leitura tirou conteúdo de um filho, juntou dois ou mudou o tipo de algum.
 */
const pairSeen = (old: readonly (JSONContent | JSONContent[])[], read: readonly JSONContent[]): (JSONContent | undefined)[] | null => {
  const alike = (o: JSONContent | JSONContent[], r: JSONContent) => !Array.isArray(o) && o.type === r.type && lettersIn(o) === lettersIn(r);
  if (old.length === read.length && old.every((o, i) => alike(o, read[i]))) return [...read];
  const out = new Array<JSONContent | undefined>(old.length).fill(undefined);
  /** O filho lido da vez, e quantos itens dele, se é lista, já foram repartidos. */
  let [k, used] = [0, 0];
  for (let i = 0; i < old.length; i++) {
    const [o, r] = [old[i], read[k]];
    if (isBlank(o)) continue;
    if (!r || Array.isArray(o)) return null;
    if (LISTS.includes(r.type ?? "") && o.type === r.type) {
      const [items, own] = [r.content ?? [], o.content?.length ?? 0];
      // O número em que começa a segunda lista não aparece na leitura: fica o dela.
      const piece = { ...r, attrs: used ? { ...r.attrs, ...o.attrs } : r.attrs, content: items.slice(used, used + own) };
      if (used + own > items.length || lettersIn(o) !== lettersIn(piece)) return null;
      out[i] = piece;
      used += own;
      if (used === items.length) [k, used] = [k + 1, 0];
      continue;
    }
    if (used || !alike(o, r)) return null;
    out[i] = r;
    k++;
  }
  return k === read.length && !used ? out : null;
};

/**
 * O bloco lido de cada bloco gravado do documento. Um trecho de um bloco lido como um tem esse. As listas do mesmo tipo
 * lidas como uma só repartem os itens dela pela conta dos seus. O resto fica sem: a leitura juntou ou repartiu blocos.
 */
const seenBlocks = (old: readonly (JSONContent | JSONContent[])[], readings: readonly Reading[]): (JSONContent | undefined)[] => {
  const out = new Array<JSONContent | undefined>(old.length).fill(undefined);
  for (const { old: places, nodes } of readings) {
    if (nodes?.length !== 1) continue;
    const [read] = nodes;
    if (places.length === 1) {
      out[places[0]] = read;
      continue;
    }
    const lists = places.map((i) => old[i] as JSONContent);
    const items = read.content ?? [];
    if (!LISTS.includes(read.type ?? "") || lists.some((list) => list.type !== read.type) || lists.reduce((n, list) => n + (list.content?.length ?? 0), 0) !== items.length) continue;
    let at = 0;
    for (const i of places) {
      const list = old[i] as JSONContent;
      // O número em que começa a segunda lista não aparece na leitura: fica o dela.
      out[i] = { ...read, attrs: at ? { ...read.attrs, ...list.attrs } : read.attrs, content: items.slice(at, (at += list.content?.length ?? 0)) };
    }
  }
  return out;
};

/** Um parágrafo ou título sem nada: a leitura não o mostra. */
const isBlank = (node: JSONContent | JSONContent[]) => !Array.isArray(node) && (node.type === "paragraph" || node.type === "heading") && !node.content?.some((c) => c.type !== "text" || c.text?.trim());

/**
 * O que mudou entre o documento lido e o texto novo. Um trecho só vale como não mudado inteiro: com todos os blocos
 * lidos dele no texto novo, na mesma ordem e um atrás do outro.
 */
const changedSpans = (readings: readonly Reading[], oldCount: number, newKeys: readonly string[], forced: readonly [number, number][] = []): Span[] => {
  const pairs: [number, number][] = [];
  const keys = readings.flatMap((r) => r.keys);
  // Os pares certos são de blocos gravados: valem para os lidos como um bloco só, um por um.
  const to = new Map(forced);
  const sure: [number, number][] = [];
  let first = 0;
  for (const { old, keys: own } of readings) {
    const j = old.length === 1 && own.length === 1 ? to.get(old[0]) : undefined;
    if (j !== undefined) sure.push([first, j]);
    first += own.length;
  }
  alignAround(keys, newKeys, sure, pairs);
  const place = new Map(pairs);
  const out: Span[] = [];
  let [k, a, b] = [0, 0, 0];
  for (const { old, keys: own } of readings) {
    const from = place.get(k);
    const kept = from !== undefined && own.every((_, i) => place.get(k + i) === from + i);
    k += own.length;
    if (!own.length || !kept) continue;
    if (a < old[0] || b < from) out.push([a, old[0], b, from]);
    [a, b] = [old[old.length - 1] + 1, from + own.length];
  }
  if (a < oldCount || b < newKeys.length) out.push([a, oldCount, b, newKeys.length]);
  return out;
};

/** As listas, que a junção reparte entre as gravadas: um pedaço para cada. */
export const LISTS = ["bulletList", "orderedList"];

/**
 * Reparte as listas novas entre as gravadas, item a item: a leitura escreve como uma só as listas do mesmo tipo que
 * estão juntas, ou só com uma linha vazia entre elas (`old` vem sem as linhas vazias). O item novo fica na lista do item
 * anterior. Entre listas com outro conteúdo no meio não se reparte: juntá-las foi o que o agente pediu. Devolve os
 * blocos novos já repartidos e os pares certos de lista gravada e nova, na ordem.
 */
const shareLists = (old: readonly (JSONContent | JSONContent[])[], fresh: readonly PMNode[], strict = false, quoted?: Quoted): { nodes: PMNode[]; anchors: [number, number][] } => {
  /** A lista gravada de cada item novo. */
  const owner = new Map<PMNode, number>();
  for (const type of LISTS) {
    const items = old.flatMap((list, i) => (!Array.isArray(list) && list.type === type ? (list.content ?? []).map((item) => ({ item, i })) : []));
    const wanted = fresh.flatMap((list) => (list.type.name === type ? list.children : []));
    if (!items.length || !wanted.length) continue;
    const pairs: [number, number][] = [];
    const sure = quoted?.forced(items.map((x) => x.item), wanted) ?? [];
    alignAround(items.map((x) => keyOf(x.item)), wanted.map(keyOfNode), sure, pairs);
    for (const [a0, a1, b0, b1] of between(pairs, items.length, wanted.length)) {
      const inGap = sure.filter(([i]) => i >= a0 && i < a1).map(([i, j]): [number, number] => [i - a0, j - b0]);
      for (const [i, j] of pairUp(items.slice(a0, a1).map((x) => x.item), wanted.slice(b0, b1), strict, inGap)) pairs.push([a0 + i, b0 + j]);
    }
    for (const [i, j] of pairs) owner.set(wanted[j], items[i].i);
  }
  /** As duas listas gravadas são lidas como uma. */
  const together = (a: number, b: number) => old.slice(Math.min(a, b), Math.max(a, b) + 1).every((n) => (n as JSONContent).type === (old[a] as JSONContent).type);
  const nodes: PMNode[] = [];
  const found: [number, number][] = [];
  const size = new Map<number, number>();
  for (const node of fresh) {
    const first = LISTS.includes(node.type.name) ? node.children.find((item) => owner.has(item)) : undefined;
    if (!first) {
      nodes.push(node);
      continue;
    }
    const pieces: { list: number; items: PMNode[] }[] = [];
    let list = owner.get(first) as number;
    for (const item of node.children) {
      const own = owner.get(item) ?? list;
      if (own !== list && together(own, list)) list = own;
      const last = pieces.at(-1);
      if (last?.list === list) last.items.push(item);
      else pieces.push({ list, items: [item] });
    }
    pieces.forEach((piece, i) => {
      // O número em que começa a segunda lista não aparece na leitura: fica o dela.
      const attrs = i ? { ...node.attrs, ...(old[piece.list] as JSONContent).attrs } : node.attrs;
      nodes.push(pieces.length > 1 ? node.type.create(attrs, piece.items) : node);
      // Uma lista partida em duas continua sendo a do pedaço maior.
      const before = found.findIndex(([o]) => o === piece.list);
      if (before >= 0 && (size.get(piece.list) ?? 0) >= piece.items.length) return;
      if (before >= 0) found.splice(before, 1);
      size.set(piece.list, piece.items.length);
      found.push([piece.list, nodes.length - 1]);
    });
  }
  found.sort(([a], [b]) => a - b);
  return { nodes, anchors: increasing(found.map(([, j]) => j)).map((i) => found[i]) };
};

export const meta = () => ({ mapping: new Map(), isOMark: new Map() }) as Parameters<typeof updateYFragment>[3];

const setAttributes = (y: Y.XmlElement, node: PMNode) => {
  const stored = y.getAttributes() as Record<string, unknown>;
  for (const [name, value] of Object.entries(node.attrs)) {
    if (value === null || value === undefined) {
      if (name in stored) y.removeAttribute(name);
    } else if (JSON.stringify(stored[name]) !== JSON.stringify(value)) y.setAttribute(name, value as string);
  }
  for (const name of Object.keys(stored)) if (!(name in node.attrs)) y.removeAttribute(name);
};

/**
 * Algum bloco gravado dos trechos que mudaram pode estar no texto novo: sem isso, não adianta ler o documento de volta.
 * A conta só vale para um documento grande e um texto novo bem menor, que é quando ler de volta custa mais que o resto.
 */
const mayRemain = (old: readonly (JSONContent | JSONContent[])[], fresh: readonly PMNode[], gaps: readonly Span[]) => {
  const letters = lettersOf(fresh.map((n) => textblocksOf(n.toJSON() as JSONContent).join("")).join(""));
  const stored = old.reduce((sum, node) => sum + textOf(node).length, 0);
  if (stored < 20_000 || letters.length * 4 > stored) return true;
  const figures = fresh.some((n) => n.type.name === "figure");
  return gaps.some(([a0, a1]) => {
    for (let i = a0; i < a1; i++) {
      const node = old[i];
      const type = Array.isArray(node) ? "" : node.type;
      if (isBlank(node) || type === "horizontalRule" || (type === "figure" && !figures)) continue;
      // Uma parte basta: a leitura pode partir o bloco.
      const texts = textblocksOf(node);
      if (!texts.some((text) => text.trim()) || texts.some((text) => text.trim() && letters.includes(lettersOf(text)))) return true;
    }
    return false;
  });
};

/**
 * Troca os filhos de `parent` por `fresh`. Roda dentro de uma transação. `hooks` só vale para os blocos do documento, e
 * `inside`, para os filhos de um deles.
 *
 * Sem `quoted`, é a gravação do texto inteiro (issue #517): nos blocos do documento, o que mudou se decide entre a
 * leitura e o texto novo; dentro de um bloco que mudou, entre o gravado e o texto novo.
 *
 * Com `quoted`, é a troca de trechos (issue #519), e a comparação é entre a leitura e o texto novo em todos os níveis: o
 * bloco, o item, a linha e a célula que foram lidos iguais ao que voltou ficam como estão gravados, com os atributos
 * deles, mesmo que o Markdown não os devolva iguais (um espaço no fim, uma célula que junta colunas). Onde a leitura
 * não dá um bloco para cada bloco gravado, não se sabe o que mudou, e a junção para com `NotKept`.
 *
 * Nela, o que nenhum `old` citou não sai nem é escrito de novo, em nenhum nível (quoted.ts): o bloco gravado é pareado
 * com o bloco novo em que isso está, só é apagado o que foi citado por inteiro e só vira outro o bloco que o tem todo.
 */
export const mergeChildren = (doc: Y.Doc, parent: Y.XmlFragment, fresh: readonly PMNode[], rewrites: Rewrites, hooks?: MergeHooks, known?: JSONContent[], inside?: Seen) => {
  const ys = parent.toArray() as YChild[];
  // `known` é o conteúdo que quem chamou já leu, quando ele tem um nó por filho.
  const old = known?.length === ys.length ? known : childrenOf(parent);
  const quoted = hooks?.quoted ?? inside?.quoted;
  const strict = !!quoted;
  if (hooks?.quoted) startComparing();
  /** Com `strict`, só é avisado o que é mesmo reescrito ou apagado, em qualquer nível. */
  const changed = hooks?.changed ?? inside?.changed;
  const newKeys = fresh.map(keyOfNode);
  /** Com `strict`, cada bloco gravado como foi lido, quando se sabe. */
  let seen = inside?.read ? pairSeen(old, inside.read.content ?? []) : null;
  /** O mesmo, com onde cada coisa está na leitura (quoted.ts). */
  let shown = seen;
  const oldKeys = old.map(keyOf);
  if (seen) {
    // O bloco que voltou como está gravado também não mudou.
    const wanted = new Set(newKeys);
    seen.forEach((read, i) => read && !wanted.has(oldKeys[i]) && (oldKeys[i] = keyOf(read)));
  }
  /** Os pares certos: o bloco gravado com algo fora de todo `old` é o bloco novo em que isso está. */
  let sure = (shown && quoted?.forced(shown, fresh)) || [];
  const same: [number, number][] = [];
  alignAround(oldKeys, newKeys, sure, same);
  let gaps = between(same, old.length, fresh.length);
  if (strict && !hooks && gaps.length && !seen) throw new NotKept("inside");

  /** O que a leitura não mostra: quem mandou o Markdown não tinha como saber dele, e ele fica onde está. */
  const unseen = new Set<number>();
  if (hooks && gaps.length) {
    old.forEach((node, i) => isBlank(node) && unseen.add(i));
    const wanted = new Set(newKeys);
    const read = strict || mayRemain(old, fresh, gaps) ? hooks.readingOf(old as JSONContent[]) : null;
    if (strict && !read) throw new NotKept("reading");
    const readings: Reading[] = read ?? oldKeys.map((key, i) => ({ old: [i], keys: unseen.has(i) ? [] : [key], lastLine: 0 }));
    if (quoted) {
      shown = seenBlocks(old, readings);
      sure = quoted.forced(shown, fresh);
    }
    for (const r of readings) {
      if (!r.keys.length) for (const i of r.old) unseen.add(i);
      // O bloco que a leitura não sabe escrever pode ter vindo certo assim mesmo.
      else if (r.old.length === 1 && wanted.has(oldKeys[r.old[0]])) [r.keys, r.nodes] = [[oldKeys[r.old[0]]], [old[r.old[0]] as JSONContent]];
    }
    if (strict) seen = seenBlocks(old, readings);
    const known = new Set(readings.flatMap((r) => r.old));
    old.forEach((_, i) => known.has(i) || unseen.add(i));
    gaps = changedSpans(readings, old.length, newKeys, sure);
  }

  // Dentro de um bloco, uma linha vazia ao lado de outro conteúdo também não aparece. As do começo de um item contam
  // como mudadas: ele tem de começar por um parágrafo, e o texto novo diz qual.
  const isItem = !hooks && (parent as Y.XmlElement).nodeName === "listItem";
  const full = hooks ? -1 : old.findIndex((node) => !isBlank(node));
  if (full >= 0) {
    const from = isItem ? full : 0;
    for (const [a0, a1] of gaps) for (let i = Math.max(a0, from); i < a1; i++) if (isBlank(old[i])) unseen.add(i);
  }

  /** O bloco como quem mandou o texto o viu, para achar o par dele: o lido, se é do tipo do gravado. */
  const viewOf = (i: number) => {
    const [was, read] = [old[i], seen?.[i]];
    return read && !Array.isArray(was) && read.type === was.type ? read : was;
  };
  /** Sem o bloco lido não se sabe se o texto novo mudou este: com `strict`, não se mexe nele. */
  const touch = (i: number) => {
    if (strict && !seen?.[i]) throw new NotKept("block");
  };

  for (const [a0, a1, b0, b1] of gaps) {
    const places = Array.from({ length: a1 - a0 }, (_, k) => a0 + k).filter((i) => !unseen.has(i));
    const { nodes, anchors } = shareLists(places.map(viewOf), fresh.slice(b0, b1), strict, quoted);
    const taken = new Map<number, number>();
    let [i0, j0] = [0, 0];
    for (const [i1, j1] of [...anchors, [places.length, nodes.length]]) {
      const own = places.slice(i0, i1);
      const forced = quoted?.forced(own.map((i) => shown?.[i]), nodes.slice(j0, j1));
      for (const [i, j] of pairUp(own.map(viewOf), nodes.slice(j0, j1), strict, forced)) taken.set(j0 + j, places[i0 + i]);
      if (i1 < places.length) taken.set(j1, places[i1]);
      [i0, j0] = [i1 + 1, j1 + 1];
    }
    const kept = new Set(taken.values());
    // Num item, nada fica antes do primeiro bloco novo.
    if (isItem && b0 === 0) for (let i = a0; i < (nodes.length ? (taken.get(0) ?? a0) : a1); i++) if (unseen.delete(i)) places.push(i);
    for (const place of places) {
      if (kept.has(place)) continue;
      touch(place);
      // O que nenhum `old` citou não sai.
      const read = shown?.[place];
      if (quoted && read && !quoted.whole(read)) throw new NotKept("uncited");
      changed?.(old[place]);
      rewrites.gone(old[place]);
      doc.transact((tr) => ys[place]._item?.delete(tr));
    }
    // O que entra vai logo depois do bloco anterior, sem contar posições.
    let last: YChild | null = a0 > 0 ? ys[a0 - 1] : null;
    let waiting: PMNode[] = [];
    const insert = () => {
      if (!waiting.length) return;
      const made = waiting.map((n) => new Y.XmlElement(n.type.name));
      parent.insertAfter(last, made);
      made.forEach((y, i) => updateYFragment(doc, y, waiting[i], meta()));
      waiting.forEach((n) => rewrites.came(n));
      last = made[made.length - 1];
      waiting = [];
    };
    nodes.forEach((node, j) => {
      const place = taken.get(j);
      if (place === undefined) return void waiting.push(node);
      insert();
      const y = ys[place] as Y.XmlElement;
      const was = old[place];
      const read = seen?.[place];
      last = y;
      const key = keyOfNode(node);
      if (keyOf(was) === key || (read && keyOf(read) === key)) return;
      touch(place);
      // Nem é escrito de novo noutro bloco: o que o gravado tem fora de todo `old` tem de estar neste.
      const before = shown?.[place];
      if (quoted && before && !quoted.keeps(before, node)) throw new NotKept("uncited");
      const whole = node.isTextblock || node.isLeaf;
      if (quoted && node.isTextblock) {
        // O bloco de texto da troca: só o que mudou entre a leitura e o texto novo é mexido, no texto e nos atributos.
        if (!before || before.type !== node.type.name) throw new NotKept("block");
        rewrites.turned(was, node);
        if (attrsKey(before.attrs) !== attrsKey(node.attrs)) {
          changed?.({ type: before.type, attrs: Array.isArray(was) ? undefined : was.attrs });
          setAttributes(y, node);
        }
        mergeText(doc, y, before, node, quoted, (erased) => changed?.({ type: "paragraph", content: erased }));
        return;
      }
      if (!strict || whole) changed?.(was);
      if (whole) {
        rewrites.turned(was, node);
        // Com quebra de linha há mais de um texto no bloco, e o que encosta numa quebra que mudou pode ser trocado.
        const texts = Array.isArray(was) || was.content?.every((c) => c.type === "text") ? [] : y.toArray().flatMap((c) => (c instanceof Y.XmlText ? [{ c, text: (c.toDelta() as { insert: unknown }[]).map((d) => d.insert).join("") }] : []));
        updateYFragment(doc, y, node, meta());
        const lost = texts.filter(({ c }) => c._item?.deleted);
        for (const { text } of lost) rewrites.gone({ type: "text", text });
        if (lost.length) rewrites.came(node);
      } else {
        // Com `strict`, se os atributos lidos e os do texto novo são todos iguais, ficam os gravados; se algum difere,
        // todos são escritos de novo.
        if (!strict || !read || attrsKey(read.attrs) !== attrsKey(node.attrs)) setAttributes(y, node);
        const below = quoted && changed ? { read: before?.type === node.type.name ? before : undefined, quoted, changed } : undefined;
        mergeChildren(doc, y, node.children, rewrites, undefined, Array.isArray(was) ? undefined : was.content, below);
      }
    });
    insert();
  }
};
