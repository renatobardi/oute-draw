// O documento em Markdown. Com figuras, o arquivo é um .zip: o texto e um SVG por figura.
import type { JSONContent } from "@tiptap/core";
import { MarkdownManager } from "@tiptap/markdown";
import { strToU8, zipSync } from "fflate";

import { Figure, baseExtensions } from "./schema.ts";

const manager = new MarkdownManager({ extensions: [...baseExtensions, Figure] });

const withSources = (node: JSONContent, next: () => string | null): JSONContent => {
  if (node.type === "figure") return { ...node, attrs: { ...node.attrs, src: next() } };
  return node.content ? { ...node, content: node.content.map((child) => withSources(child, next)) } : node;
};

export const figurePath = (index: number) => `figuras/figura-${index + 1}.svg`;

/** `figures` tem o SVG de cada figura, na ordem do documento; `null` é a que não existe mais no canvas. */
export const toMarkdown = (doc: JSONContent, figures: readonly (string | null)[] = []): string => {
  let i = 0;
  const numbered = withSources(doc, () => {
    const index = i++;
    return figures[index] ? figurePath(index) : null;
  });
  return `${manager.serialize(numbered).trim()}\n`;
};

/** O arquivo a baixar: `.md` sem figuras, `.zip` com elas. */
export const markdownFile = (doc: JSONContent, figures: readonly (string | null)[]): { blob: Blob; ext: "md" | "zip" } => {
  const text = toMarkdown(doc, figures);
  if (!figures.some(Boolean)) return { blob: new Blob([text], { type: "text/markdown" }), ext: "md" };
  const files: Record<string, Uint8Array> = { "documento.md": strToU8(text) };
  figures.forEach((svg, i) => {
    if (svg) files[figurePath(i)] = strToU8(svg);
  });
  return { blob: new Blob([zipSync(files) as Uint8Array<ArrayBuffer>], { type: "application/zip" }), ext: "zip" };
};
