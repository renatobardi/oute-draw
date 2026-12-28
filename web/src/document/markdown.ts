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
export const FIGURE_ID = /^[A-Za-z0-9_-]+$/;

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

/** O maior Markdown entregue a um agente, em caracteres. É o mesmo teto de `maxAgentMarkdown`, no servidor. */
export const MAX_AGENT_MARKDOWN = 4 << 20;

export class MarkdownTooLarge extends Error {
  /** Quantos caracteres tinham sido gerados quando a conversão parou. */
  readonly generated: number;
  constructor(generated: number) {
    super("o Markdown passa do teto");
    this.generated = generated;
  }
}

/** O que o conversor chama por dentro, fora dos tipos do pacote. */
interface Internals {
  renderNodeToMarkdown: (node: JSONContent, ...rest: unknown[]) => string;
  renderNodes: (nodes: unknown, ...rest: unknown[]) => string;
  getMarkOpening: (...args: unknown[]) => string;
  getMarkClosing: (...args: unknown[]) => string;
}

/**
 * Um conversor que para assim que o texto passa de `limit`, em vez de montá-lo inteiro para recusar depois: um
 * documento pequeno escreve muito mais do que guarda (cada citação repete o recuo em todas as linhas, cada célula
 * ganha a largura da maior). `size` é o que já foi gerado. `onBlock` recebe o texto de cada bloco do documento.
 */
const bounded = (limit: number, onBlock?: (index: number, text: string) => void) => {
  const own = new MarkdownManager({ extensions: [...baseExtensions, Figure] });
  const inner = own as unknown as Internals;
  let size = 0;
  const reach = (total: number) => {
    size = Math.max(size, total);
    if (size > limit) throw new MarkdownTooLarge(size);
  };
  /** O que cada célula de tabela desenha, pela lista de nós que a tabela manda desenhar. */
  const cells = new WeakMap<object, (text: string) => void>();
  // A tabela enche cada célula até a largura da coluna só no fim: a conta é feita célula a célula, antes disso.
  const watch = (table: JSONContent) => {
    const rows = table.content ?? [];
    const columns = rows.reduce((most, row) => Math.max(most, row.content?.length ?? 0), 0);
    const widths = new Array<number>(columns).fill(3);
    let width = 3 * columns;
    // Cada linha, com a do traço, tem a largura de todas as colunas e " | " entre elas.
    const check = () => {
      const padded = (rows.length + 1) * (width + 3 * columns);
      if (padded > limit) throw new MarkdownTooLarge(size);
    };
    check();
    for (const row of rows)
      row.content?.forEach((cell, column) => {
        let length = 0;
        const add = (text: string) => {
          length += text.replace(/\s+/g, " ").trim().length;
          if (length <= widths[column]) return;
          width += length - widths[column];
          widths[column] = length;
          check();
        };
        const children = cell.content ?? [];
        if (children.length > 1) for (const child of children) cells.set(child.content ?? child, add);
        else cells.set(children, add);
      });
  };

  const node = inner.renderNodeToMarkdown.bind(own);
  inner.renderNodeToMarkdown = (n, ...rest) => {
    const before = size;
    if (n.type === "table") watch(n);
    const out = node(n, ...rest);
    // O que o nó escreve já contém o dos filhos; o dos irmãos soma.
    reach(before + out.length);
    if (onBlock && n.type !== "doc" && (rest[0] as JSONContent | undefined)?.type === "doc") onBlock(rest[1] as number, out);
    return out;
  };
  const nodes = inner.renderNodes.bind(own);
  inner.renderNodes = (list, ...rest) => {
    const out = nodes(list, ...rest);
    if (list && typeof list === "object") cells.get(list)?.(out);
    return out;
  };
  // As marcas são escritas fora do nó: um link longo se repete a cada quebra de linha.
  for (const name of ["getMarkOpening", "getMarkClosing"] as const) {
    const mark = inner[name].bind(own);
    inner[name] = (...args) => {
      const out = mark(...args);
      reach(size + out.length);
      return out;
    };
  }
  return own;
};

const agentMarkdown = (doc: JSONContent, limit: number, onBlock?: (index: number, text: string) => void) => {
  const found = new Set<string>();
  losses(doc, found);
  const whole = bounded(limit, onBlock).serialize(withAddresses(doc, found));
  const markdown = `${whole.trim()}\n`;
  if (markdown.length > limit) throw new MarkdownTooLarge(markdown.length);
  return { whole, markdown, warnings: [...found] };
};

/** O documento como um agente o lê: cada figura é uma imagem com o endereço `draw:figura/…`. */
export const toAgentMarkdown = (doc: JSONContent, limit = MAX_AGENT_MARKDOWN): { markdown: string; warnings: string[] } => {
  const { markdown, warnings } = agentMarkdown(doc, limit);
  return { markdown, warnings };
};

/** A mesma leitura, com as linhas dela que cada bloco do documento ocupa: a primeira e a última com texto. */
export const agentLines = (doc: JSONContent, limit = MAX_AGENT_MARKDOWN): { markdown: string; lines: Map<number, [number, number]> } => {
  const texts = new Map<number, string>();
  const { whole, markdown } = agentMarkdown(doc, limit, (index, text) => texts.set(index, text));
  const lines = new Map<number, [number, number]>();
  let at = -(/^\s*/.exec(whole)?.[0].split("\n").length ?? 1) + 1;
  for (const [index, text] of texts) {
    const rows = text.split("\n");
    const full = [...rows.keys()].filter((i) => rows[i].trim());
    if (full.length) lines.set(index, [at + full[0], at + full[full.length - 1]]);
    at += rows.length + 1;
  }
  return { markdown, lines };
};

/** O bloco tem algo que se perde quando ele vai para Markdown e volta. */
export const losesInMarkdown = (node: JSONContent): boolean => {
  const found = new Set<string>();
  losses(node, found);
  withAddresses(node, found);
  return found.size > 0;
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
