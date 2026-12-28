// Os registros do documento, como o servidor os guarda.
import { yXmlFragmentToProsemirrorJSON } from "@tiptap/y-tiptap";
import * as Y from "yjs";

import { DOC_FIELD } from "../document/schema.ts";

/** Os registros do documento juntos, do mais antigo ao mais novo. */
export const open = (updates: Uint8Array[]) => {
  const doc = new Y.Doc();
  let damaged = 0;
  for (const update of updates) {
    try {
      Y.applyUpdate(doc, update);
    } catch {
      // Um registro estragado não impede de ler o resto, como no editor.
      damaged++;
    }
  }
  return { doc, damaged, unreadable: updates.length > 0 && damaged === updates.length };
};

/** `json` é null quando não há texto. */
export const contentOf = (doc: Y.Doc) => {
  const fragment = doc.getXmlFragment(DOC_FIELD);
  return fragment.length === 0 ? null : yXmlFragmentToProsemirrorJSON(fragment);
};
