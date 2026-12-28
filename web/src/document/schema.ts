// O que um documento pode ter. Sem React e sem DOM: a exportação e os testes usam isto direto.
import { Node, mergeAttributes, type AnyExtension, type JSONContent } from "@tiptap/core";
import { TableKit } from "@tiptap/extension-table";
import StarterKit from "@tiptap/starter-kit";

import type { FigureRef } from "./figures.ts";

/** Nome do campo do documento no Yjs. Trocar isto esvazia os documentos gravados. */
export const DOC_FIELD = "document";

export interface FigureAttrs extends FigureRef {
  caption: string;
}

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    figure: { insertFigure: (attrs: FigureAttrs) => ReturnType };
  }
}

export const figureAttrs = (attrs: Record<string, unknown> | undefined): FigureAttrs => ({
  source: attrs?.source === "slide" ? "slide" : "selection",
  ids: Array.isArray(attrs?.ids) ? attrs.ids.filter((id): id is string => typeof id === "string") : [],
  caption: typeof attrs?.caption === "string" ? attrs.caption : "",
});

const altText = (caption: string) => caption.replace(/\s+/g, " ").replace(/[\\[\]]/g, "\\$&").trim();

/** O endereço que a figura ganha na leitura por agente (agent/document.ts). */
export const FIGURE_SCHEME = "draw:figura/";
/** A legenda de lá é lida de volta: tudo o que o Markdown interpretaria sai protegido. */
const agentAlt = (caption: string) => caption.replace(/\s+/g, " ").trim().replace(/[\\[\]()<>`*_~&]/g, "\\$&");

export const Figure = Node.create({
  name: "figure",
  group: "block",
  atom: true,
  draggable: true,
  selectable: true,

  addAttributes() {
    return {
      source: {
        default: "selection",
        parseHTML: (el) => (el.getAttribute("data-figure") === "slide" ? "slide" : "selection"),
        renderHTML: (attrs) => ({ "data-figure": attrs.source }),
      },
      ids: {
        default: [],
        parseHTML: (el) => (el.getAttribute("data-ids") ?? "").split(" ").filter(Boolean),
        renderHTML: (attrs) => ({ "data-ids": figureAttrs(attrs).ids.join(" ") }),
      },
      caption: {
        default: "",
        parseHTML: (el) => el.getAttribute("data-caption") ?? "",
        renderHTML: (attrs) => ({ "data-caption": figureAttrs(attrs).caption }),
      },
    };
  },

  parseHTML() {
    return [{ tag: "figure[data-figure]" }];
  },

  renderHTML({ HTMLAttributes }) {
    return ["figure", mergeAttributes(HTMLAttributes)];
  },

  addCommands() {
    return {
      insertFigure:
        (attrs) =>
        ({ commands }) =>
          commands.insertContent({ type: "figure", attrs }),
    };
  },

  // `src` só existe na cópia que a exportação monta (markdown.ts).
  renderMarkdown: (node) => {
    const src = node.attrs?.src;
    if (typeof src === "string" && src.startsWith(FIGURE_SCHEME)) return `![${agentAlt(figureAttrs(node.attrs).caption)}](${src})`;
    const alt = altText(figureAttrs(node.attrs).caption) || "Figura";
    return typeof src === "string" ? `![${alt}](${src})` : `*${alt} (figura indisponível)*`;
  },
});

/** Texto comum que abriria título, lista ou régua no começo de uma linha sai protegido. */
export const escapeLineStarts = (text: string) =>
  text.replace(/^( {0,3})(?:(#{1,6}|[-+]|-{3,}|={3,})(?=\s|$)|(\d{1,9})([.)])(?=\s|$))/gm, (_, indent, mark, digits, dot) =>
    mark ? `${indent}\\${mark}` : `${indent}${digits}\\${dot}`,
  );

/** A cerca do bloco de código é maior que qualquer sequência de crases dentro dele. */
const fenceFor = (code: string) => "`".repeat(Math.max(2, ...[...code.matchAll(/`+/g)].map((m) => m[0].length)) + 1);

/** Quantas colunas ou linhas uma célula pode juntar. O documento é escrito também por quem só tem o link. */
const MAX_SPAN = 100;
const span = (name: "colspan" | "rowspan") => ({
  default: 1,
  // HTML colado traz qualquer número, e "0" existe: vira um que serve, em vez de derrubar a colagem.
  parseHTML: (el: HTMLElement) => Math.min(MAX_SPAN, Math.max(1, Math.trunc(Number(el.getAttribute(name))) || 1)),
  validate: (v: unknown) => {
    if (typeof v !== "number" || !Number.isInteger(v) || v < 1 || v > MAX_SPAN) throw new RangeError("célula com tamanho inválido");
  },
});

/** Só as linguagens que têm nome de linguagem: o texto vira classe na página. */
export const languageOf = (v: unknown): string | null => (typeof v === "string" && /^[\w+#.-]{1,40}$/.test(v) ? v : null);

/** Ajustes ao pacote: o Markdown não cuida desses dois casos, e o link engoliria o que se escreve depois dele. */
const adjusted = (extension: AnyExtension): AnyExtension => {
  if (extension.name === "link") {
    // Do documento vem só o endereço: destino, relação e classe são os daqui (`HTMLAttributes`), não os de quem escreveu.
    return extension.extend({
      inclusive: false,
      addAttributes() {
        return { href: { default: null, parseHTML: (el: HTMLElement) => el.getAttribute("href") } };
      },
    });
  }
  if (extension.name === "tableCell" || extension.name === "tableHeader") {
    return extension.extend({
      addAttributes(this: { parent?: () => object }) {
        return { ...this.parent?.(), colspan: span("colspan"), rowspan: span("rowspan") };
      },
    });
  }
  if (extension.name === "paragraph") {
    return extension.extend({ renderMarkdown: (node: JSONContent, h: { renderChildren(c: JSONContent[]): string }) => escapeLineStarts(h.renderChildren(node.content ?? [])) });
  }
  if (extension.name === "codeBlock") {
    return extension.extend({
      renderHTML({ node, HTMLAttributes }: { node: { attrs: Record<string, unknown> }; HTMLAttributes: Record<string, unknown> }) {
        const language = languageOf(node.attrs.language);
        return ["pre", mergeAttributes(HTMLAttributes), ["code", { class: language && `language-${language}` }, 0]];
      },
      renderMarkdown: (node: JSONContent) => {
        const code = (node.content ?? []).map((c) => c.text ?? "").join("");
        const fence = fenceFor(code);
        return `${fence}${languageOf(node.attrs?.language) ?? ""}\n${code}\n${fence}`;
      },
    });
  }
  return extension;
};

const Kit = StarterKit.extend({
  addExtensions() {
    return (this.parent?.() ?? []).map(adjusted);
  },
});

const Tables = TableKit.extend({
  addExtensions() {
    return (this.parent?.() ?? []).map(adjusted);
  },
});

export const baseExtensions = [
  Kit.configure({
    // O desfazer é o da colaboração: só desfaz o que a própria pessoa fez.
    undoRedo: false,
    // Markdown não tem sublinhado.
    underline: false,
    heading: { levels: [1, 2, 3, 4] },
    codeBlock: { enableTabIndentation: true, tabSize: 2 },
    link: { openOnClick: "whenNotEditable", defaultProtocol: "https", HTMLAttributes: { rel: "noopener noreferrer", target: "_blank" } },
  }),
  Tables.configure({ table: { resizable: false } }),
];

/** As figuras de um documento, na ordem em que aparecem. */
export const figuresIn = (doc: JSONContent): FigureAttrs[] =>
  doc.type === "figure" ? [figureAttrs(doc.attrs)] : (doc.content ?? []).flatMap(figuresIn);
