// Segunda entrada que o servidor Go executa (internal/dsl): o documento de um desenho em Markdown, para a
// exportação do workspace. É o mesmo Markdown que o botão "Exportar em Markdown" baixa, sem as figuras:
// elas são recortes do desenho, que vai no mesmo pacote.
import "./documentHost.ts";
import { yXmlFragmentToProsemirrorJSON } from "@tiptap/y-tiptap";
import * as Y from "yjs";

import { toMarkdown } from "../document/markdown.ts";
import { DOC_FIELD } from "../document/schema.ts";

/** `updates` são os registros do documento, do mais antigo ao mais novo. "" quando não há texto. */
export const documentMarkdown = (updates: Uint8Array[]): string => {
  const doc = new Y.Doc();
  let read = 0;
  for (const update of updates) {
    try {
      Y.applyUpdate(doc, update);
      read++;
    } catch {
      // Um registro estragado não impede de ler o resto, como no editor.
    }
  }
  if (updates.length && !read) throw new Error("nenhum registro do documento pôde ser lido");
  const fragment = doc.getXmlFragment(DOC_FIELD);
  if (fragment.length === 0) return "";
  return toMarkdown(yXmlFragmentToProsemirrorJSON(fragment));
};

Object.assign(globalThis, {
  drawDocument: (...updates: ArrayBuffer[]) => documentMarkdown(updates.map((u) => new Uint8Array(u))),
});
