// A regra da troca de trechos (issue #519) sobre o que ela não citou: o texto gravado fora dos `old` não sai nem é
// escrito de novo. O que uma pessoa digita ou apaga nele, ao mesmo tempo, fica onde ela mexeu; a troca que só se faria
// apagando ou recriando um bloco com texto não citado é recusada, e nada é gravado.
//
// Na primeira parte, o texto se repete ao lado do trecho (palavra, frase). Na segunda, o bloco inteiro se repete
// (parágrafo, item, item numerado, subitem, citação, linha de tabela). Na terceira, a troca parte, junta ou muda o tipo
// de um bloco. Em todas, o registro da pessoa chega depois da gravação.
import assert from "node:assert/strict";
import { test } from "node:test";

import { getSchema, type JSONContent } from "@tiptap/core";
import { prosemirrorJSONToYXmlFragment, yXmlFragmentToProsemirrorJSON } from "@tiptap/y-tiptap";
import * as Y from "yjs";

import { DOC_FIELD, Figure, baseExtensions } from "../document/schema.ts";
import { documentForAgent } from "./document.ts";
import { editDocument } from "./editDocument.ts";
import { keyOf } from "./mergeDocument.ts";

const schema = getSchema([...baseExtensions, Figure]);

const stored = (...nodes: JSONContent[]) => {
  const doc = new Y.Doc();
  doc.clientID = 4_000_000;
  prosemirrorJSONToYXmlFragment(schema, { type: "doc", content: nodes }, doc.getXmlFragment(DOC_FIELD));
  return Y.encodeStateAsUpdate(doc);
};
const opened = (client: number, ...updates: Uint8Array[]) => {
  const doc = new Y.Doc();
  doc.clientID = client;
  for (const update of updates) Y.applyUpdate(doc, update);
  return doc;
};
const contentOf = (doc: Y.Doc) => yXmlFragmentToProsemirrorJSON(doc.getXmlFragment(DOC_FIELD)).content as JSONContent[];
const textsOf = (y: Y.XmlFragment): Y.XmlText[] => y.toArray().flatMap((c) => (c instanceof Y.XmlText ? [c] : textsOf(c as Y.XmlElement)));
const plain = (text: Y.XmlText) => (text.toDelta() as { insert: unknown }[]).map((d) => (typeof d.insert === "string" ? d.insert : "")).join("");
const allTexts = (doc: Y.Doc) => textsOf(doc.getXmlFragment(DOC_FIELD));
const textWith = (doc: Y.Doc, word: string) => {
  const found = allTexts(doc).find((text) => plain(text).includes(word));
  assert.ok(found, `o documento não tem "${word}"`);
  return found;
};

const t = (text: string): JSONContent => ({ type: "text", text });
const p = (text = ""): JSONContent => (text ? { type: "paragraph", content: [t(text)] } : { type: "paragraph" });
const heading = (level: number, text: string): JSONContent => ({ type: "heading", attrs: { level }, content: [t(text)] });
const item = (...nodes: JSONContent[]): JSONContent => ({ type: "listItem", content: nodes });
const bullets = (...items: JSONContent[]): JSONContent => ({ type: "bulletList", content: items });
const numbers = (...items: JSONContent[]): JSONContent => ({ type: "orderedList", attrs: { start: 1 }, content: items });
const quote = (...nodes: JSONContent[]): JSONContent => ({ type: "blockquote", content: nodes });
const cell = (type: "tableHeader" | "tableCell", text: string): JSONContent => ({ type, attrs: { colspan: 1, rowspan: 1 }, content: [p(text)] });
const row = (...cells: JSONContent[]): JSONContent => ({ type: "tableRow", content: cells });

