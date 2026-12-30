// A regra da troca de trechos (issue #519): o que nenhuma troca tocou fica como está gravado, bloco por bloco, e o que
// uma pessoa digita nele ao mesmo tempo fica. Quando não dá para manter, a troca é recusada e nada muda. Nunca há uma
// mudança calada: cada combinação ou deixa o gravado igual, fora o trecho, ou é recusada; e só pode ser recusada a que
// tem um bloco que a leitura reparte, junta a outro ou escreve com outra forma.
//
// O que varia: onde o trecho está (lista, lista numerada, sublista, lista colada a outra, citação, lista em citação,
// tabela, parágrafo solto), a forma do vizinho que o Markdown não devolve igual, a troca (muda ou tira palavras) e uma
// pessoa digitando no vizinho, com o registro dela chegando depois da gravação.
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
const opened = (...updates: Uint8Array[]) => {
  const doc = new Y.Doc();
  doc.clientID = 4_000_001;
  for (const update of updates) Y.applyUpdate(doc, update);
  return doc;
};
const contentOf = (doc: Y.Doc) => yXmlFragmentToProsemirrorJSON(doc.getXmlFragment(DOC_FIELD)).content as JSONContent[];
const textsOf = (y: Y.XmlFragment): Y.XmlText[] => y.toArray().flatMap((c) => (c instanceof Y.XmlText ? [c] : textsOf(c as Y.XmlElement)));
const plain = (text: Y.XmlText) => (text.toDelta() as { insert: unknown }[]).map((d) => (typeof d.insert === "string" ? d.insert : "")).join("");
const textWith = (doc: Y.Doc, word: string) => {
  const found = textsOf(doc.getXmlFragment(DOC_FIELD)).find((text) => plain(text).includes(word));
  assert.ok(found, `o documento não tem "${word}"`);
  return found;
};

const t = (text: string): JSONContent => ({ type: "text", text });
const br: JSONContent = { type: "hardBreak" };
const p = (...nodes: (JSONContent | string)[]): JSONContent => ({ type: "paragraph", content: nodes.map((n) => (typeof n === "string" ? t(n) : n)) });
const item = (...nodes: JSONContent[]): JSONContent => ({ type: "listItem", content: nodes });
const bullets = (...items: JSONContent[]): JSONContent => ({ type: "bulletList", content: items });
const numbers = (...items: JSONContent[]): JSONContent => ({ type: "orderedList", attrs: { start: 1 }, content: items });
const quote = (...nodes: JSONContent[]): JSONContent => ({ type: "blockquote", content: nodes });
const cell = (type: "tableHeader" | "tableCell", nodes: JSONContent[], colspan = 1): JSONContent => ({ type, attrs: { colspan, rowspan: 1 }, content: nodes });
const row = (...cells: JSONContent[]): JSONContent => ({ type: "tableRow", content: cells });
const table = (...rows: JSONContent[]): JSONContent => ({ type: "table", content: rows });
const small = table(row(cell("tableHeader", [p("x")]), cell("tableHeader", [p("y")])), row(cell("tableCell", [p("z")]), cell("tableCell", [p("w")])));

/** O trecho que a troca muda. */
const TARGET = "antes ALVO depois";

interface Case {
  name: string;
  doc: JSONContent[];
  /** A leitura reparte o bloco do vizinho, ou o escreve com outra forma: a troca pode ser recusada. */
  mayRefuse?: true;
}

/** Quantas combinações foram recusadas, das que podem. */
const refusals = { may: 0, refused: 0 };

/** Os vizinhos de lista que o Markdown não devolve igual, e um que devolve. */
const ITEMS: { name: string; item: JSONContent; mayRefuse?: true }[] = [
  { name: "igual", item: item(p("guardado")) },
  { name: "espaço no fim", item: item(p("guardado ")) },
  { name: "espaço no começo", item: item(p(" guardado")) },
  { name: "duas quebras de linha seguidas", item: item(p("guardado", br, br, "segue")), mayRefuse: true },
  { name: "subitem com espaço no fim", item: item(p("pai"), bullets(item(p("guardado ")))) },
  { name: "parágrafo vazio e parágrafo", item: item(p(), p("guardado")), mayRefuse: true },
  { name: "parágrafo vazio e tabela", item: item(p(), small, p("guardado")), mayRefuse: true },
  { name: "espaço no começo e sublista", item: item(p(" guardado"), bullets(item(p("sub")))), mayRefuse: true },
];

const LISTS: { name: string; around: (neighbour: JSONContent, target: JSONContent) => JSONContent[] }[] = [
  { name: "lista", around: (n, x) => [p("topo"), bullets(n, x), p("fim")] },
  { name: "lista, trecho antes", around: (n, x) => [p("topo"), bullets(x, n), p("fim")] },
  { name: "lista numerada", around: (n, x) => [numbers(n, x, item(p("terceiro")))] },
  { name: "sublista", around: (n, x) => [bullets(item(p("fora"), bullets(n, x)), item(p("outro")))] },
  { name: "lista colada a outra", around: (n, x) => [bullets(item(p("primeira")), n), bullets(x, item(p("última")))] },
  { name: "lista depois de linha vazia", around: (n, x) => [bullets(n), p(), bullets(x)] },
  { name: "lista em citação", around: (n, x) => [quote(bullets(n, x))] },
];

