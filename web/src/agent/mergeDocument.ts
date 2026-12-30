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

type YChild = Y.XmlElement | Y.XmlText;
type Span = [oldFrom: number, oldTo: number, newFrom: number, newTo: number];

const attrsKey = (attrs: object | null | undefined): string => {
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
const align = (a: readonly string[], b: readonly string[], span: Span, gaps: Span[], pairs: [number, number][], rounds = 8) => {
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

/** Dentro de um trecho mudado, que bloco velho vira que bloco novo: do mesmo tipo, na ordem, o mais parecido. */
const pairUp = (old: readonly (JSONContent | JSONContent[])[], fresh: readonly PMNode[]): Map<number, number> => {
  const same = (i: number, j: number) => (old[i] as JSONContent).type === fresh[j].type.name;
  const pairs = new Map<number, number>();
  const [n, m] = [old.length, fresh.length];
  if (n * m > MAX_COMPARED) {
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
      score[i][j] = same(i, j) ? 0.01 + likeness(before[i], after[j]) : -1;
      best[i][j] = Math.max(best[i + 1][j], best[i][j + 1], score[i][j] < 0 ? 0 : score[i][j] + best[i + 1][j + 1]);
    }
  for (let i = 0, j = 0; i < n && j < m; ) {
    if (score[i][j] >= 0 && best[i][j] === score[i][j] + best[i + 1][j + 1]) pairs.set(i++, j++);
    else if (best[i][j] === best[i + 1][j]) i++;
    else j++;
  }
  return pairs;
};

/** Um trecho do documento como a leitura o mostra: os blocos gravados, por posição, e a chave de cada bloco lido deles. */
export interface Reading {
  old: number[];
  keys: string[];
  lastLine: number;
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
}

/** Um parágrafo ou título sem nada: a leitura não o mostra. */
const isBlank = (node: JSONContent | JSONContent[]) => !Array.isArray(node) && (node.type === "paragraph" || node.type === "heading") && !node.content?.some((c) => c.type !== "text" || c.text?.trim());

/**
 * O que mudou entre o documento lido e o texto novo. Um trecho só vale como não mudado inteiro: com todos os blocos
 * lidos dele no texto novo, na mesma ordem e um atrás do outro.
 */
const changedSpans = (readings: readonly Reading[], oldCount: number, newKeys: readonly string[]): Span[] => {
  const pairs: [number, number][] = [];
  const keys = readings.flatMap((r) => r.keys);
  align(keys, newKeys, [0, keys.length, 0, newKeys.length], [], pairs);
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
const shareLists = (old: readonly (JSONContent | JSONContent[])[], fresh: readonly PMNode[]): { nodes: PMNode[]; anchors: [number, number][] } => {
  /** A lista gravada de cada item novo. */
  const owner = new Map<PMNode, number>();
  for (const type of LISTS) {
    const items = old.flatMap((list, i) => (!Array.isArray(list) && list.type === type ? (list.content ?? []).map((item) => ({ item, i })) : []));
    const wanted = fresh.flatMap((list) => (list.type.name === type ? list.children : []));
    if (!items.length || !wanted.length) continue;
    const gaps: Span[] = [];
    const pairs: [number, number][] = [];
    align(items.map((x) => keyOf(x.item)), wanted.map(keyOfNode), [0, items.length, 0, wanted.length], gaps, pairs);
    for (const [a0, a1, b0, b1] of gaps)
      for (const [i, j] of pairUp(items.slice(a0, a1).map((x) => x.item), wanted.slice(b0, b1))) pairs.push([a0 + i, b0 + j]);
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

const meta = () => ({ mapping: new Map(), isOMark: new Map() }) as Parameters<typeof updateYFragment>[3];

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

/** Troca os filhos de `parent` por `fresh`. Roda dentro de uma transação. `hooks` só vale para os blocos do documento. */
export const mergeChildren = (doc: Y.Doc, parent: Y.XmlFragment, fresh: readonly PMNode[], rewrites: Rewrites, hooks?: MergeHooks, known?: JSONContent[]) => {
  const ys = parent.toArray() as YChild[];
  // `known` é o conteúdo que quem chamou já leu, quando ele tem um nó por filho.
  const old = known?.length === ys.length ? known : childrenOf(parent);
  const oldKeys = old.map(keyOf);
  const newKeys = fresh.map(keyOfNode);
  let gaps: Span[] = [];
  align(oldKeys, newKeys, [0, old.length, 0, fresh.length], gaps, []);

  /** O que a leitura não mostra: quem mandou o Markdown não tinha como saber dele, e ele fica onde está. */
  const unseen = new Set<number>();
  if (hooks && gaps.length) {
    old.forEach((node, i) => isBlank(node) && unseen.add(i));
    const wanted = new Set(newKeys);
    const readings = (mayRemain(old, fresh, gaps) ? hooks.readingOf(old as JSONContent[]) : null) ?? oldKeys.map((key, i) => ({ old: [i], keys: unseen.has(i) ? [] : [key], lastLine: 0 }));
    for (const r of readings) {
      if (!r.keys.length) for (const i of r.old) unseen.add(i);
      // O bloco que a leitura não sabe escrever pode ter vindo certo assim mesmo.
      else if (r.old.length === 1 && wanted.has(oldKeys[r.old[0]])) r.keys = [oldKeys[r.old[0]]];
    }
    const known = new Set(readings.flatMap((r) => r.old));
    old.forEach((_, i) => known.has(i) || unseen.add(i));
    gaps = changedSpans(readings, old.length, newKeys);
  }

  // Dentro de um bloco, uma linha vazia ao lado de outro conteúdo também não aparece. As do começo de um item contam
  // como mudadas: ele tem de começar por um parágrafo, e o texto novo diz qual.
  const isItem = !hooks && (parent as Y.XmlElement).nodeName === "listItem";
  const full = hooks ? -1 : old.findIndex((node) => !isBlank(node));
  if (full >= 0) {
    const from = isItem ? full : 0;
    for (const [a0, a1] of gaps) for (let i = Math.max(a0, from); i < a1; i++) if (isBlank(old[i])) unseen.add(i);
  }

  for (const [a0, a1, b0, b1] of gaps) {
    const places = Array.from({ length: a1 - a0 }, (_, k) => a0 + k).filter((i) => !unseen.has(i));
    const { nodes, anchors } = shareLists(places.map((i) => old[i]), fresh.slice(b0, b1));
    const taken = new Map<number, number>();
    let [i0, j0] = [0, 0];
    for (const [i1, j1] of [...anchors, [places.length, nodes.length]]) {
      for (const [i, j] of pairUp(places.slice(i0, i1).map((i) => old[i]), nodes.slice(j0, j1))) taken.set(j0 + j, places[i0 + i]);
      if (i1 < places.length) taken.set(j1, places[i1]);
      [i0, j0] = [i1 + 1, j1 + 1];
    }
    const kept = new Set(taken.values());
    // Num item, nada fica antes do primeiro bloco novo.
    if (isItem && b0 === 0) for (let i = a0; i < (nodes.length ? (taken.get(0) ?? a0) : a1); i++) if (unseen.delete(i)) places.push(i);
    for (const place of places) {
      if (kept.has(place)) continue;
      hooks?.changed(old[place]);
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
      last = y;
      if (keyOf(was) === keyOfNode(node)) return;
      hooks?.changed(was);
      if (node.isTextblock || node.isLeaf) {
        rewrites.turned(was, node);
        // Com quebra de linha há mais de um texto no bloco, e o que encosta numa quebra que mudou pode ser trocado.
        const texts = Array.isArray(was) || was.content?.every((c) => c.type === "text") ? [] : y.toArray().flatMap((c) => (c instanceof Y.XmlText ? [{ c, text: (c.toDelta() as { insert: unknown }[]).map((d) => d.insert).join("") }] : []));
        updateYFragment(doc, y, node, meta());
        const lost = texts.filter(({ c }) => c._item?.deleted);
        for (const { text } of lost) rewrites.gone({ type: "text", text });
        if (lost.length) rewrites.came(node);
      } else {
        setAttributes(y, node);
        mergeChildren(doc, y, node.children, rewrites, undefined, Array.isArray(was) ? undefined : was.content);
      }
    });
    insert();
  }
};
