// Segunda entrada que o servidor Go executa (internal/dsl): o documento de um desenho em Markdown, para a
// exportação do workspace. É o mesmo Markdown que o botão "Exportar em Markdown" baixa, sem as figuras:
// elas são recortes do desenho, que vai no mesmo pacote.
import "./documentHost.ts";
import { yXmlFragmentToProsemirrorJSON } from "@tiptap/y-tiptap";
import * as Y from "yjs";

import { MarkdownTooLarge, toAgentMarkdown, toMarkdown } from "../document/markdown.ts";
import { DOC_FIELD } from "../document/schema.ts";

/** `updates` são os registros do documento, do mais antigo ao mais novo. `json` é null quando não há texto. */
const read = (updates: Uint8Array[]) => {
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
  const fragment = doc.getXmlFragment(DOC_FIELD);
  return {
    unreadable: updates.length > 0 && damaged === updates.length,
    damaged,
    json: fragment.length === 0 ? null : yXmlFragmentToProsemirrorJSON(fragment),
  };
};

/** "" quando não há texto. */
export const documentMarkdown = (updates: Uint8Array[]): string => {
  const { unreadable, json } = read(updates);
  if (unreadable) throw new Error("nenhum registro do documento pôde ser lido");
  return json ? toMarkdown(json) : "";
};

/** A leitura por agente: com o endereço de cada figura e o que o Markdown deixou de fora. */
export const documentForAgent = (updates: Uint8Array[]): { unreadable: boolean; tooLarge: boolean; markdown: string; warnings: string[] } => {
  const { unreadable, damaged, json } = read(updates);
  const answer = { unreadable, tooLarge: false, markdown: "", warnings: [] as string[] };
  if (unreadable) return answer;
  if (json) {
    try {
      Object.assign(answer, toAgentMarkdown(json));
    } catch (error) {
      if (!(error instanceof MarkdownTooLarge)) throw error;
      return { ...answer, tooLarge: true };
    }
  }
  if (damaged) answer.warnings.push("Há registro do documento que não pôde ser lido: o texto pode estar incompleto.");
  return answer;
};

const bytes = (updates: ArrayBuffer[]) => updates.map((u) => new Uint8Array(u));

Object.assign(globalThis, {
  drawDocument: (...updates: ArrayBuffer[]) => documentMarkdown(bytes(updates)),
  drawDocumentForAgent: (...updates: ArrayBuffer[]) => JSON.stringify(documentForAgent(bytes(updates))),
});
