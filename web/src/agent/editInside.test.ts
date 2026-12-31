// A regra da troca de trechos (issue #519) dentro do bloco do trecho e ao lado de itens vazios: só o que as trocas
// citam muda. No parágrafo do trecho, o que está entre duas trocas e o espaço das pontas ficam como estão gravados; o que
// uma pessoa digita ou apaga ali ao mesmo tempo fica onde ela mexeu. Num item ou numa linha de tabela sem texto, o que a
// pessoa digita fica nele, com qualquer par de trocas ao lado.
//
// O que varia, na primeira parte: a forma do texto gravado que o Markdown não devolve igual (espaço no fim, no começo,
// dois espaços no meio, espaço dentro de um negrito, espaço antes de uma quebra de linha, link), onde o bloco está
// (parágrafo, título, item de lista, célula, citação, código), as trocas (uma ou duas no mesmo bloco: muda, tira ou põe
// palavras) e o que a pessoa faz (digita depois de cada palavra que a troca não citou, apaga cada uma, digita no começo e
// no fim do bloco), com o registro dela chegando depois da gravação.
//
// Na segunda: a lista ou tabela (lista, lista numerada, sublista, tabela), as trocas em dois itens com texto (põe um
// item depois, tira o item, muda o item; uma ou as duas) e o item vazio, ou com texto, em que a pessoa digita.
import assert from "node:assert/strict";
import { test } from "node:test";

import { getSchema, type JSONContent } from "@tiptap/core";
import { prosemirrorJSONToYXmlFragment, yXmlFragmentToProsemirrorJSON } from "@tiptap/y-tiptap";
import * as Y from "yjs";

import { DOC_FIELD, Figure, baseExtensions } from "../document/schema.ts";
import { editDocument, type Replace } from "./editDocument.ts";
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
/** Onde a palavra está: o texto e a posição nele. */
const find = (doc: Y.Doc, word: string) => {
  for (const text of textsOf(doc.getXmlFragment(DOC_FIELD))) {
    const at = plain(text).indexOf(word);
    if (at >= 0) return { text, at };
  }
  throw new Error(`o documento não tem "${word}"`);
};
/** A palavra vira outra no lugar dela, com a formatação que tinha. */
const reword = (doc: Y.Doc, word: string, fresh: string) => {
  const { text, at } = find(doc, word);
  text.insert(at + 1, fresh);
  text.delete(at, 1);
  text.delete(at + fresh.length, word.length - 1);
};

const t = (text: string, ...marks: JSONContent[]): JSONContent => ({ type: "text", text, ...(marks.length ? { marks } : {}) });
const br: JSONContent = { type: "hardBreak" };
const p = (...nodes: JSONContent[]): JSONContent => ({ type: "paragraph", content: nodes });
const item = (...nodes: JSONContent[]): JSONContent => ({ type: "listItem", content: nodes });
const bullets = (...items: JSONContent[]): JSONContent => ({ type: "bulletList", content: items });
const numbers = (...items: JSONContent[]): JSONContent => ({ type: "orderedList", attrs: { start: 1 }, content: items });
const cell = (type: "tableHeader" | "tableCell", ...nodes: JSONContent[]): JSONContent => ({ type, attrs: { colspan: 1, rowspan: 1 }, content: nodes });
const row = (...cells: JSONContent[]): JSONContent => ({ type: "tableRow", content: cells });
const table = (...rows: JSONContent[]): JSONContent => ({ type: "table", content: rows });
const heads = row(cell("tableHeader", p(t("a"))), cell("tableHeader", p(t("b"))));

/** As trocas, feitas uma depois da outra no Markdown lido: cada `old` está lá uma vez só. */
const swaps =
  (...pairs: [old: string, fresh: string][]) =>
  (markdown: string) => {
    for (const [old, fresh] of pairs) {
      assert.equal(markdown.split(old).length, 2, `a leitura tem "${old}" uma vez: ${JSON.stringify(markdown)}`);
      markdown = markdown.replace(old, fresh);
    }
    return { text: markdown, edits: pairs.map(([old, fresh]) => ({ old, new: fresh })) };
  };

/** Quantas combinações há e quantas foram recusadas: nenhuma destas pode ser. */
const counts = { combinations: 0, refused: 0 };

interface Person {
  name: string;
  /** O que a pessoa faz, no documento de antes. `false` quando não há o que fazer aqui. */
  does: (doc: Y.Doc) => boolean;
}

/**
 * Uma troca num documento, e cada coisa que uma pessoa pode fazer ao mesmo tempo: o que fica gravado é o documento de
 * antes com as trocas feitas direto nele (`direct`) e com o que a pessoa fez.
 */
const check = (name: string, doc: JSONContent[], replace: Replace, direct: (doc: Y.Doc) => void, people: Person[]) => {
  const base = stored(...doc);
  let made: { update: Uint8Array; state: Uint8Array } | { refused: string } | undefined;
  const answer = () => {
    if (!made) {
      const got = editDocument([base], replace);
      made = "state" in got ? { update: got.update as Uint8Array, state: got.state as Uint8Array } : { refused: JSON.stringify(got) };
      if ("refused" in made) counts.refused++;
    }
    assert.ok(!("refused" in made), `não foi feita: ${"refused" in made ? made.refused : ""}`);
    return made;
  };
  const wanted = () => {
    const doc = opened(4_000_001, base);
    doc.transact(() => direct(doc));
    return doc;
  };
  counts.combinations++;
  test(`${name}, sem mais ninguém`, () => {
    const { update, state } = answer();
    assert.equal(keyOf(contentOf(opened(4_000_002, base, update))), keyOf(contentOf(wanted())), "a troca mudou o que não citou");
    assert.equal(keyOf(contentOf(opened(4_000_002, state))), keyOf(contentOf(wanted())), "o estado não é o gravado com a troca");
  });
  for (const person of people) {
    const acting = opened(4_000_003, base);
    const before = Y.encodeStateVector(acting);
    if (!person.does(acting)) continue;
    const typed = Y.encodeStateAsUpdate(acting, before);
    counts.combinations++;
    test(`${name}, e a pessoa ${person.name}`, () => {
      const { update } = answer();
      const want = wanted();
      Y.applyUpdate(want, typed);
      assert.equal(keyOf(contentOf(opened(4_000_002, base, update, typed))), keyOf(contentOf(want)), "o que a pessoa fez não ficou onde ela fez");
    });
  }
};

