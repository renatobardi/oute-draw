// As posições no Markdown de cada letra, quebra, figura e bloco vazio (quoted.ts, issue #519): a regra da troca de
// trechos só vale se cada uma apontar para o que escreve a coisa.
import assert from "node:assert/strict";
import { test } from "node:test";

import type { JSONContent } from "@tiptap/core";
import { getSchema } from "@tiptap/core";
import { prosemirrorJSONToYXmlFragment } from "@tiptap/y-tiptap";
import * as Y from "yjs";
import { DOC_FIELD, Figure, baseExtensions } from "../document/schema.ts";
import { documentForAgent } from "./document.ts";
import { markdownParser } from "./parseMarkdown.ts";
import { Trace } from "./quoted.ts";

const parse = markdownParser();
let bad: string[] = [];
const check = (markdown: string) => {
  let blocks: JSONContent[];
  const trace = new Trace();
  try { blocks = parse(markdown, trace).blocks; } catch { return; }
  const source = markdown.replace(/\r\n?/g, "\n");
  let last = -1;
  const walk = (node: JSONContent) => {
    const places = trace.of(node as never);
    if (places) {
      places.forEach((p, i) => {
        const c = node.text?.[i];
        const at = source[p] ?? "\n";
        const ok = p >= 0 && p >= last && (c === undefined || at === c || (/\s/.test(c) && /\s/.test(at)) || at === "&" || at === "!" );
        if (!ok) bad.push(`${JSON.stringify(markdown)}: ${node.type} ${JSON.stringify(node.text)}[${i}] -> ${p} ${JSON.stringify(at)} (last ${last})`);
        if (p >= 0) last = p;
      });
      return;
    }
    node.content?.forEach(walk);
  };
  blocks!.forEach(walk);
};

// Markdown escrito à mão, com o que um agente pode escrever.
const HAND = [
  "a *b* **c** ~~d~~ `e` f", "[x](http://a.com \"t\") depois", "[x](<a b>) y", "[x][r] y\n\n[r]: http://a", "[r] y\n\n[r]: http://a", "<http://a.com> e http://b.com fim",
  "![alt](http://i) x", "![f](draw:abc) x", "a &amp; b &lt;c&gt; &#65; &nbsp;fim", "\\* não \\_ é \\[x\\] \\\\ fim", "a \\\\&lt;b \\\\\\* c \\&amp; d", "a  \nb\\\nc\nd", "<br> <em>x</em> <strong>y</strong> <del>z</del>",
  "`` a ` b `` c", "`a\nb` c", "título\n===\n\noutro\ndois\n---", "# t #\n## t ## \n### # #", "> a\nb\n> c\n>\n> - d\n>   e", "- a\n\n  b\n\n  ```\n  cod\n\n    mais\n  ```\n- [ ] c", "    cod\n    igo\n\nfim",
  "| a | b |\n|---|---|\n| c \\| d | `e\\|f` |\n| | g<br>h |\n", "a | b\n--|--\n1 | 2", "> | a |\n> |---|\n> | b |\n", "- | a |\n  |---|\n  | b |\n", "\ta tab\n\n-\tx\ty", "1) um\n2) dois\n\n***\n\n___", "&nbsp;\n---", "a\r\nb\r\n\r\nc", "**a *b* c** _d_ __e__", "x<em>y</em>z", "a ![f](draw:x)\nb", "# ![f](draw:x) t", "[![f](draw:y)](http://z) w",
  "😀 *é* ção `ü`", "- \n- x\n-", ">\n\n> \n", "```\n```\n", "```js\n x\n```", "| a |\n|---|\n", "a\\\n\\\nb", "*a\nb*", "[a\nb](c\n\"d\") e",
];
test("a posição de cada coisa no Markdown escrito à mão", () => {
  bad = [];
  HAND.forEach(check);
  assert.deepEqual(bad.slice(0, 5), [], `${bad.length} posições erradas`);
});


// Leituras de documentos ao acaso, com os caracteres que o escritor precisa escapar.
const ALPHABET = ["a", "b", " ", " ", "*", "_", "[", "]", "(", ")", "#", "+", "-", ".", "1", "|", "\\", "`", "<", ">", "&", ";", "~", "!", ":", "=", "é", "😀", "\u00a0", "amp", "br", "http://x.y", "www.a.com", "@b.com", "&amp;"];
let state = 7;
const below = (n: number) => (state = (state * 48271) % 2147483647) % n;
const word = () => Array.from({ length: 1 + below(12) }, () => ALPHABET[below(ALPHABET.length)]).join("");
const MARKS = [[], [], [], [{ type: "bold" }], [{ type: "italic" }], [{ type: "strike" }], [{ type: "code" }], [{ type: "underline" }], [{ type: "link", attrs: { href: "http://a.com/x_(y)" } }]];
const inlineOf = () => Array.from({ length: 1 + below(4) }, () => (below(12) === 0 ? { type: "hardBreak" } : { type: "text", text: word(), marks: MARKS[below(MARKS.length)] })) as JSONContent[];
const para = () => ({ type: "paragraph", content: inlineOf() });
const item = () => ({ type: "listItem", content: below(4) ? [para()] : [para(), block(1)] });
const block = (depth: number): JSONContent => {
  switch (below(depth > 1 ? 3 : 8)) {
    case 0: return para();
    case 1: return { type: "heading", attrs: { level: 1 + below(3) }, content: inlineOf().filter((n) => n.type === "text") };
    case 2: return { type: "codeBlock", content: [{ type: "text", text: `${word()}\n\n  ${word()}` }] };
    case 3: return { type: "bulletList", content: [item(), item()] };
    case 4: return { type: "orderedList", attrs: { start: 1 + below(20) }, content: [item(), item()] };
    case 5: return { type: "blockquote", content: [block(depth + 1), block(depth + 1)] };
    case 6: { const cell = (type: string) => ({ type, content: [para()] }); return { type: "table", content: [{ type: "tableRow", content: [cell("tableHeader"), cell("tableHeader")] }, { type: "tableRow", content: [cell("tableCell"), cell("tableCell")] }] }; }
    default: return { type: "horizontalRule" };
  }
};
const schema = getSchema([...baseExtensions, Figure]);
test("a posição de cada coisa na leitura de documentos ao acaso", () => {
  bad = [];
  let read = 0;
  for (let i = 0; i < 1500; i++) {
    const doc = new Y.Doc();
    try {
      prosemirrorJSONToYXmlFragment(schema, { type: "doc", content: [block(0), block(0)] }, doc.getXmlFragment(DOC_FIELD));
    } catch { continue; }
    let markdown: string;
    try { markdown = documentForAgent([Y.encodeStateAsUpdate(doc)]).markdown; } catch { continue; }
    read++;
    check(markdown);
  }
  assert.ok(read > 500, `só ${read} documentos lidos`);
  assert.deepEqual(bad.slice(0, 5), [], `${bad.length} posições erradas`);
});

// O começo da linha de tabela é do usuário: a expressão que o confere não pode voltar atrás (CodeQL, ReDoS). Com a
// que tinha `\s+[\s>]*`, cada marca dobrava o tempo: estas levavam segundos.
test("a linha de tabela com muitas marcas e outra letra antes da primeira barra é lida dentro do teto", () => {
  const trace = new Trace();
  trace.open(`*${" \t*".repeat(28)}x|a|`);
  const start = performance.now();
  trace.table(0);
  const took = performance.now() - start;
  assert.ok(took < 1000, `levou ${Math.round(took)} ms`);
});
