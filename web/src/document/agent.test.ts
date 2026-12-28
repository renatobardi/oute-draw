import assert from "node:assert/strict";
import { test } from "node:test";

import { MarkdownManager } from "@tiptap/markdown";
import type { JSONContent } from "@tiptap/core";

import { toAgentMarkdown, toMarkdown } from "./markdown.ts";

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
