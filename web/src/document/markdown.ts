// O documento em Markdown. Com figuras, o arquivo é um .zip: o texto e um SVG por figura.
import type { JSONContent } from "@tiptap/core";
import { MarkdownManager } from "@tiptap/markdown";
import { strToU8, zipSync } from "fflate";

import { FIGURE_SCHEME, Figure, baseExtensions, figureAttrs } from "./schema.ts";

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

/** Um id que cabe no endereço da figura. */
const FIGURE_ID = /^[A-Za-z0-9_-]+$/;

const NODES = new Set(["doc", "paragraph", "text", "heading", "bulletList", "orderedList", "listItem", "blockquote", "codeBlock", "horizontalRule", "hardBreak", "table", "tableRow", "tableCell", "tableHeader", "figure"]);
const MARKS = new Set(["bold", "italic", "strike", "code", "link"]);

const isCell = (node: JSONContent) => node.type === "tableCell" || node.type === "tableHeader";

/** O que existe no documento e o Markdown não representa. */
const losses = (node: JSONContent, found: Set<string>) => {
  if (!NODES.has(node.type ?? "") || node.marks?.some((m) => !MARKS.has(m.type)))
    found.add("Há conteúdo ou formatação que o editor não conhece: pode faltar no Markdown.");
  if (node.type === "table") {
    const rows = node.content ?? [];
    if (!rows[0]?.content?.some((c) => c.type === "tableHeader")) found.add("Há tabela sem linha de cabeçalho: no Markdown ela ganha um cabeçalho vazio.");
    if (rows.slice(1).some((r) => r.content?.some((c) => c.type === "tableHeader")))
      found.add("Há célula de cabeçalho fora da primeira linha de uma tabela: no Markdown ela sai como célula comum.");
  }
  if (isCell(node)) {
    if (Number(node.attrs?.colspan ?? 1) > 1 || Number(node.attrs?.rowspan ?? 1) > 1)
      found.add("Há célula de tabela que junta colunas ou linhas: no Markdown ela sai como célula comum.");
    const [first, ...rest] = node.content ?? [];
    if (rest.length || (first && first.type !== "paragraph" && first.type !== "figure") || first?.content?.some((c) => c.type === "hardBreak"))
      found.add("Há célula de tabela com quebra de linha, mais de um parágrafo, lista ou bloco: no Markdown o conteúdo sai numa linha só.");
  }
  node.content?.forEach((child) => losses(child, found));
};

const withAddresses = (node: JSONContent, found: Set<string>): JSONContent => {
  if (node.type === "figure") {
    const { source, ids } = figureAttrs(node.attrs);
    const kept = ids.filter((id) => FIGURE_ID.test(id));
    if (kept.length !== ((node.attrs?.ids as unknown[] | undefined)?.length ?? 0)) found.add("Há figura com id fora do formato aceito: o id ficou fora do endereço dela.");
    return { ...node, attrs: { ...node.attrs, src: `${FIGURE_SCHEME}${source}?ids=${kept.join(",")}` } };
  }
  return node.content ? { ...node, content: node.content.map((child) => withAddresses(child, found)) } : node;
};

/** O documento como um agente o lê: cada figura é uma imagem com o endereço `draw:figura/…`. */
export const toAgentMarkdown = (doc: JSONContent): { markdown: string; warnings: string[] } => {
  const found = new Set<string>();
  losses(doc, found);
  const markdown = `${manager.serialize(withAddresses(doc, found)).trim()}\n`;
  return { markdown, warnings: [...found] };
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