type Edit = { old: string; new: string };
/** Quantas vezes `old` começa no texto, contando as que se sobrepõem, como o servidor (internal/dsl/edits.go). */
const occurrences = (text: string, old: string) => {
  let n = 0;
  for (let at = text.indexOf(old); at >= 0; at = text.indexOf(old, at + 1)) n++;
  return n;
};
/** As trocas como o servidor as faz: uma depois da outra, cada `old` uma vez só no texto daquele momento. */
const swaps =
  (...edits: Edit[]) =>
  (markdown: string) => {
    for (const edit of edits) {
      assert.equal(occurrences(markdown, edit.old), 1, `a leitura tem ${JSON.stringify(edit.old)} uma vez: ${JSON.stringify(markdown)}`);
      markdown = markdown.replace(edit.old, () => edit.new);
    }
    return { text: markdown, edits };
  };
const readingOf = (base: Uint8Array) => documentForAgent([base]).markdown;

interface Person {
  name: string;
  does: (doc: Y.Doc) => void;
}

/**
 * A troca é feita e o gravado é o de antes com ela feita direto (`direct`); o que cada pessoa fez ao mesmo tempo fica
 * onde ela mexeu. Devolve o que não saiu assim.
 */
const wrong = (base: Uint8Array, edits: Edit[], direct: (doc: Y.Doc) => void, people: Person[]): string[] => {
  const got = editDocument([base], swaps(...edits)) as { state?: Uint8Array; update?: Uint8Array; unkept?: string };
  if (!got.state || !got.update) return [`não foi feita: ${JSON.stringify(got)}`];
  const wanted = () => {
    const doc = opened(4_000_001, base);
    doc.transact(() => direct(doc));
    return doc;
  };
  const out: string[] = [];
  const same = (a: Y.Doc, b: Y.Doc) => keyOf(contentOf(a)) === keyOf(contentOf(b));
  if (!same(opened(4_000_002, base, got.update), wanted())) out.push(`sem ninguém: ${keyOf(contentOf(opened(4_000_002, base, got.update)))}`);
  for (const person of people) {
    const acting = opened(4_000_003, base);
    const vector = Y.encodeStateVector(acting);
    person.does(acting);
    const typed = Y.encodeStateAsUpdate(acting, vector);
    const want = wanted();
    Y.applyUpdate(want, typed);
    if (!same(opened(4_000_002, base, got.update, typed), want)) out.push(person.name);
  }
  return out;
};

// ---- O texto se repete ao lado do trecho.

/** A troca de `[from, to)` por `put` num texto de um bloco só: o `old` é o trecho, com o mínimo ao lado para ser único. */
const editOf = (text: string, from: number, to: number, put: string): { edit: Edit; cited: [number, number] } => {
  let [a, b] = [from, to];
  // O item escreve `- ` antes do texto: o trecho tem de ser único também com esse espaço.
  while (a === b || occurrences(` ${text}`, text.slice(a, b)) !== 1) {
    if (b < text.length) b++;
    else a--;
  }
  return { edit: { old: text.slice(a, b), new: text.slice(a, from) + put + text.slice(to, b) }, cited: [a, b] };
};

const wordsIn = (text: string) => [...text.matchAll(/[^ .]+/g)].map((m) => [m.index, m.index + m[0].length] as const);

/** Uma pessoa digita depois de cada palavra que a troca não citou, e apaga cada uma. */
const peopleBeside = (text: string, [a, b]: [number, number]): Person[] =>
  wordsIn(text)
    .filter(([from, to]) => to < a || from >= b)
    .flatMap(([from, to]) => [
      { name: `digita depois de "${text.slice(from, to)}" em ${from}`, does: (doc: Y.Doc) => allTexts(doc)[0].insert(to, "XX") },
      { name: `apaga "${text.slice(from, to)}" em ${from}`, does: (doc: Y.Doc) => allTexts(doc)[0].delete(from, to - from) },
    ]);

const HOLDERS: [string, (text: string) => JSONContent[]][] = [
  ["parágrafo", (text) => [p(text)]],
  ["item", (text) => [bullets(item(p(text)))]],
];

