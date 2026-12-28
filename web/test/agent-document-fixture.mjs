// Gera internal/server/testdata/agent-document.json: o registro de um documento com tudo o que a leitura por agente
// representa (título, lista, citação, código, tabela, link e figuras). `node test/agent-document-fixture.mjs`.
import { writeFileSync, mkdirSync } from "node:fs";
import { getSchema } from "@tiptap/core";
import { prosemirrorJSONToYXmlFragment } from "@tiptap/y-tiptap";
import * as Y from "yjs";

import { DOC_FIELD, Figure, baseExtensions } from "../src/document/schema.ts";
import { toBase64 } from "../src/document/sync.ts";

const text = (t, ...marks) => ({ type: "text", text: t, ...(marks.length ? { marks } : {}) });
const p = (...content) => ({ type: "paragraph", content });
const cell = (type, t, attrs) => ({ type, ...(attrs ? { attrs } : {}), content: [p(text(t))] });
export const sample = {
  type: "doc",
  content: [
    { type: "heading", attrs: { level: 2 }, content: [text("Plano de pagamento")] },
    p(text("Ver o "), text("guia", { type: "link", attrs: { href: "https://example.com/guia" } }), text(".")),
    { type: "bulletList", content: [{ type: "listItem", content: [p(text("um"))] }, { type: "listItem", content: [p(text("dois"))] }] },
    { type: "blockquote", content: [p(text("citado"))] },
    { type: "codeBlock", attrs: { language: "go" }, content: [text("fmt.Println(1)")] },
    {
      type: "table",
      content: [
        { type: "tableRow", content: [cell("tableHeader", "Nome"), cell("tableHeader", "Dono")] },
        { type: "tableRow", content: [cell("tableCell", "api e db", { colspan: 2 })] },
      ],
    },
    { type: "figure", attrs: { source: "slide", ids: ["s1"], caption: "Visão geral" } },
    { type: "figure", attrs: { source: "selection", ids: ["a_1", "b-2"], caption: "fecha ] e )\nna outra linha" } },
  ],
};

const doc = new Y.Doc();
doc.clientID = 1;
prosemirrorJSONToYXmlFragment(getSchema([...baseExtensions, Figure]), sample, doc.getXmlFragment(DOC_FIELD));
const dir = new URL("../../internal/server/testdata/", import.meta.url);
mkdirSync(dir, { recursive: true });
writeFileSync(new URL("agent-document.json", dir), `${JSON.stringify({ updates: [toBase64(Y.encodeStateAsUpdate(doc))] })}\n`);