// ---- Dentro do bloco do trecho.

const WORDS = ["alfa", "bravo", "charlie", "delta", "echo", "fim"];
const bold = { type: "bold" };
const link = { type: "link", attrs: { href: "https://example.com/a" } };

const SHAPES: { name: string; content: JSONContent[] }[] = [
  { name: "sem espaço na ponta", content: [t("alfa bravo charlie delta echo fim")] },
  { name: "espaço no fim", content: [t("alfa bravo charlie delta echo fim ")] },
  { name: "espaço no começo", content: [t(" alfa bravo charlie delta echo fim")] },
  { name: "espaço nas duas pontas e dois no meio", content: [t(" alfa bravo charlie  delta echo fim ")] },
  { name: "negrito com o espaço dentro", content: [t("alfa "), t("bravo ", bold), t("charlie delta echo fim")] },
  { name: "espaço antes de uma quebra de linha", content: [t("alfa bravo charlie "), br, t("delta echo fim")] },
  { name: "link", content: [t("alfa "), t("bravo charlie", link), t(" delta echo fim")] },
];

const PLACES: { name: string; around: (content: JSONContent[]) => JSONContent[]; only?: number }[] = [
  { name: "parágrafo", around: (c) => [p(t("vizinho de cima")), p(...c), p(t("vizinho de baixo"))] },
  { name: "título", around: (c) => [{ type: "heading", attrs: { level: 2 }, content: c.filter((n) => n.type === "text") }, p(t("vizinho de baixo"))] },
  { name: "item de lista", around: (c) => [bullets(item(p(t("vizinho de cima"))), item(p(...c)), item(p(t("vizinho de baixo"))))] },
  { name: "célula", around: (c) => [table(heads, row(cell("tableCell", p(...c)), cell("tableCell", p(t("vizinho")))))] },
  { name: "citação", around: (c) => [{ type: "blockquote", content: [p(...c), p(t("vizinho de baixo"))] }] },
  // O código não tem formatação nem quebra: só as formas de espaço.
  { name: "código", around: (c) => [{ type: "codeBlock", attrs: { language: null }, content: [t(c.map((n) => n.text ?? "").join(""))] }], only: 4 },
];

/** Uma troca numa palavra: o que se faz no Markdown, o mesmo feito direto no documento, e a palavra que ela cita. */
interface Swap {
  word: number;
  pair: [string, string];
  direct: (doc: Y.Doc) => void;
}
const change = (word: number): Swap => ({ word, pair: [WORDS[word], `NOVO${word}`], direct: (doc) => reword(doc, WORDS[word], `NOVO${word}`) });
const remove = (word: number): Swap => ({
  word,
  pair: [`${WORDS[word]} `, ""],
  direct: (doc) => {
    const { text, at } = find(doc, WORDS[word]);
    text.delete(at, WORDS[word].length + 1);
  },
});
const put = (word: number): Swap => ({
  word,
  pair: [WORDS[word], `${WORDS[word]} e mais`],
  direct: (doc) => {
    const { text, at } = find(doc, WORDS[word]);
    text.insert(at + WORDS[word].length, " e mais");
  },
});
const EDITS: { name: string; swaps: Swap[] }[] = [
  { name: "muda a primeira", swaps: [change(0)] },
  { name: "muda a do meio", swaps: [change(3)] },
  { name: "muda a última", swaps: [change(5)] },
  { name: "tira uma", swaps: [remove(4)] },
  { name: "põe palavras", swaps: [put(3)] },
  { name: "muda a primeira e a última", swaps: [change(0), change(5)] },
  { name: "muda a primeira e a do meio", swaps: [change(0), change(3)] },
  { name: "muda a do meio e a última", swaps: [change(3), change(5)] },
  { name: "tira uma e muda a primeira", swaps: [remove(4), change(0)] },
  { name: "põe palavras e tira uma", swaps: [put(2), remove(4)] },
];

/** O bloco do trecho: o que tem a primeira palavra. */
const blockOf = (doc: Y.Doc) => find(doc, WORDS[0]).text.parent as Y.XmlElement;
const peopleFor = (cited: Set<number>): Person[] => [
  ...WORDS.flatMap((word, k): Person[] =>
    cited.has(k)
      ? []
      : [
          {
            name: `digita depois de "${word}"`,
            does: (doc) => {
              const { text, at } = find(doc, word);
              text.insert(at + word.length, "X");
              return true;
            },
          },
          {
            name: `apaga "${word}"`,
            does: (doc) => {
              const { text, at } = find(doc, word);
              text.delete(at, word.length);
              return true;
            },
          },
        ],
  ),
  {
    name: "digita no começo do bloco",
    does: (doc) => {
      const [first] = textsOf(blockOf(doc) as unknown as Y.XmlFragment);
      first.insert(0, "S");
      return true;
    },
  },
  {
    name: "digita no fim do bloco",
    does: (doc) => {
      const last = textsOf(blockOf(doc) as unknown as Y.XmlFragment).at(-1) as Y.XmlText;
      last.insert(last.length, "Z");
      return true;
    },
  },
];

for (const place of PLACES)
  for (const shape of SHAPES.slice(0, place.only))
    for (const edit of EDITS)
      check(
        `${place.name}, ${shape.name}: ${edit.name}`,
        place.around(shape.content),
        swaps(...edit.swaps.map((s) => s.pair)),
        (doc) => edit.swaps.forEach((s) => s.direct(doc)),
        peopleFor(new Set(edit.swaps.map((s) => s.word))),
      );