const repeated = (name: string, text: string, from: number, to: number, put: string) =>
  HOLDERS.map(([holder, around]) => {
    const { edit, cited } = editOf(text, from, to, put);
    return {
      name: `${holder}, ${name}`,
      run: () =>
        wrong(
          stored(...around(text)),
          [edit],
          (doc) => {
            const [y] = allTexts(doc);
            if (put) y.insert(from, put);
            y.delete(from + put.length, to - from);
          },
          peopleBeside(text, cited),
        ),
    };
  });

const NOTE = "O cliente paga a conta. O cliente recebe a nota.";
const CAT = "o gato e o cachorro";
const cut = (text: string, piece: string) => [text.indexOf(piece), text.indexOf(piece) + piece.length] as const;
for (const c of [
  ...repeated("tira a primeira frase, e a segunda começa igual", NOTE, ...cut(NOTE, "O cliente paga a conta. "), ""),
  ...repeated('tira "o gato e "', CAT, ...cut(CAT, "o gato e "), ""),
])
  test(`texto repetido, ${c.name}`, () => assert.deepEqual(c.run(), []));

/** Frases feitas de poucas palavras, sempre as mesmas para a mesma semente. */
const prose = (seed: number) => {
  let state = seed;
  const pick = <T>(list: readonly T[]) => list[(state = (state * 48271) % 2147483647) % list.length];
  const sentences = Array.from({ length: 4 }, () => `O ${pick(["cliente", "banco"])} ${pick(["paga", "recebe"])} a ${pick(["conta", "nota"])}.`);
  return { sentences, text: sentences.join(" "), pick };
};

const OPERATIONS = ["tira uma frase", "tira palavras", "põe palavras"] as const;
for (const operation of OPERATIONS)
  test(`texto repetido ao acaso: ${operation}`, () => {
    const failures: string[] = [];
    for (let seed = 1; seed <= 60; seed++) {
      const { sentences, text, pick } = prose(seed);
      const words = wordsIn(text);
      let from: number, to: number, put: string;
      if (operation === "tira uma frase") {
        const k = pick([0, 1, 2]);
        from = sentences.slice(0, k).join(" ").length + (k ? 1 : 0);
        [to, put] = [from + sentences[k].length + 1, ""];
      } else {
        const k = pick([...words.keys()].slice(1, -3));
        from = words[k][0];
        [to, put] = operation === "tira palavras" ? [words[k + pick([1, 2])][0], ""] : [from, "a nota do cliente "];
      }
      for (const c of repeated(`semente ${seed}`, text, from, to, put)) failures.push(...c.run().map((f) => `${c.name} (${JSON.stringify(text)}): ${f}`));
    }
    assert.deepEqual(failures.slice(0, 5), [], `${failures.length} casos errados`);
  });

// ---- O bloco inteiro se repete.

interface Holder {
  name: string;
  make: (texts: string[]) => JSONContent[];
  /** O elemento de que cada unidade é filha. */
  parent: (doc: Y.Doc) => Y.XmlElement | Y.XmlFragment;
  /** Quantas unidades há antes da primeira que conta (o cabeçalho da tabela). */
  skip?: number;
}
const BLOCKS: Holder[] = [
  { name: "parágrafos", make: (texts) => texts.map((x) => p(x)), parent: (doc) => doc.getXmlFragment(DOC_FIELD) },
  { name: "itens", make: (texts) => [bullets(...texts.map((x) => item(p(x))))], parent: (doc) => doc.getXmlFragment(DOC_FIELD).get(0) as Y.XmlElement },
  { name: "itens numerados", make: (texts) => [numbers(...texts.map((x) => item(p(x))))], parent: (doc) => doc.getXmlFragment(DOC_FIELD).get(0) as Y.XmlElement },
  { name: "subitens", make: (texts) => [bullets(item(p("fora"), bullets(...texts.map((x) => item(p(x))))))], parent: (doc) => ((doc.getXmlFragment(DOC_FIELD).get(0) as Y.XmlElement).get(0) as Y.XmlElement).get(1) as Y.XmlElement },
  { name: "parágrafos de uma citação", make: (texts) => [quote(...texts.map((x) => p(x)))], parent: (doc) => doc.getXmlFragment(DOC_FIELD).get(0) as Y.XmlElement },
  { name: "linhas de tabela", make: (texts) => [{ type: "table", content: [row(cell("tableHeader", "a")), ...texts.map((x) => row(cell("tableCell", x)))] }], parent: (doc) => doc.getXmlFragment(DOC_FIELD).get(0) as Y.XmlElement, skip: 1 },
];

