// Os registros do documento, como o servidor os guarda.
import type { JSONContent } from "@tiptap/core";
import { yXmlFragmentToProsemirrorJSON } from "@tiptap/y-tiptap";
import * as Y from "yjs";

import { DOC_FIELD } from "../document/schema.ts";

export interface Opened {
  doc: Y.Doc;
  /** Quantos registros não puderam ser lidos. */
  damaged: number;
  /** Nenhum pôde. */
  unreadable: boolean;
}

/**
 * O documento aberto como um agente acabou de lê-lo: os blocos, o Markdown deles e as linhas que cada um ocupa nele.
 * `lines` é null quando a leitura passa do que a junção compara.
 */
export interface Read {
  content: JSONContent[];
  markdown: string;
  lines: Map<number, [number, number]> | null;
}

/** Os registros do documento juntos, do mais antigo ao mais novo. */
export const open = (updates: Uint8Array[]): Opened => {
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
