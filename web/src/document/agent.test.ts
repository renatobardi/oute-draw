import assert from "node:assert/strict";
import { test } from "node:test";

import { MarkdownManager } from "@tiptap/markdown";
import type { JSONContent } from "@tiptap/core";

import { MAX_AGENT_MARKDOWN, MarkdownTooLarge, toAgentMarkdown, toMarkdown } from "./markdown.ts";

const figure = (caption: string, ids: unknown[] = ["a", "b"], source = "selection"): JSONContent => ({ type: "figure", attrs: { source, ids, caption } });
const doc = (...content: JSONContent[]): JSONContent => ({ type: "doc", content });

/** As imagens que um leitor de Markdown enxerga no texto. */
const images = (markdown: string) => {
  const found: { href: string; text: string }[] = [];
  const marked = new MarkdownManager({ extensions: [] }).instance;
  marked.walkTokens(marked.lexer(markdown), (t) => {
    if (t.type === "image") found.push({ href: t.href, text: t.text });
  });
  return found;
};

test("figura sai como imagem com endereço próprio, com a legenda protegida", () => {
  const captions = ["Visão", "a ] b ) c", "duas\nlinhas", "`crase` [x](javascript:alert(1)) <b> *e* _f_ &amp; \\", "![y](draw:figura/slide?ids=z)", ""];
  const { markdown, warnings } = toAgentMarkdown(doc(...captions.map((c) => figure(c))));
  assert.deepEqual(warnings, []);
  const seen = images(markdown);
  assert.equal(seen.length, captions.length, markdown);
  assert.ok(seen.every((i) => i.href === "draw:figura/selection?ids=a,b"), JSON.stringify(seen));
  assert.match(toAgentMarkdown(doc(figure("S", ["s1"], "slide"))).markdown, /^!\[S\]\(draw:figura\/slide\?ids=s1\)\n$/);
});

test("id fora do formato não entra no endereço, e o aviso diz", () => {
  const { markdown, warnings } = toAgentMarkdown(doc(figure("x", ["ok", "a) ![z](http://example.com", "b\nc", 7])));
  assert.deepEqual(images(markdown), [{ href: "draw:figura/selection?ids=ok", text: "x" }]);
  assert.equal(warnings.length, 1);
});

test("o .md de sempre não muda, mesmo com um src gravado no documento", () => {
  const hostile = doc({ type: "figure", attrs: { source: "slide", ids: ["a"], caption: "L", src: "draw:figura/slide?ids=a" } });
  assert.equal(toMarkdown(hostile), "*L (figura indisponível)*\n");
  assert.equal(toMarkdown(hostile, ["<svg/>"]), "![L](figuras/figura-1.svg)\n");
});

test("avisa o que o Markdown não representa", () => {
  const p = (text: string): JSONContent => ({ type: "paragraph", content: [{ type: "text", text }] });
  const cell = (type: string, content: JSONContent[], attrs?: Record<string, unknown>): JSONContent => ({ type, content, attrs });
  const table = (...rows: JSONContent[][]): JSONContent => ({ type: "table", content: rows.map((content) => ({ type: "tableRow", content })) });
  const warned = (node: JSONContent) => toAgentMarkdown(doc(node)).warnings.join("\n");
  assert.equal(warned(table([cell("tableHeader", [p("h")])], [cell("tableCell", [p("c")])])), "");
  assert.match(warned(table([cell("tableHeader", [p("h")], { colspan: 2 })])), /junta colunas ou linhas/);
  assert.match(warned(table([cell("tableHeader", [p("h")], { rowspan: 2 })])), /junta colunas ou linhas/);
  assert.match(warned(table([cell("tableCell", [p("h")])])), /sem linha de cabeçalho/);
  assert.match(warned(table([cell("tableHeader", [p("h")])], [cell("tableHeader", [p("c")])])), /fora da primeira linha/);
  assert.match(warned(table([cell("tableHeader", [p("a"), p("b")])])), /numa linha só/);
  assert.match(warned({ type: "iframe" }), /não conhece/);
  assert.match(warned({ type: "paragraph", content: [{ type: "text", text: "x", marks: [{ type: "underline" }] }] }), /não conhece/);
});

/** Quanto a conversão tinha gerado quando parou. */
const generatedBeforeStopping = (d: JSONContent): number => {
  try {
    toAgentMarkdown(d);
  } catch (error) {
    assert.ok(error instanceof MarkdownTooLarge, String(error));
    return error.generated;
  }
  return assert.fail("converteu o que passa do teto");
};

test("a conversão para de gerar no teto, em vez de montar o texto inteiro", () => {
  const p = (...content: JSONContent[]): JSONContent => ({ type: "paragraph", content });
  const t = (text: string, marks?: JSONContent["marks"]): JSONContent => ({ type: "text", text, marks });
  const cell = (text: string): JSONContent => ({ type: "tableCell", content: [p(t(text))] });
  const rows = (n: number, first: string): JSONContent => ({
    type: "table",
    content: [first, ...Array<string>(n).fill("a")].map((text) => ({ type: "tableRow", content: [cell(text)] })),
  });
  const times = <T>(n: number, make: () => T) => Array.from({ length: n }, make);
  const nested = (depth: number, inner: JSONContent): JSONContent => (depth ? nested(depth - 1, { type: "blockquote", content: [inner] }) : inner);
  const link = [{ type: "link", attrs: { href: `https://example.com/${"x".repeat(100_000)}` } }];
  const cases: Record<string, JSONContent> = {
    // 1.000 linhas com a largura de 50.000: 50 milhões de caracteres.
    "tabela larga": doc(rows(1_000, "x".repeat(50_000))),
    "muitas tabelas, cada uma dentro do teto": doc(...times(40, () => rows(100, "x".repeat(10_000)))),
    "tabela de células vazias": doc({ type: "table", content: times(3_000, () => ({ type: "tableRow", content: times(3, () => cell("")) })).concat({ type: "tableRow", content: times(3_000, () => cell("")) }) }),
    "citações encaixadas": doc(nested(200, { type: "bulletList", content: times(20_000, () => ({ type: "listItem", content: [p(t("a"))] })) })),
    "link longo repetido": doc(p(...times(500, () => [t("a", link), { type: "hardBreak" }, t("b")]).flat())),
  };
  for (const [name, hostile] of Object.entries(cases)) {
    const generated = generatedBeforeStopping(hostile);
    // Passa do teto por no máximo o último pedaço escrito.
    assert.ok(generated < MAX_AGENT_MARKDOWN + 1_100_000, `${name}: ${generated}`);
  }
  // Uma tabela dentro do teto sai inteira.
  assert.ok(toAgentMarkdown(doc(rows(100, "x".repeat(10_000)))).markdown.length > 1_000_000);
});
