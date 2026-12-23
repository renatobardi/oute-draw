// Gera internal/dsl/testdata/document.json: os registros de um documento escrito por duas pessoas ao mesmo
// tempo, como o servidor os guarda, e o Markdown que o navegador baixa dele. `node test/document-fixture.mjs`.
import { writeFileSync } from "node:fs";
import { prosemirrorJSONToYXmlFragment } from "@tiptap/y-tiptap";
import { getSchema } from "@tiptap/core";
import * as Y from "yjs";

import { toMarkdown } from "../src/document/markdown.ts";
import { DOC_FIELD, Figure, baseExtensions } from "../src/document/schema.ts";
import { toBase64 } from "../src/document/sync.ts";

const schema = getSchema([...baseExtensions, Figure]);
const text = (t, ...marks) => ({ type: "text", text: t, ...(marks.length ? { marks: marks.map((type) => ({ type })) } : {}) });
const p = (...content) => ({ type: "paragraph", content });
const cell = (type, t) => ({ type, content: [p(text(t))] });
export const sample = {
  type: "doc",
  content: [
    { type: "heading", attrs: { level: 1 }, content: [text("Decisão de arquitetura")] },
    p(text("O serviço "), text("Pedidos", "bold"), text(" grava no banco — "), text("não", "italic"), text(" na fila. 日本語 🎉")),
    { type: "bulletList", content: [{ type: "listItem", content: [p(text("um"))] }, { type: "listItem", content: [p(text("dois"))] }] },
    { type: "figure", attrs: { source: "slide", ids: ["a"], caption: "Visão geral" } },
    { type: "table", content: [{ type: "tableRow", content: [cell("tableHeader", "Nome"), cell("tableHeader", "Dono")] }, { type: "tableRow", content: [cell("tableCell", "api"), cell("tableCell", "ana")] }] },
    { type: "codeBlock", attrs: { language: "go" }, content: [text("fmt.Println(`oi`)")] },
  ],
};

if (process.argv[1] === new URL(import.meta.url).pathname) {
  const log = [];
  const ana = new Y.Doc();
  ana.on("update", (u) => log.push(u));
  ana.clientID = 1;
  prosemirrorJSONToYXmlFragment(schema, sample, ana.getXmlFragment(DOC_FIELD));
  const bia = new Y.Doc();
  bia.clientID = 2;
  Y.applyUpdate(bia, Y.encodeStateAsUpdate(ana));
  bia.on("update", (u) => log.push(u));
  // Ao mesmo tempo: Ana escreve no título, Bia no mesmo título e num parágrafo novo.
  const title = (doc) => doc.getXmlFragment(DOC_FIELD).get(0).get(0);
  title(ana).insert(0, "1. ");
  title(bia).insert(title(bia).length, " (rascunho)");
  const extra = new Y.XmlElement("paragraph");
  extra.insert(0, [new Y.XmlText("Parágrafo da Bia.")]);
  bia.getXmlFragment(DOC_FIELD).push([extra]);
  const whole = new Y.Doc();
  for (const u of log) Y.applyUpdate(whole, u);
  const { yXmlFragmentToProsemirrorJSON } = await import("@tiptap/y-tiptap");
  const markdown = toMarkdown(yXmlFragmentToProsemirrorJSON(whole.getXmlFragment(DOC_FIELD)));
  writeFileSync(new URL("../../internal/dsl/testdata/document.json", import.meta.url), JSON.stringify({ updates: log.map(toBase64), markdown }, null, 2) + "\n");
  console.log(markdown);
}