/** As linhas da leitura de cada unidade, na ordem, e o que separa a primeira da segunda. */
const unitsIn = (markdown: string) => {
  const spans: [number, number][] = [];
  let at = 0;
  for (const line of markdown.split("\n")) {
    if (/\b(um|igual|fim)\b/.test(line)) spans.push([at, at + line.length]);
    at += line.length + 1;
  }
  return { spans, separator: markdown.slice(spans[0][1], spans[1][0]) };
};

/** Digita numa unidade do documento de antes. */
const into = (holder: Holder, k: number, name: string): Person => ({
  name: `digita na unidade ${k} (${name})`,
  does: (doc) => textsOf((holder.parent(doc).get(k + (holder.skip ?? 0)) as Y.XmlElement))[0].insert(name.length, "XX"),
});

for (const holder of BLOCKS)
  for (const copies of [2, 3]) {
    const texts = ["um", ...Array<string>(copies).fill("igual"), "fim"];
    const base = stored(...holder.make(texts));
    const markdown = readingOf(base);
    const { spans, separator } = unitsIn(markdown);
    const span = (from: number, to: number) => markdown.slice(spans[from][0], spans[to][1]);
    const last = texts.length - 1;
    const copy = span(1, 1);
    const people = (cited: (k: number) => boolean) => texts.flatMap((name, k) => (cited(k) ? [] : [into(holder, k, name)]));
    const takes = (k: number) => (doc: Y.Doc) => (holder.parent(doc) as Y.XmlElement).delete(k + (holder.skip ?? 0), 1);
    const puts = (after: number) => (doc: Y.Doc) => {
      const parent = holder.parent(doc) as Y.XmlElement;
      parent.insert(after + 1 + (holder.skip ?? 0), [(parent.get(1 + (holder.skip ?? 0)) as Y.XmlElement).clone() as Y.XmlElement]);
    };

    // Tira uma cópia: o `old` leva a unidade de antes e as cópias até ela, ou ela e a unidade de depois.
    for (let k = 1; k <= copies; k++)
      test(`${holder.name}, ${copies} iguais: tira a ${k}ª`, () =>
        assert.deepEqual(wrong(base, [{ old: span(0, k), new: span(0, k - 1) }], takes(k), people((u) => u <= k)), []));
    test(`${holder.name}, ${copies} iguais: tira a última, citando o que vem depois`, () =>
      assert.deepEqual(wrong(base, [{ old: span(last - 1, last), new: span(last, last) }], takes(last - 1), people((u) => u >= last - 1)), []));

    // Põe mais uma igual, antes da primeira e depois da última.
    test(`${holder.name}, ${copies} iguais: põe mais uma antes`, () =>
      assert.deepEqual(wrong(base, [{ old: span(0, 0), new: span(0, 0) + separator + copy }], puts(0), people((u) => u === 0)), []));
    test(`${holder.name}, ${copies} iguais: põe mais uma depois`, () =>
      assert.deepEqual(wrong(base, [{ old: span(last, last), new: copy + separator + span(last, last) }], puts(last - 1), people((u) => u === last)), []));
  }

// ---- A troca que parte, junta ou muda o tipo de um bloco.