// ---- Ao lado de itens e linhas sem texto.

/** O item ou a linha de tabela em que o texto está. */
const unitOf = (text: Y.XmlText): Y.XmlElement => {
  for (let up = text.parent; up instanceof Y.XmlElement; up = up.parent) if (up.nodeName === "listItem" || up.nodeName === "tableRow") return up;
  throw new Error("o texto não está num item nem numa linha");
};
const placeOf = (unit: Y.XmlElement) => (unit.parent as Y.XmlElement).toArray().indexOf(unit);
type Edit = { old: string; new: string };
/** A troca da linha do Markdown que tem a palavra pelas que `make` devolve. */
const lineWith = (markdown: string, word: string, make: (line: string) => string[]): Edit => {
  const line = markdown.split("\n").find((each) => each.includes(word));
  assert.ok(line !== undefined, `a leitura tem "${word}": ${JSON.stringify(markdown)}`);
  return { old: `${line}\n`, new: make(line).map((each) => `${each}\n`).join("") };
};
/** As trocas de cada uma, feitas uma depois da outra. */
const oneByOne =
  (edits: LineEdit[]): Replace =>
  (markdown) => {
    const made = edits.map((e) => {
      const edit = e.onText(markdown);
      assert.equal(markdown.split(edit.old).length, 2, `a leitura tem ${JSON.stringify(edit.old)} uma vez: ${JSON.stringify(markdown)}`);
      markdown = markdown.replace(edit.old, () => edit.new);
      return edit;
    });
    return { text: markdown, edits: made };
  };

interface LineEdit {
  name: string;
  onText: (markdown: string) => Edit;
  direct: (doc: Y.Doc) => void;
}
const lineEdits = (word: string): LineEdit[] => [
  {
    name: `põe um item depois de "${word}"`,
    onText: (markdown) => lineWith(markdown, word, (line) => [line, line.replace(word, `depois de ${word}`)]),
    direct: (doc) => {
      const unit = unitOf(find(doc, word).text);
      const copy = unit.clone() as Y.XmlElement;
      (unit.parent as Y.XmlElement).insert(placeOf(unit) + 1, [copy]);
      const [text] = textsOf(copy as unknown as Y.XmlFragment);
      text.insert(0, "depois de ");
    },
  },
  {
    name: `tira "${word}"`,
    onText: (markdown) => lineWith(markdown, word, () => []),
    direct: (doc) => {
      const unit = unitOf(find(doc, word).text);
      (unit.parent as Y.XmlElement).delete(placeOf(unit), 1);
    },
  },
  {
    name: `muda "${word}"`,
    // Do começo da linha até a palavra: na tabela ela aparece de novo na célula ao lado.
    onText: (markdown) => {
      const old = markdown.slice(markdown.lastIndexOf("\n", markdown.indexOf(word)) + 1, markdown.indexOf(word) + word.length);
      return { old, new: old.replace(word, `mudado ${word.toUpperCase()}`) };
    },
    direct: (doc) => reword(doc, word, `mudado ${word.toUpperCase()}`),
  },
];

const [first, second] = [lineEdits("alvoA"), lineEdits("alvoB")];
const LINE_EDITS: LineEdit[][] = [...first.map((e) => [e]), ...second.map((e) => [e]), ...first.flatMap((a) => second.map((b) => [a, b]))];

/** Os itens: dois com texto que as trocas citam, dois vazios entre eles e um que ninguém cita. */
const TEXTS = ["zero", "alvoA", "", "", "alvoB"];
const listItems = () => TEXTS.map((text) => item(text ? p(t(text)) : p()));
const HOLDERS = ([
  { name: "lista", doc: [bullets(...listItems())] },
  { name: "lista numerada", doc: [numbers(...listItems())] },
  { name: "sublista", doc: [bullets(item(p(t("fora")), bullets(...listItems())), item(p(t("outro"))))] },
  { name: "tabela", doc: [table(heads, ...TEXTS.map((text) => row(cell("tableCell", text ? p(t(text)) : p()), cell("tableCell", text ? p(t(`ao lado de ${text}`)) : p()))))] },
] as { name: string; doc: JSONContent[] }[]).map((holder) => ({
  ...holder,
  /** O parágrafo de cada item vazio, ou o da primeira célula de cada linha vazia, na ordem. */
  empties: (doc: Y.Doc) => {
    const units = (unitOf(find(doc, "zero").text).parent as Y.XmlElement).toArray() as Y.XmlElement[];
    const paragraph = (el: Y.XmlElement): Y.XmlElement => (el.nodeName === "paragraph" ? el : paragraph(el.get(0) as Y.XmlElement));
    return units.filter((unit) => !textsOf(unit as unknown as Y.XmlFragment).some((text) => text.length)).map(paragraph);
  },
}));

for (const holder of HOLDERS)
  for (const edits of LINE_EDITS)
    check(
      `${holder.name}: ${edits.map((e) => e.name).join(" e ")}`,
      holder.doc,
      oneByOne(edits),
      (doc) => edits.forEach((e) => e.direct(doc)),
      [
        ...[0, 1].map(
          (k): Person => ({
            name: `digita no ${k ? "segundo" : "primeiro"} vazio`,
            does: (doc) => {
              holder.empties(doc)[k].insert(0, [new Y.XmlText("pessoa")]);
              return true;
            },
          }),
        ),
        {
          name: 'digita depois de "zero"',
          does: (doc) => {
            const { text } = find(doc, "zero");
            text.insert(4, " pessoa");
            return true;
          },
        },
      ],
    );

