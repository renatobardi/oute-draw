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

/** Troca os filhos de `parent` por `fresh`. Roda dentro de uma transação. `hooks` só vale para os blocos do documento. */
export const mergeChildren = (doc: Y.Doc, parent: Y.XmlFragment, fresh: readonly PMNode[], hooks?: MergeHooks, known?: JSONContent[]) => {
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
    const readings = hooks.readingOf(old as JSONContent[]) ?? oldKeys.map((key, i) => ({ old: [i], keys: unseen.has(i) ? [] : [key], lastLine: 0 }));
    for (const r of readings) {
      if (!r.keys.length) for (const i of r.old) unseen.add(i);
      // O bloco que a leitura não sabe escrever pode ter vindo certo assim mesmo.
      else if (r.old.length === 1 && wanted.has(oldKeys[r.old[0]])) r.keys = [oldKeys[r.old[0]]];
    }
    const known = new Set(readings.flatMap((r) => r.old));
    old.forEach((_, i) => known.has(i) || unseen.add(i));
    gaps = changedSpans(readings, old.length, newKeys);
  }

  for (const [a0, a1, b0, b1] of gaps) {
    const places = Array.from({ length: a1 - a0 }, (_, k) => a0 + k).filter((i) => !unseen.has(i));
    const nodes = fresh.slice(b0, b1);
    const pairs = pairUp(places.map((i) => old[i]), nodes);
    const taken = new Map([...pairs].map(([i, j]) => [j, places[i]]));
    places.forEach((place, i) => {
      hooks?.changed(old[place]);
      if (!pairs.has(i)) doc.transact((tr) => ys[place]._item?.delete(tr));
    });
    // O que entra vai logo depois do bloco anterior, sem contar posições.
    let last: YChild | null = a0 > 0 ? ys[a0 - 1] : null;
    let waiting: PMNode[] = [];
    const insert = () => {
      if (!waiting.length) return;
      const made = waiting.map((n) => new Y.XmlElement(n.type.name));
      parent.insertAfter(last, made);
      made.forEach((y, i) => updateYFragment(doc, y, waiting[i], meta()));
      last = made[made.length - 1];
      waiting = [];
    };
    nodes.forEach((node, j) => {
      const place = taken.get(j);
      if (place === undefined) return void waiting.push(node);
      insert();
      const y = ys[place] as Y.XmlElement;
      if (node.isTextblock || node.isLeaf) updateYFragment(doc, y, node, meta());
      else {
        setAttributes(y, node);
        const was = old[place];
        mergeChildren(doc, y, node.children, undefined, Array.isArray(was) ? undefined : was.content);
      }
      last = y;
    });
    insert();
  }
};
