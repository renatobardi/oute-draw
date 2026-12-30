// A conta do gravado apagado contra o gravado apagado de verdade: nunca menos, e perto.
import assert from "node:assert/strict";
import { test } from "node:test";

import * as Y from "yjs";

import { DOC_FIELD } from "../document/schema.ts";
import { emptiedSize } from "./emptied.ts";
import { open } from "./records.ts";

/** O que o documento ocupa com os blocos apagados, e a mudança que os apaga: aberto de novo, como a conta não faz. */
const really = (updates: Uint8Array[]) => {
  const { doc } = open(updates);
  const before = Y.encodeStateVector(doc);
  const fragment = doc.getXmlFragment(DOC_FIELD);
  doc.transact(() => fragment.delete(0, fragment.length));
  return { size: Y.encodeStateAsUpdate(doc).length, erasing: Y.encodeStateAsUpdate(doc, before).length };
};

const made = (write: (doc: Y.Doc, fragment: Y.XmlFragment) => void) => {
  const doc = new Y.Doc();
  doc.clientID = 1;
  write(doc, doc.getXmlFragment(DOC_FIELD));
  return Y.encodeStateAsUpdate(doc);
};
/** `paragraphs` parágrafos, cada um digitado por duas pessoas, uma letra de cada vez. */
const byTwo = (paragraphs: number, letters: number, bold = false) =>
  made((doc, fragment) => {
    for (let p = 0; p < paragraphs; p++) {
      doc.clientID = 1;
      const text = new Y.XmlText();
      const paragraph = new Y.XmlElement("paragraph");
      paragraph.insert(0, [text]);
      fragment.insert(p, [paragraph]);
      for (let i = 0; i < letters; i++) {
        doc.clientID = 1 + (i % 2);
        text.insert(i, "a", bold ? { bold: {} } : undefined);
      }
    }
  });
const byManyHands = (count: number) =>
  made((doc, fragment) => {
    for (let i = 0; i < count; i++) {
      doc.clientID = 1000 + i;
      fragment.insert(i, [new Y.XmlElement("paragraph")]);
    }
  });
const paragraph = (text: string) => {
  const p = new Y.XmlElement("paragraph");
  p.insert(0, [new Y.XmlText(text)]);
  return p;
};
const textOf = (fragment: Y.XmlFragment, i: number) => (fragment.get(i) as Y.XmlElement).get(0) as Y.XmlText;