// ---- O que entra ao lado de um espaço que a leitura do Markdown não devolve.
//
// O que varia: o que o gravado tem antes da palavra trocada (começo do bloco, depois de uma quebra de linha, no meio,
// com nenhum, um ou dois espaços) e depois dela (nada, espaço no fim, mais palavras, quebra de linha, dois espaços); a
// formatação; onde o bloco está; o que entra (colado antes, palavra antes, colado depois, palavra depois, dos dois
// lados, a palavra trocada, palavras que repetem letras da velha); o que o `old` cita (a palavra, a linha); e o que a
// pessoa faz na beira do trecho. O gravado esperado é o de antes com a mesma mudança feita direto na palavra.

const attrsAt = (text: Y.XmlText, at: number) => {
  let from = 0;
  for (const op of text.toDelta() as { insert: string; attributes?: Record<string, unknown> }[]) {
    if (at < from + op.insert.length) return op.attributes ?? {};
    from += op.insert.length;
  }
  return {};
};

/** Antes da palavra, no bloco. */
const BEFORE: { name: string; nodes: JSONContent[] }[] = [
  { name: "no começo", nodes: [] },
  { name: "com um espaço no começo", nodes: [t(" ")] },
  { name: "com dois espaços no começo", nodes: [t("  ")] },
  { name: "depois de outra palavra", nodes: [t("um ")] },
  { name: "depois de dois espaços no meio", nodes: [t("um  ")] },
  { name: "depois de uma quebra", nodes: [t("um"), br] },
  { name: "depois de uma quebra e um espaço", nodes: [t("um"), br, t(" ")] },
  { name: "depois de uma quebra e dois espaços", nodes: [t("um "), br, t("  ")] },
];
/** Depois dela. */
const AFTER: { name: string; nodes: JSONContent[] }[] = [
  { name: "no fim", nodes: [] },
  { name: "com um espaço no fim", nodes: [t(" ")] },
  { name: "antes de outra palavra", nodes: [t(" fim")] },
  { name: "antes de dois espaços e outra palavra", nodes: [t("  fim ")] },
  { name: "antes de um espaço e uma quebra", nodes: [t(" "), br, t("fim")] },
];
/** Os textos encostados viram um só, como o editor os guarda. */
const joined = (nodes: JSONContent[]) =>
  nodes.reduce<JSONContent[]>((out, node) => {
    const last = out.at(-1);
    if (node.type === "text" && last?.type === "text" && keyOf({ ...last, text: "" }) === keyOf({ ...node, text: "" })) out[out.length - 1] = { ...last, text: `${last.text}${node.text}` };
    else out.push(node);
    return out;
  }, []);

/** O que entra: a palavra nova e a mesma coisa feita no gravado, na palavra que está em `at`. */
interface Entry {
  name: string;
  word: string;
  fresh: string;
  /** Onde entra e o quê; a troca da palavra inteira sai e entra. */
  puts: [at: number, text: string][];
  cut?: number;
}
const before = (word: string, text: string): Entry => ({ name: `"${word}" vira "${text}${word}"`, word, fresh: `${text}${word}`, puts: [[0, text]] });
const after = (word: string, text: string): Entry => ({ name: `"${word}" vira "${word}${text}"`, word, fresh: `${word}${text}`, puts: [[word.length, text]] });
const ENTRIES: Entry[] = [
  before("feito", "des"),
  before("feito", "não "),
  before("porta", "com"),
  before("ano", "pl"),
  before("ler", "re"),
  before("1", "2"),
  after("feito", "s"),
  after("feito", " já"),
  { name: '"feito" vira "desfeitos"', word: "feito", fresh: "desfeitos", puts: [[0, "des"], [5, "s"]] },
  { name: '"feito" vira "NOVO"', word: "feito", fresh: "NOVO", puts: [[1, "NOVO"]], cut: 5 },
];
const enter = (entry: Entry) => (doc: Y.Doc) => {
  const { text, at } = find(doc, entry.word);
  const attributes = attrsAt(text, at);
  for (const [offset, insert] of [...entry.puts].reverse()) text.insert(at + offset, insert, attributes);
  if (entry.cut) {
    text.delete(at, 1);
    text.delete(at + entry.fresh.length, entry.cut - 1);
  }
};

const WHERE: { name: string; around: (content: JSONContent[]) => JSONContent[] }[] = [
  { name: "parágrafo", around: (c) => [p(...c)] },
  { name: "segundo parágrafo", around: (c) => [p(t("cima")), p(...c)] },
  { name: "título", around: (c) => [{ type: "heading", attrs: { level: 2 }, content: c }, p(t("baixo"))] },
  { name: "item", around: (c) => [bullets(item(p(t("cima"))), item(p(...c)))] },
  { name: "citação", around: (c) => [{ type: "blockquote", content: [p(...c)] }] },
  { name: "célula", around: (c) => [table(heads, row(cell("tableCell", p(...c)), cell("tableCell", p(t("vizinho")))))] },
];

/** A linha da leitura que tem a palavra é citada inteira. */
const wholeLine =
  (entry: Entry): Replace =>
  (markdown) => {
    const old = markdown.split("\n").find((line) => line.includes(entry.word)) as string;
    const fresh = old.replace(entry.word, entry.fresh);
    assert.equal(markdown.split(old).length, 2, `a leitura tem ${JSON.stringify(old)} uma vez: ${JSON.stringify(markdown)}`);
    return { text: markdown.replace(old, () => fresh), edits: [{ old, new: fresh }] };
  };

