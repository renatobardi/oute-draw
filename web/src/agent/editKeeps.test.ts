// A regra da troca de trechos (issue #519): o que nenhuma troca tocou fica como está gravado, bloco por bloco, e o que
// uma pessoa digita nele ao mesmo tempo fica. Quando não dá para manter, a troca é recusada e nada muda. Nunca há uma
// mudança calada: cada combinação ou deixa o gravado igual, fora o trecho, ou é recusada; e só pode ser recusada a que
// tem um bloco que a leitura reparte, junta a outro ou escreve com outra forma.
//
// O que varia: onde o trecho está (lista, lista numerada, sublista, lista colada a outra, lista depois de linha vazia,
// lista antes de um texto, citação, lista em citação, tabela, parágrafo solto), a forma do vizinho que o Markdown não devolve igual, a troca (muda, tira ou põe palavras,
// tira a linha do trecho, repete a linha, troca e repete) e uma pessoa digitando no vizinho, com o registro dela
// chegando depois da gravação.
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

/** O item, a linha de tabela ou o parágrafo em que o texto está: o que uma linha do Markdown escreve. */
const unitOf = (text: Y.XmlText): Y.XmlElement => {
  for (let up = text.parent; up instanceof Y.XmlElement; up = up.parent) if (up.nodeName === "listItem" || up.nodeName === "tableRow") return up;
  return text.parent as Y.XmlElement;
};
const placeOf = (unit: Y.XmlElement) => (unit.parent as Y.XmlElement).toArray().indexOf(unit);
const reword = (unit: Y.XmlElement, word: string) => {
  const text = textsOf(unit as unknown as Y.XmlFragment).find((x) => plain(x).includes("ALVO")) as Y.XmlText;
  const at = plain(text).indexOf("ALVO");
  text.delete(at, "ALVO".length);
  text.insert(at, word);
};
/** A linha do Markdown em que o trecho está, trocada pelas linhas que make devolve. */
const lines =
  (make: (line: string) => string[]): Replace =>
  (markdown) => {
    const all = markdown.split("\n");
    const at = all.findIndex((line) => line.includes("ALVO"));
    assert.ok(at >= 0 && all.filter((line) => line.includes("ALVO")).length === 1, `a leitura tem o trecho numa linha: ${JSON.stringify(markdown)}`);
    // O `old` é a linha inteira, com a quebra dela.
    const [old, made] = [`${all[at]}\n`, make(all[at]).map((line) => `${line}\n`).join("")];
    return { text: markdown.replace(old, () => made), edits: [{ old, new: made }] };
  };
const words =
  (old: string, fresh: string): Replace =>
  (markdown) => {
    assert.equal(markdown.split(old).length, 2, `a leitura tem "${old}" uma vez: ${JSON.stringify(markdown)}`);
    return { text: markdown.replace(old, fresh), edits: [{ old, new: fresh }] };
  };

interface Edit {
  name: string;
  replace: Replace;
  /** O que tinha de acontecer, feito direto no documento gravado. */
  want: (unit: Y.XmlElement, text: Y.XmlText) => void;
  /** Mexe em linhas inteiras: só onde o trecho é a linha toda, e o vizinho está em outra. */
  line?: "any" | "item";
}

const inPlace = (old: string, fresh: string) => (_: Y.XmlElement, text: Y.XmlText) => {
  const at = plain(text).indexOf(old);
  text.delete(at, old.length);
  if (fresh) text.insert(at, fresh);
};
const EDITS: Edit[] = [
  { name: "muda uma palavra", replace: words("ALVO", "NOVO"), want: inPlace("ALVO", "NOVO") },
  { name: "tira uma palavra", replace: words("ALVO ", ""), want: inPlace("ALVO ", "") },
  { name: "põe palavras", replace: words("ALVO", "ALVO e mais um"), want: inPlace("ALVO", "ALVO e mais um") },
  {
    name: "tira a linha",
    line: "any",
    replace: lines(() => []),
    // Sai o item, a linha ou o parágrafo, e com ele a lista que ficou sem nada.
    want: (unit) => {
      for (let gone = unit; ; gone = gone.parent as Y.XmlElement) {
        const parent = gone.parent as Y.XmlElement;
        parent.delete(placeOf(gone), 1);
        if (parent.length || !(parent instanceof Y.XmlElement)) return;
      }
    },
  },
  {
    name: "repete a linha",
    line: "item",
    replace: lines((line) => [line, line.replace("ALVO", "OUTRO")]),
    want: (unit) => {
      const copy = unit.clone() as Y.XmlElement;
      (unit.parent as Y.XmlElement).insert(placeOf(unit) + 1, [copy]);
      reword(copy, "OUTRO");
    },
  },
  {
    name: "troca e repete a linha",
    line: "item",
    replace: lines((line) => [line.replace("ALVO", "NOVO"), line.replace("ALVO", "OUTRO")]),
    want: (unit) => {
      const copy = unit.clone() as Y.XmlElement;
      (unit.parent as Y.XmlElement).insert(placeOf(unit) + 1, [copy]);
      reword(copy, "OUTRO");
      reword(unit, "NOVO");
    },
  },
];

/** A troca de linhas vale para o caso: o trecho é a linha toda, e o vizinho não está nela. */
const applies = (edit: Edit, c: Case) => {
  if (!edit.line) return true;
  const doc = opened(stored(...c.doc));
  const text = textWith(doc, "ALVO");
  const unit = unitOf(text);
  if (plain(text) !== TARGET || textsOf(unit as unknown as Y.XmlFragment).some((x) => plain(x).includes("guardado"))) return false;
  return edit.line === "any" || unit.nodeName === "listItem" || unit.nodeName === "tableRow";
};

for (const c of cases)
  for (const edit of EDITS.filter((e) => applies(e, c)))
    test(`${c.name}: ${edit.name}`, () => {
      const base = stored(...c.doc);
      const answer = editDocument([base], edit.replace);
      if (c.mayRefuse) refusals.may++;
      if (c.mayRefuse && "unkept" in answer) return void refusals.refused++;
      assert.ok("state" in answer, `recusada: ${JSON.stringify(answer)}`);

      // O que tinha de acontecer: no documento gravado, só o trecho muda.
      const wanted = opened(base);
      const passage = textWith(wanted, "ALVO");
      wanted.transact(() => edit.want(unitOf(passage), passage));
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

test("nem tudo o que pode ser recusado é", (context) => {
  context.diagnostic(`recusadas: ${refusals.refused} das ${refusals.may} que podem ser`);
  // As formas que a leitura devolve inteiras num lugar e reparte em outro: recusar todas seria recusar por precaução.
  assert.ok(refusals.may > 0 && refusals.refused < refusals.may, `${refusals.refused} recusadas de ${refusals.may}`);
});