const LINE = "alfa bravo charlie delta echo fim";
const PARTS = LINE.split(" ");

/** O que a troca só faria apagando ou recriando um bloco com texto que ela não citou. */
const REFUSED: { name: string; doc: JSONContent[]; edit: Edit }[] = [
  ...[1, 2, 3].map((k) => ({ name: `parte o parágrafo depois de "${PARTS[k]}"`, doc: [p(LINE)], edit: { old: `${PARTS[k]} ${PARTS[k + 1]}`, new: `${PARTS[k]}\n\n${PARTS[k + 1]}` } })),
  { name: "parte o item", doc: [bullets(item(p(LINE)))], edit: { old: "bravo charlie", new: "bravo\n- charlie" } },
  { name: "parte o parágrafo da citação", doc: [quote(p(LINE))], edit: { old: "bravo charlie", new: "bravo\n>\n> charlie" } },
  { name: "junta dois parágrafos", doc: [p("alfa bravo"), p("charlie delta echo")], edit: { old: "bravo\n\ncharlie", new: "bravo charlie" } },
  { name: "junta dois itens", doc: [bullets(item(p("alfa bravo")), item(p("charlie delta echo")))], edit: { old: "bravo\n- charlie", new: "bravo charlie" } },
  { name: "parágrafo vira título", doc: [p(LINE)], edit: { old: "alfa", new: "# alfa" } },
  { name: "parágrafo vira item", doc: [p(LINE)], edit: { old: "alfa", new: "- alfa" } },
  { name: "parágrafo vira citação", doc: [p(LINE)], edit: { old: "alfa", new: "> alfa" } },
  { name: "título vira parágrafo", doc: [heading(2, LINE)], edit: { old: "## alfa", new: "alfa" } },
  { name: "item vira parágrafo", doc: [bullets(item(p(LINE)))], edit: { old: "- alfa", new: "alfa" } },
  { name: "item vira subitem", doc: [bullets(item(p("um")), item(p(LINE)))], edit: { old: "- alfa", new: "  - alfa" } },
  { name: "a lista inteira vira numerada", doc: [bullets(item(p(LINE)))], edit: { old: "- alfa", new: "1. alfa" } },
];
for (const c of REFUSED)
  test(`recusa, sem gravar: ${c.name}`, () => {
    const got = editDocument([stored(...c.doc)], swaps(c.edit)) as { unkept?: string; state?: Uint8Array };
    assert.equal(got.unkept ?? "feita", "uncited");
  });

/** Quem digita depois de cada uma das palavras, e apaga cada uma, onde ela estiver. */
const onWords = (words: readonly string[]): Person[] =>
  words.flatMap((word) => [
    { name: `digita depois de "${word}"`, does: (doc: Y.Doc) => textWith(doc, word).insert(plain(textWith(doc, word)).indexOf(word) + word.length, "XX") },
    { name: `apaga "${word}"`, does: (doc: Y.Doc) => textWith(doc, word).delete(plain(textWith(doc, word)).indexOf(word), word.length) },
  ]);
const root = (doc: Y.Doc) => doc.getXmlFragment(DOC_FIELD);
const paragraphOf = (text: string) => {
  const made = new Y.XmlElement("paragraph");
  made.insert(0, [new Y.XmlText(text)]);
  return made;
};
/** O que sai do primeiro texto, de `from` até o fim. */
const drop = (doc: Y.Doc, from: number) => {
  const [text] = allTexts(doc);
  text.delete(from, text.length - from);
};

test("a troca que cita tudo o que muda de bloco é feita: parte o parágrafo", () => {
  for (const k of [1, 2, 3, 4]) {
    const [head, rest] = [PARTS.slice(0, k + 1).join(" "), PARTS.slice(k + 1).join(" ")];
    assert.deepEqual(
      wrong(stored(p(LINE)), [{ old: ` ${rest}`, new: `\n\n${rest}` }], (doc) => {
        drop(doc, head.length);
        root(doc).insert(1, [paragraphOf(rest)]);
      }, onWords(PARTS.slice(0, k + 1))),
      [],
    );
  }
});