/** O que a pessoa faz. Onde ela digitaria no mesmo ponto em que o agente põe algo, a ordem das duas é do Yjs. */
const edgePeople = (entry: Entry, nodes: JSONContent[], head: JSONContent[], tail: JSONContent[]): Person[] => {
  const puts = (at: number) => entry.puts.some(([offset]) => offset === at && !entry.cut);
  const texts = (doc: Y.Doc) => textsOf(find(doc, entry.word).text.parent as unknown as Y.XmlFragment);
  const people: Person[] = [];
  if (head.length || !puts(0))
    people.push({
      name: "digita no começo do bloco",
      does: (doc) => (texts(doc)[0].insert(0, "S"), true),
    });
  if (tail.length || !puts(entry.word.length))
    people.push({
      name: "digita no fim do bloco",
      does: (doc) => {
        const last = texts(doc).at(-1) as Y.XmlText;
        last.insert(last.length, "Z");
        return true;
      },
    });
  if (!puts(0) && head.length)
    people.push({
      name: "digita logo antes da palavra",
      does: (doc) => {
        const { text, at } = find(doc, entry.word);
        text.insert(at, "A", attrsAt(text, at));
        return true;
      },
    });
  for (const word of ["um", "fim"])
    if (nodes.some((node) => node.text?.includes(word))) {
      people.push({
        name: `apaga "${word}"`,
        does: (doc) => {
          const { text, at } = find(doc, word);
          text.delete(at, word.length);
          return true;
        },
      });
    }
  return people;
};

const edge = (name: string, doc: JSONContent[], entry: Entry, people: Person[]) => {
  check(`${name}, ${entry.name}, citando a palavra`, doc, swaps([entry.word, entry.fresh]), enter(entry), people);
  check(`${name}, ${entry.name}, citando a linha`, doc, wholeLine(entry), enter(entry), []);
};
// Cada forma do espaço com cada entrada, num parágrafo; e cada lugar do bloco com cada forma, com as duas primeiras.
for (const head of BEFORE)
  for (const tail of AFTER)
    for (const entry of ENTRIES) {
      const nodes = joined([...head.nodes, t(entry.word), ...tail.nodes]);
      edge(`parágrafo, ${head.name}, ${tail.name}`, [p(...nodes)], entry, edgePeople(entry, nodes, head.nodes, tail.nodes));
    }
for (const where of WHERE.slice(1))
  for (const head of BEFORE)
    for (const tail of where.name === "título" || where.name === "célula" ? AFTER.slice(0, 4) : AFTER)
      for (const entry of ENTRIES.slice(0, 2)) {
        // O título e a célula não têm quebra.
        if ((where.name === "título" || where.name === "célula") && head.nodes.includes(br)) continue;
        const nodes = joined([...head.nodes, t(entry.word), ...tail.nodes]);
        edge(`${where.name}, ${head.name}, ${tail.name}`, where.around(nodes), entry, edgePeople(entry, nodes, head.nodes, tail.nodes));
      }
// Dentro de um negrito e de um link, o espaço escondido leva a formatação.
for (const mark of [bold, link])
  for (const head of BEFORE.slice(1, 3))
    for (const entry of ENTRIES) edge(`${mark.type}, ${head.name}`, [p(t(`${head.nodes[0].text}${entry.word}`, mark), t(" fim"))], entry, []);

// O espaço duplo de uma célula a leitura mostra como um só: sai inteiro quando a troca tira o espaço que aparece, e
// nunca fica no meio do texto novo. O `new` que só acrescenta antes ou depois o deixa de um lado, inteiro.
const JOINS: [old: string, fresh: string, want: (gap: string) => string[]][] = [
  ["um feito", "umfeito", () => ["umfeito fim"]],
  ["um feito", "um-feito", () => ["um-feito fim"]],
  ["um feito", "um, feito", (gap) => [`um,${gap}feito fim`]],
  // O leitor troca a tabulação da célula por um espaço: nada mudou.
  ["um feito", "um\tfeito", (gap) => [`um${gap}feito fim`]],
  ["um feito", "um", () => ["um fim"]],
  ["um feito", "feito", () => ["feito fim"]],
  ["um feito", "dois desfeito", (gap) => [`dois${gap}desfeito fim`]],
  ["um feito", "um feitos", (gap) => [`um${gap}feitos fim`]],
  ["um feito", "um e feito", (gap) => [`um${gap}e feito fim`, `um e${gap}feito fim`]],
];
const cellText = (content: JSONContent[]) => (content[0].content as JSONContent[])[1].content?.[0].content?.[0].content?.map((n) => n.text).join("");
for (const gap of ["  ", "   "])
  for (const [old, fresh, want] of JOINS) {
    const base = stored(table(heads, row(cell("tableCell", p(t(`um${gap}feito fim`))), cell("tableCell", p(t("vizinho"))))));
    counts.combinations++;
    test(`célula com ${gap.length} espaços no meio: "${old}" vira ${JSON.stringify(fresh)}`, () => {
      const got = editDocument([base], swaps([old, fresh])) as { state: Uint8Array };
      const text = cellText(contentOf(opened(4_000_002, got.state))) as string;
      assert.ok(want(gap).includes(text), JSON.stringify(text));
    });
  }
// A linha que entra antes de um bloco que começa por espaço: a quebra é um limite, e o espaço fica depois dela.
for (const head of BEFORE.slice(1, 3).concat(BEFORE.slice(6))) {
  const nodes = joined([...head.nodes, t("feito fim")]);
  const space = nodes.at(-1) as JSONContent;
  counts.combinations++;
  test(`parágrafo, ${head.name}: uma linha entra antes de "feito"`, () => {
    const got = editDocument([stored(p(...nodes))], swaps(["feito", "zero  \nfeito"])) as { state: Uint8Array };
    assert.equal(keyOf(contentOf(opened(4_000_002, got.state))), keyOf([p(...joined([...nodes.slice(0, -1), t("zero"), br, space]))]));
  });
}

// ---- Várias trocas na mesma linha: o que cada uma põe fica do lado do que ela citou.
//
// O que varia: quantas palavras a linha tem, o que se faz com cada uma (fica, sai, vira outra, ganha letras coladas antes
// ou depois, ganha uma palavra antes ou depois), a ordem das trocas, o lugar do bloco, os espaços que a leitura não
// devolve (nas pontas, ao lado de uma quebra, depois da marca do título, do item e da citação) e o que uma pessoa faz
// numa palavra que ficou ou na ponta. O esperado é o gravado com a mesma mudança feita direto em cada palavra: o espaço
// que ninguém citou fica onde está, e nunca entra no meio de uma palavra nem sai do lado dela.