const target = item(p(TARGET));
const cases: Case[] = [
  ...LISTS.flatMap((list) => ITEMS.map((kind) => ({ name: `${list.name}, vizinho com ${kind.name}`, doc: list.around(kind.item, target), mayRefuse: kind.mayRefuse }))),
  { name: "parágrafos soltos, vizinho com espaço no fim", doc: [p("guardado "), p(TARGET)] },
  { name: "citação, vizinho com espaço no fim", doc: [quote(p("guardado "), p(TARGET))] },
  { name: "citação com parágrafo vazio", doc: [quote(p("guardado"), p(), p(TARGET))] },
  { name: "citação, vizinho com duas quebras", doc: [quote(p("guardado", br, br, "segue"), p(TARGET))], mayRefuse: true },
  { name: "parágrafo solto com duas quebras, trecho nele", doc: [p("guardado"), p("segue", br, br, TARGET), p("fim")], mayRefuse: true },
  { name: "parágrafo solto com duas quebras, trecho no vizinho", doc: [p("guardado", br, br, "segue"), p(TARGET)] },
  { name: "texto com espaço no começo depois de uma lista, trecho na lista", doc: [bullets(item(p(TARGET))), p(" guardado")], mayRefuse: true },
  { name: "tabela, célula vizinha com espaço no fim", doc: [table(row(cell("tableHeader", [p("a")]), cell("tableHeader", [p("b")])), row(cell("tableCell", [p("guardado ")]), cell("tableCell", [p(TARGET)])))] },
  { name: "tabela, outra linha com espaço no fim", doc: [table(row(cell("tableHeader", [p("a")]), cell("tableHeader", [p("b")])), row(cell("tableCell", [p("guardado ")]), cell("tableCell", [p("c")])), row(cell("tableCell", [p(TARGET)]), cell("tableCell", [p("d")])))] },
  { name: "tabela, outra linha com célula que junta colunas", doc: [table(row(cell("tableHeader", [p("a")]), cell("tableHeader", [p("b")])), row(cell("tableCell", [p("guardado")], 2)), row(cell("tableCell", [p(TARGET)]), cell("tableCell", [p("d")])))] },
  { name: "tabela, outra linha com célula de dois parágrafos", doc: [table(row(cell("tableHeader", [p("a")]), cell("tableHeader", [p("b")])), row(cell("tableCell", [p("guardado"), p("segundo")]), cell("tableCell", [p("c")])), row(cell("tableCell", [p(TARGET)]), cell("tableCell", [p("d")])))] },
  { name: "tabela sem cabeçalho, trecho na segunda linha", doc: [table(row(cell("tableCell", [p("guardado")]), cell("tableCell", [p("b")])), row(cell("tableCell", [p(TARGET)]), cell("tableCell", [p("d")])))], mayRefuse: true },
  { name: "tabela sem cabeçalho, trecho na primeira linha", doc: [table(row(cell("tableCell", [p(TARGET)]), cell("tableCell", [p("guardado")])), row(cell("tableCell", [p("c")]), cell("tableCell", [p("d")])))], mayRefuse: true },
  { name: "tabela, célula vizinha de dois parágrafos na mesma linha", doc: [table(row(cell("tableHeader", [p("a")]), cell("tableHeader", [p("b")])), row(cell("tableCell", [p("guardado"), p("segundo")]), cell("tableCell", [p(TARGET)])))] },
];

const EDITS: { name: string; old: string; fresh: string }[] = [
  { name: "muda uma palavra", old: "ALVO", fresh: "NOVO" },
  { name: "tira uma palavra", old: "ALVO ", fresh: "" },
  { name: "põe palavras", old: "ALVO", fresh: "ALVO e mais um" },
];

const swap =
  (old: string, fresh: string): Replace =>
  (markdown) => {
    assert.equal(markdown.split(old).length, 2, `a leitura tem "${old}" uma vez: ${JSON.stringify(markdown)}`);
    return { text: markdown.replace(old, fresh) };
  };

for (const c of cases)
  for (const edit of EDITS)
    test(`${c.name}: ${edit.name}`, () => {
      const base = stored(...c.doc);
      const answer = editDocument([base], swap(edit.old, edit.fresh));
      if (c.mayRefuse) refusals.may++;
      if (c.mayRefuse && "unkept" in answer) return void refusals.refused++;
      assert.ok("state" in answer, `recusada: ${JSON.stringify(answer)}`);

      // O que tinha de acontecer: no documento gravado, só o texto do trecho muda.
      const wanted = opened(base);
      const passage = textWith(wanted, "ALVO");
      const at = plain(passage).indexOf(edit.old);
      wanted.transact(() => {
        passage.delete(at, edit.old.length);
        if (edit.fresh) passage.insert(at, edit.fresh);
      });
      const after = opened(base, answer.update as Uint8Array);
      assert.equal(keyOf(contentOf(after)), keyOf(contentOf(wanted)), "o resto do documento mudou");
      assert.equal(keyOf(contentOf(opened(answer.state as Uint8Array))), keyOf(contentOf(wanted)), "o estado não é o gravado com a troca");

      // A pessoa digita no vizinho, sobre o documento de antes, e o registro dela chega depois da gravação.
      const person = opened(base);
      const before = Y.encodeStateVector(person);
      const neighbour = textWith(person, "guardado");
      neighbour.insert(plain(neighbour).length, "mais");
      const typed = Y.encodeStateAsUpdate(person, before);
      const near = textWith(wanted, "guardado");
      near.insert(plain(near).length, "mais");
      assert.equal(keyOf(contentOf(opened(base, answer.update as Uint8Array, typed))), keyOf(contentOf(wanted)), "o que a pessoa digitou no vizinho não ficou onde ela digitou");
    });

test("nem tudo o que pode ser recusado é", () => {
  // As formas que a leitura devolve inteiras num lugar e reparte em outro: recusar todas seria recusar por precaução.
  assert.ok(refusals.may > 0 && refusals.refused < refusals.may, `${refusals.refused} recusadas de ${refusals.may}`);
});