const cases: Record<string, () => Uint8Array[]> = {
  vazio: () => [],
  "um parágrafo": () => [made((_, f) => f.insert(0, [paragraph("um")]))],
  "um parágrafo digitado a dois": () => [byTwo(1, 4_000)],
  "500 parágrafos digitados a dois": () => [byTwo(500, 16)],
  "500 parágrafos em negrito, a dois": () => [byTwo(500, 16, true)],
  "3.000 cópias": () => [byManyHands(3_000)],
  "números de cópia grandes": () => [
    made((doc, f) => {
      for (let i = 0; i < 300; i++) {
        doc.clientID = 0xffffffff - (i % 7);
        f.insert(i, [paragraph(`linha ${i}`)]);
      }
    }),
  ],
  "letras apagadas dentro de parágrafos que ficam": () => [
    made((doc, f) => {
      for (let i = 0; i < 200; i++) f.insert(i, [paragraph("abcdefghij".repeat(4))]);
      doc.clientID = 2;
      for (let i = 0; i < 200; i++) for (let k = 0; k < 10; k++) textOf(f, i).delete(k, 1);
    }),
  ],
  "parágrafos apagados entre os que ficam": () => [
    made((doc, f) => {
      for (let i = 0; i < 600; i++) f.insert(i, [paragraph(`p${i}`)]);
      doc.clientID = 3;
      for (let i = 0; i < 300; i++) f.delete(i, 1);
      for (let i = 0; i < 100; i++) f.insert(i * 2, [paragraph("novo")]);
    }),
  ],
  "apagado em outro registro": () => {
    const doc = new Y.Doc();
    doc.clientID = 1;
    const f = doc.getXmlFragment(DOC_FIELD);
    const log: Uint8Array[] = [];
    doc.on("update", (u: Uint8Array) => log.push(u));
    for (let i = 0; i < 50; i++) f.insert(i, [paragraph("texto de um parágrafo")]);
    for (let i = 0; i < 50; i += 2) textOf(f, i).delete(3, 7);
    f.delete(10, 20);
    return log;
  },
  "listas dentro de listas": () => [
    made((doc, f) => {
      for (let i = 0; i < 40; i++) {
        let at: Y.XmlElement | Y.XmlFragment = f;
        for (let depth = 0; depth < 30; depth++) {
          doc.clientID = 1 + (depth % 3);
          const list = new Y.XmlElement("bulletList");
          const item = new Y.XmlElement("listItem");
          at.insert(at.length, [list]);
          list.insert(0, [item]);
          item.insert(0, [paragraph(`nível ${depth}`)]);
          item.setAttribute("k", "v");
          at = item;
        }
      }
    }),
  ],
  "outra raiz, com texto e com um mapa": () => [
    made((doc, f) => {
      f.insert(0, [paragraph("um")]);
      doc.getMap("outro").set("k", "x".repeat(3_000));
      const inner = new Y.Map();
      doc.getMap("outro").set("dentro", inner);
      for (let i = 0; i < 50; i++) inner.set(`chave ${i}`, { n: i, s: "é" });
      doc.clientID = 9;
      doc.getText("solto").insert(0, "abc 🙂 ç");
      doc.getText("solto").delete(1, 2);
      doc.getMap("outro").delete("k");
      doc.getArray("vários").insert(0, [1, "dois", new Uint8Array([3]), null]);
    }),
  ],
  "muitas raízes": () => [
    made((doc, f) => {
      f.insert(0, [paragraph("um")]);
      for (let i = 0; i < 300; i++) doc.getMap(`raiz ${i}`).set("k", i);
    }),
  ],
  "atributo na raiz do documento": () => {
    // A mesma raiz vista como elemento: o atributo não está entre os blocos, e não sai com eles.
    const doc = new Y.Doc();
    doc.clientID = 4;
    const root = doc.get(DOC_FIELD, Y.XmlElement) as Y.XmlElement;
    root.insert(0, [paragraph("um"), paragraph("dois")]);
    root.setAttribute("solto", "x".repeat(500));
    const inner = new Y.XmlElement("paragraph");
    inner.insert(0, [new Y.XmlText("dentro do atributo")]);
    (root as unknown as Y.XmlElement<{ dentro: Y.XmlElement }>).setAttribute("dentro", inner);
    return [Y.encodeStateAsUpdate(doc)];
  },
  "texto solto entre os blocos": () => [
    made((doc, f) => {
      const text = new Y.XmlText();
      f.insert(0, [text]);
      for (let i = 0; i < 500; i++) {
        doc.clientID = 1 + (i % 2);
        text.insert(i, "a");
      }
    }),
  ],
  "o que chegou sem aquilo de que depende": () => {
    const doc = new Y.Doc();
    doc.clientID = 5;
    const f = doc.getXmlFragment(DOC_FIELD);
    f.insert(0, [paragraph("antes")]);
    const first = Y.encodeStateAsUpdate(doc);
    const mid = Y.encodeStateVector(doc);
    textOf(f, 0).insert(5, " um");
    const skipped = Y.encodeStateVector(doc);
    textOf(f, 0).insert(8, " dois".repeat(100));
    f.delete(0, 1);
    void mid;
    return [first, Y.encodeStateAsUpdate(doc, skipped)];
  },
  "um registro estragado ao lado": () => [byTwo(20, 16), new Uint8Array([9, 9, 9, 9])],
};

test("a conta do gravado apagado nunca fica abaixo do que ele ocupa apagado, e fica perto", () => {
  for (const [name, updates] of Object.entries(cases)) {
    const records = updates();
    const counted = emptiedSize(open(records).doc);
    const real = really(records);
    assert.ok(counted.size >= real.size, `${name}: contou ${counted.size}, e apagado ocupa ${real.size}`);
    assert.ok(counted.erasing >= real.erasing, `${name}: contou ${counted.erasing} para apagar, e a mudança ocupa ${real.erasing}`);
    // A folga é a de dois trechos que o Yjs junta e a conta não: poucos bytes por bloco.
    assert.ok(counted.size <= real.size * 1.25 + 64, `${name}: contou ${counted.size}, longe dos ${real.size}`);
    assert.ok(counted.erasing <= real.erasing + 64, `${name}: contou ${counted.erasing} para apagar, longe dos ${real.erasing}`);
  }
});

test("contar não muda o documento", () => {
  const records = cases["outra raiz, com texto e com um mapa"]();
  const { doc } = open(records);
  const before = Y.encodeStateAsUpdate(doc);
  emptiedSize(doc);
  assert.deepEqual(Y.encodeStateAsUpdate(doc), before);
});