interface Op {
  name: string;
  fresh: (word: string, k: number) => string | null;
}
const OPS: Op[] = [
  { name: "fica", fresh: () => null },
  { name: "sai", fresh: () => "" },
  { name: "vira outra", fresh: (_, k) => `Z${"abc"[k]}` },
  { name: "ganha prefixo", fresh: (word) => `re${word}` },
  { name: "ganha sufixo", fresh: (word) => `${word}s` },
  { name: "ganha palavra antes", fresh: (word) => `x ${word}` },
  { name: "ganha palavra depois", fresh: (word) => `${word} y` },
];

const LINES = [
  ["Prazo", "final"],
  ["Versão", "1", "interna"],
  ["comprar", "pão", "hoje"],
  ["um", "prazo", "final"],
  ["alfa", "bravo", "charlie"],
];

interface Spread {
  name: string;
  /** O que há entre duas palavras; um espaço, quando não dito. */
  gap?: string;
  /** O que o gravado tem antes e depois das palavras, no mesmo texto. */
  lead: string;
  trail: string;
  around: (line: JSONContent[]) => JSONContent[];
}
const titled = (line: JSONContent[]): JSONContent[] => [{ type: "heading", attrs: { level: 2 }, content: line }, p(t("baixo"))];
const listed = (line: JSONContent[]): JSONContent[] => [bullets(item(p(t("cima"))), item(p(...line)))];
const quotedBlock = (line: JSONContent[]): JSONContent[] => [{ type: "blockquote", content: [p(...line)] }];
const celled = (line: JSONContent[]): JSONContent[] => [table(heads, row(cell("tableCell", p(...line)), cell("tableCell", p(t("vizinho")))))];
const between = (before: string, after: string) => (line: JSONContent[]) => [p(t(`cima${before}`), br, ...line, br, t(`${after}baixo`))];
const alone = (line: JSONContent[]) => [p(...line)];

const SPREADS: Spread[] = [
  { name: "parágrafo", lead: "", trail: "", around: alone },
  { name: "parágrafo com espaço nas pontas", lead: " ", trail: " ", around: alone },
  { name: "título", lead: "", trail: "", around: titled },
  { name: "título com espaços depois da marca", lead: "  ", trail: "", around: titled },
  // Com mais de um, tiradas duas palavras, o Markdown passaria a ler a linha como código.
  { name: "item com um espaço depois da marca", lead: " ", trail: "", around: listed },
  // Com mais de um, tiradas duas palavras, o Markdown passaria a ler a linha como código.
  { name: "citação com um espaço depois da marca", lead: " ", trail: "", around: quotedBlock },
  { name: "célula", lead: "", trail: "", around: celled },
  { name: "célula com espaço nas pontas", lead: " ", trail: " ", around: celled },
  { name: "parágrafo com dois espaços entre as palavras", lead: "", trail: "", gap: "  ", around: alone },
  { name: "célula com dois espaços entre as palavras", lead: "", trail: "", gap: "  ", around: celled },
  { name: "linha entre quebras", lead: "", trail: "", around: between("", "") },
  { name: "linha entre quebras, com espaços ao lado delas", lead: "  ", trail: " ", around: between(" ", " ") },
];

/** O texto do Yjs que tem a primeira das palavras, e onde cada uma começa nele. */
const linePlaces = (doc: Y.Doc, line: string, lead: number, words: string[], gap: number) => {
  const text = textsOf(doc.getXmlFragment(DOC_FIELD)).find((each) => plain(each).includes(line)) as Y.XmlText;
  let at = plain(text).indexOf(line) + lead;
  return { text, starts: words.map((word) => [at, (at += word.length + gap)][0]) };
};

const combine = (size: number): number[][] => (size ? combine(size - 1).flatMap((head) => OPS.map((_, k) => [...head, k])) : [[]]);

const manyEdits = (spread: Spread, words: string[], ops: number[], backwards: boolean, withPeople: boolean, atEdges: boolean) => {
  const fresh = words.map((word, k) => OPS[ops[k]].fresh(word, k));
  // Nada a trocar, ou a linha inteira sai: não é o caso daqui.
  if (fresh.every((one) => one === null) || fresh.every((one) => one === "")) return;
  const gap = spread.gap ?? " ";
  const line = `${spread.lead}${words.join(gap)}${spread.trail}`;
  // Com quatro espaços no começo, o Markdown passa a ler o parágrafo como código.
  if (spread.around === alone && words.map((word, k) => fresh[k] ?? word).join(gap).startsWith("    ")) return;
  const pairs = words.flatMap((word, k): [string, string][] => (fresh[k] === null ? [] : [[word, fresh[k] as string]]));
  if (backwards) pairs.reverse();
  const direct = (doc: Y.Doc) => {
    const { text, starts } = linePlaces(doc, line, spread.lead.length, words, gap.length);
    for (let k = words.length - 1; k >= 0; k--) {
      const [word, one, at] = [words[k], fresh[k], starts[k]];
      if (one === null) continue;
      if (one.startsWith(word)) text.insert(at + word.length, one.slice(word.length));
      else if (one.endsWith(word)) text.insert(at, one.slice(0, -word.length));
      else {
        if (one) text.insert(at + 1, one);
        text.delete(at, 1);
        text.delete(at + one.length, word.length - 1);
      }
    }
  };
  const acts = (name: string, act: (text: Y.XmlText, starts: number[]) => void): Person => ({
    name,
    does: (doc) => {
      const { text, starts } = linePlaces(doc, line, spread.lead.length, words, gap.length);
      act(text, starts);
      return true;
    },
  });
  const people = words.flatMap((word, k): Person[] =>
    fresh[k] !== null
      ? []
      : [acts(`digita dentro de "${word}"`, (text, starts) => text.insert(starts[k] + 1, "X")), acts(`apaga "${word}"`, (text, starts) => text.delete(starts[k], word.length))],
  );
  // Na ponta em que a troca também põe texto, a ordem das duas coisas não tem resposta certa: fica de fora.
  const [head, tail, end] = [OPS[ops[0]].name, OPS[ops[words.length - 1]].name, words[words.length - 1]];
  const edges: Person[] = [];
  if (["fica", "sai", "vira outra", "ganha sufixo", "ganha palavra depois"].includes(head))
    edges.push(acts("digita no começo", (text, starts) => text.insert(starts[0] - spread.lead.length, "X")));
  if (["fica", "sai", "ganha prefixo", "ganha palavra antes"].includes(tail) || (tail === "vira outra" && end.length > 1))
    edges.push(acts("digita no fim", (text, starts) => text.insert(starts[words.length - 1] + end.length + spread.trail.length, "X")));
  check(
    `${spread.name}, "${words.join(" ")}": ${words.map((word, k) => `${word} ${OPS[ops[k]].name}`).join(", ")}${backwards ? ", de trás para a frente" : ""}`,
    spread.around([t(line)]),
    swaps(...pairs),
    direct,
    [...(withPeople ? people : []), ...(atEdges ? edges : [])],
  );
};