test("o espaço na ponta do parágrafo partido fica", () => {
  assert.deepEqual(
    wrong(stored(p("alfa bravo charlie delta ")), [{ old: " delta", new: "\n\ndelta" }], (doc) => {
      allTexts(doc)[0].delete("alfa bravo charlie".length, " delta".length);
      root(doc).insert(1, [paragraphOf("delta")]);
    }, onWords(["alfa", "bravo", "charlie"])),
    [],
  );
});

test("o espaço na ponta não some quando a troca parte o parágrafo entre duas palavras que cita", () => {
  assert.deepEqual(
    wrong(stored(p("alfa bravo charlie delta ")), [{ old: "charlie delta", new: "charlie\n\ndelta" }], (doc) => {
      allTexts(doc)[0].delete("alfa bravo charlie".length, " delta".length);
      root(doc).insert(1, [paragraphOf("delta")]);
    }, onWords(["alfa", "bravo"])),
    [],
  );
});

test("a troca que cita o bloco que sai é feita: junta dois parágrafos", () => {
  assert.deepEqual(
    wrong(stored(p("alfa bravo"), p("charlie delta")), [{ old: "\n\ncharlie delta", new: " charlie delta" }], (doc) => {
      allTexts(doc)[0].insert("alfa bravo".length, " charlie delta");
      root(doc).delete(1, 1);
    }, onWords(["alfa"])),
    [],
  );
});

test("a troca que cita o bloco inteiro muda o tipo dele", () => {
  assert.deepEqual(
    wrong(stored(p("um"), p(LINE)), [{ old: LINE, new: `# ${LINE}` }], (doc) => {
      root(doc).delete(1, 1);
      const made = new Y.XmlElement("heading");
      made.setAttribute("level", 1 as unknown as string);
      made.insert(0, [new Y.XmlText(LINE)]);
      root(doc).insert(1, [made]);
    }, onWords(["um"])),
    [],
  );
});

test("o nível do título muda sem escrever o título de novo", () => {
  assert.deepEqual(
    wrong(stored(heading(2, LINE)), [{ old: "## alfa", new: "### alfa" }], (doc) => (root(doc).get(0) as Y.XmlElement).setAttribute("level", 3 as unknown as string), onWords(PARTS)),
    [],
  );
});

test("o item que recua não mexe no vizinho: o que se digita nele e o espaço na ponta ficam", () => {
  const list = (doc: Y.Doc) => root(doc).get(0) as Y.XmlElement;
  assert.deepEqual(
    wrong(stored(bullets(item(p("zero ")), item(p("alfa bravo charlie")), item(p("fora")))), [{ old: "- alfa bravo charlie", new: "  - alfa bravo charlie" }], (doc) => {
      const inner = new Y.XmlElement("bulletList");
      inner.insert(0, [(list(doc).get(1) as Y.XmlElement).clone() as Y.XmlElement]);
      list(doc).delete(1, 1);
      (list(doc).get(0) as Y.XmlElement).insert(1, [inner]);
    }, onWords(["zero", "fora"])),
    [],
  );
});

test("o item citado passa para uma lista numerada, e o outro fica na lista dele", () => {
  assert.deepEqual(
    wrong(stored(bullets(item(p("um")), item(p(LINE)))), [{ old: "- um", new: "1. um" }], (doc) => {
      (root(doc).get(0) as Y.XmlElement).delete(0, 1);
      const made = new Y.XmlElement("orderedList");
      made.setAttribute("start", 1 as unknown as string);
      const one = new Y.XmlElement("listItem");
      one.insert(0, [paragraphOf("um")]);
      made.insert(0, [one]);
      root(doc).insert(0, [made]);
    }, onWords(PARTS)),
    [],
  );
});