for (const words of LINES)
  for (const ops of combine(words.length)) {
    manyEdits(SPREADS[0], words, ops, false, words === LINES[0] || words === LINES[2], words === LINES[0] || words === LINES[2]);
    manyEdits(SPREADS[0], words, ops, true, false, false);
  }
for (const spread of SPREADS.slice(1))
  for (const words of [LINES[0], LINES[2]])
    for (const ops of combine(words.length)) manyEdits(spread, words, ops, false, spread === SPREADS[1] && words === LINES[0], words === LINES[0]);

/** Uma linha sai, vira título ou o parágrafo se parte ali, e a palavra da linha de baixo muda na mesma chamada. */
const FIRST_LINE: { name: string; pair: [string, string] | null; want: (below: JSONContent[]) => JSONContent[] }[] = [
  { name: "a primeira linha sai", pair: ["ação  \n", ""], want: (below) => [p(...below)] },
  { name: "a primeira linha vira título", pair: ["ação  \n", "# ação\n\n"], want: (below) => [{ type: "heading", attrs: { level: 1 }, content: [t("ação")] }, p(...below)] },
  { name: "o parágrafo se parte", pair: ["ação  \n", "ação\n\n"], want: (below) => [p(t("ação")), p(...below)] },
  { name: "a primeira linha muda", pair: ["ação", "ações"], want: (below) => [p(t("ações"), br, ...below)] },
];
const BELOW: [name: string, make: (word: string) => string][] = [
  ["ganha prefixo", (word) => `des${word}`],
  ["ganha palavra antes", (word) => `x ${word}`],
  ["ganha sufixo", (word) => `${word}s`],
  ["vira outra", () => "NOVO"],
];
for (const first of FIRST_LINE)
  for (const space of ["", " ", "  "])
    for (const word of ["😀", "feito"])
      for (const [name, make] of BELOW)
        for (const backwards of [false, true]) {
          const pairs: [string, string][] = [first.pair as [string, string], [word, make(word)]];
          if (backwards) pairs.reverse();
          counts.combinations++;
          test(`${first.name}, ${space.length} espaços antes de "${word}", que ${name}${backwards ? ", de trás para a frente" : ""}`, () => {
            const got = editDocument([stored(p(t("ação"), br, t(`${space}${word} ano`)))], swaps(...pairs)) as { state: Uint8Array };
            assert.equal(keyOf(contentOf(opened(4_000_002, got.state))), keyOf(first.want([t(`${space}${make(word)} ano`)])));
          });
        }

/** O texto que o Markdown escreve antes de um espaço que a leitura não devolve entra antes dele. */
const AHEAD: { name: string; doc: JSONContent[]; pair: [string, string]; want: JSONContent[] }[] = [
  ...[
    { name: "depois de uma quebra", old: "um  \n", make: (line: JSONContent[]) => [p(t("um"), br, ...line)] },
    { name: "no título", old: "## ", make: titled },
    { name: "no item", old: "- ", make: (line: JSONContent[]) => [bullets(item(p(...line)))] },
    { name: "na citação", old: "> ", make: quotedBlock },
  ].flatMap(({ name, old, make }) =>
    [" ", "  "].map((space) => ({
      name: `${name}, ${space.length} espaços`,
      doc: make([t(`${space}feito`)]),
      pair: [old, `${old}zero`] as [string, string],
      want: make([t(`zero${space}feito`)]),
    })),
  ),
  { name: "antes de uma quebra, ganha palavra depois do espaço", doc: [p(t("um "), br, t("dois"))], pair: ["um ", "um x "], want: [p(t("um x "), br, t("dois"))] },
  { name: "antes de uma quebra, ganha sufixo", doc: [p(t("um "), br, t("dois"))], pair: ["um", "ums"], want: [p(t("ums "), br, t("dois"))] },
];
for (const c of AHEAD) {
  counts.combinations++;
  test(`o que entra antes de um espaço escondido, ${c.name}`, () => {
    const got = editDocument([stored(...c.doc)], swaps(c.pair)) as { state: Uint8Array };
    assert.equal(keyOf(contentOf(opened(4_000_002, got.state))), keyOf(c.want));
  });
}

/** A troca que põe ou tira uma quebra ao lado de um espaço que a leitura não devolve continua a ser feita. */
const BROKEN: { name: string; doc: JSONContent[]; pairs: [string, string][]; want: JSONContent[] }[] = [
  {
    name: "uma quebra entra antes de dois espaços, e a palavra depois deles muda",
    doc: [p(t("7 alfa  ação"))],
    pairs: [
      ["lfa", "  \n"],
      ["ação", "7"],
    ],
    want: [p(t("7 a  "), br, t("7"))],
  },
  {
    name: "sai a quebra antes dos espaços, e a palavra depois deles muda",
    doc: [p(t("eco"), br, t("  cão"))],
    pairs: [
      ["cão\n", "-"],
      [" \n", " "],
    ],
    want: [p(t("eco    -"))],
  },
];
for (const c of BROKEN) {
  counts.combinations++;
  test(`ao lado de uma quebra, ${c.name}`, () => {
    const got = editDocument([stored(...c.doc)], swaps(...c.pairs)) as { state?: Uint8Array };
    assert.ok(got.state, `não foi feita: ${JSON.stringify(got)}`);
    assert.equal(keyOf(contentOf(opened(4_000_002, got.state))), keyOf(c.want));
  });
}

test("nenhuma destas trocas é recusada", (context) => {
  context.diagnostic(`${counts.combinations} combinações, ${counts.refused} trocas recusadas`);
  assert.equal(counts.refused, 0);
});

// ---- O que a troca não faz sem escrever de novo o que não citou.

/** Palavras de duas letras ao acaso, sempre as mesmas: dois textos assim não têm como ser comparados por inteiro. */
const words = (seed: number, count: number) => {
  let state = seed;
  return Array.from({ length: count }, () => ["aa", "bb", "cc"][(state = (state * 48271) % 2147483647) % 3]).join(" ");
};

const REFUSED: { name: string; content: JSONContent[]; pair: [string, string]; where: string }[] = [
  { name: "uma quebra de linha no meio de um texto", content: [t("alfa bravo charlie")], pair: ["alfa bravo", "alfa  \nbravo"], where: "break" },
  { name: "tirar a quebra de linha de entre dois textos", content: [t("alfa bravo"), br, t("charlie delta")], pair: ["bravo  \ncharlie", "bravo charlie"], where: "break" },
  { name: "um parágrafo grande demais para comparar", content: [t(words(1, 6_000))], pair: [words(1, 6_000), words(2, 6_000)], where: "text" },
];
for (const c of REFUSED)
  test(`recusa, sem mudar nada: ${c.name}`, () => {
    // Só o nome da recusa: a diferença entre dois documentos grandes não cabe na memória do teste.
    const got = editDocument([stored(p(...c.content))], swaps(c.pair)) as { unkept?: string };
    assert.equal(got.unkept ?? "feita", c.where);
  });

/** A quebra que não parte nem junta um texto que fica é feita. */
const MADE: { name: string; content: JSONContent[]; pair: [string, string]; want: JSONContent[] }[] = [
  { name: "no fim do bloco", content: [t("alfa bravo")], pair: ["bravo", "bravo  \ncharlie"], want: [t("alfa bravo"), br, t("charlie")] },
  { name: "no começo do bloco", content: [t("alfa bravo")], pair: ["alfa", "zero  \nalfa"], want: [t("zero"), br, t("alfa bravo")] },
  { name: "com o resto do texto trocado", content: [t("alfa bravo charlie")], pair: [" bravo charlie", "  \nnovo"], want: [t("alfa"), br, t("novo")] },
  { name: "ao lado de outra, que fica", content: [t("alfa"), br, t("bravo")], pair: ["bravo", "bravo  \ncharlie"], want: [t("alfa"), br, t("bravo"), br, t("charlie")] },
];
for (const c of MADE)
  test(`uma quebra de linha posta ${c.name}`, () => {
    const got = editDocument([stored(p(...c.content))], swaps(c.pair)) as { state: Uint8Array };
    assert.equal(keyOf(contentOf(opened(4_000_002, got.state))), keyOf([p(...c.want)]));
  });

// ---- O bloco grande demais para a tabela inteira: a menor mudança é achada passo a passo.

test("num bloco grande de palavras repetidas, só as palavras trocadas mudam", () => {
  for (let seed = 1; seed <= 20; seed++) {
    let state = seed;
    const below = (n: number) => (state = (state * 48271) % 2147483647) % n;
    const before = words(seed, 2_500).split(" ");
    const after = [...before];
    // As duas pontas mudam, para nada igual sobrar nelas, e mais umas tantas no meio: muda, tira ou põe.
    const places = [0, ...Array.from({ length: 30 }, () => below(2_400) + 50).sort((x, y) => x - y), before.length - 1];
    for (const at of [...new Set(places)].reverse()) {
      const kind = at === 0 || at >= before.length - 1 ? 0 : below(3);
      if (kind === 0) after[at] = `novo${at}`;
      else if (kind === 1) after.splice(at, 1);
      else after.splice(at, 0, `mais${at}`);
    }
    const base = stored(p(t(before.join(" "))));
    const got = editDocument([base], swaps([before.join(" "), after.join(" ")])) as { state: Uint8Array; update: Uint8Array; unkept?: string };
    assert.equal(got.unkept, undefined, `semente ${seed}`);
    assert.equal(keyOf(contentOf(opened(4_000_002, got.state))), keyOf([p(t(after.join(" ")))]), `semente ${seed}`);
    // Uma pessoa escreve no meio de um trecho que ninguém trocou: o que ela digitou fica no lugar.
    const gap = places.findIndex((at, i) => (places[i + 1] ?? at) - at > 6);
    const word = places[gap] + 3;
    const person = opened(4_000_003, base);
    const vector = Y.encodeStateVector(person);
    const offset = before.slice(0, word).join(" ").length + 1;
    textsOf(person.getXmlFragment(DOC_FIELD))[0].insert(offset + 1, "PESSOA");
    const typed = Y.encodeStateAsUpdate(person, vector);
    const written = contentOf(opened(4_000_002, base, got.update, typed))[0].content?.map((n) => n.text).join("") ?? "";
    const around = `${before.slice(word - 2, word).join(" ")} ${before[word][0]}PESSOA${before[word].slice(1)} ${before[word + 1]}`;
    assert.ok(written.includes(around), `semente ${seed}: ${around}`);
  }
});
