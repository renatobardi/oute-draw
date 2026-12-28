// O caminho de volta do documento: o Markdown de um agente no conteúdo gravado (issue #517).
import assert from "node:assert/strict";
import { test } from "node:test";

import { getSchema, type JSONContent } from "@tiptap/core";
import { Node as PMNode } from "@tiptap/pm/model";
import { prosemirrorJSONToYXmlFragment, yXmlFragmentToProsemirrorJSON } from "@tiptap/y-tiptap";
import * as Y from "yjs";

import { DOC_FIELD, Figure, baseExtensions } from "../document/schema.ts";
import { applyMarkdown, type Applied } from "./applyMarkdown.ts";
import { documentForAgent } from "./document.ts";
import { keyOf } from "./mergeDocument.ts";
import { MAX_DEPTH, MAX_PARTS } from "./parseMarkdown.ts";

const schema = getSchema([...baseExtensions, Figure]);

const applied = (updates: Uint8Array[], markdown: string): Applied => {
  const answer = applyMarkdown(updates, markdown);
  assert.ok("state" in answer, `${JSON.stringify(markdown.slice(0, 200))}: ${JSON.stringify(answer)}`);
  return answer;
};
const opened = (...updates: Uint8Array[]) => {
  const doc = new Y.Doc();
  for (const u of updates) if (u.length) Y.applyUpdate(doc, u);
  return doc;
};
/** O conteúdo, conferido contra o schema do editor. */
const content = (...updates: Uint8Array[]): JSONContent[] => {
  const json = yXmlFragmentToProsemirrorJSON(opened(...updates).getXmlFragment(DOC_FIELD));
  if (json.content.length) PMNode.fromJSON(schema, json).check();
  return json.content as JSONContent[];
};
const written = (markdown: string) => content(applied([], markdown).state);
const readBack = (...updates: Uint8Array[]) => documentForAgent(updates).markdown;
const stored = (...nodes: JSONContent[]) => {
  const doc = new Y.Doc();
  prosemirrorJSONToYXmlFragment(schema, { type: "doc", content: nodes }, doc.getXmlFragment(DOC_FIELD));
  return Y.encodeStateAsUpdate(doc);
};

const t = (text: string, ...marks: string[]): JSONContent => ({ type: "text", text, ...(marks.length ? { marks: marks.map((type) => ({ type })) } : {}) });
const link = (text: string, href: string): JSONContent => ({ type: "text", text, marks: [{ type: "link", attrs: { href } }] });
const p = (...nodes: JSONContent[]): JSONContent => ({ type: "paragraph", content: nodes });
const same = (got: JSONContent[], want: JSONContent[], why?: string) => assert.equal(keyOf(got), keyOf(want), why);

const EVERYTHING = `# Um
## Dois
### Três
#### Quatro

Texto com **negrito**, *itálico*, ~~riscado~~, ***os dois***, \`código\` e [link](https://example.com/a_(b)?x=1&y=2).\\
Outra linha 😀

- um
- dois
  1. dentro
  2. mais

     > citação na lista

5. cinco
6. seis

> citado
>
> \`\`\`go
> fmt.Println("\`oi\`")
> \`\`\`

---

| Nome | Dono | Nota |
| :--- | :---: | ---: |
| api \\| db | **ana** | um<br>dois |
|  | \`a \\| b\` | ![na célula](draw:figura/slide?ids=c1) |

![Visão \\] geral](draw:figura/slide?ids=s1)

![](draw:figura/selection?ids=a_1,b-2)
`;

test("ida e volta: todos os tipos do schema dão no mesmo conteúdo, e a segunda passagem não muda nada", () => {
  const first = applied([], EVERYTHING);
  assert.deepEqual(first.warnings, []);
  const doc = content(first.state);
  const types = new Set<string>();
  const marks = new Set<string>();
  const walk = (n: JSONContent) => {
    types.add(n.type ?? "");
    n.marks?.forEach((m) => marks.add(m.type));
    n.content?.forEach(walk);
  };
  doc.forEach(walk);
  assert.deepEqual([...types].sort(), Object.keys(schema.nodes).filter((n) => n !== "doc").sort());
  assert.deepEqual([...marks].sort(), Object.keys(schema.marks).sort());

  const markdown = readBack(first.state);
  assert.equal(applied([first.state], markdown).update.length, 0, "o Markdown lido");
  assert.equal(applied([first.state], EVERYTHING).update.length, 0, "o Markdown mandado");
  same(written(markdown), doc);
  assert.equal(readBack(applied([], markdown).state), markdown);
  assert.deepEqual(
    doc.filter((n) => n.type === "figure").map((n) => ({ ...n.attrs })),
    [
      { source: "slide", ids: ["s1"], caption: "Visão ] geral" },
      { source: "selection", ids: ["a_1", "b-2"], caption: "" },
    ],
  );
});

test("o que o documento não representa vira algo previsível, aceito pelo schema", () => {
  const item = (...nodes: JSONContent[]): JSONContent => ({ type: "listItem", content: nodes });
  const cases: [string, JSONContent[], RegExp | null][] = [
    ["**texto com `código` no meio**", [p(t("texto com", "bold"), t(" "), t("código", "code"), t(" "), t("no meio", "bold"))], /em volta de código/],
    ["*a `b`*", [p(t("a", "italic"), t(" "), t("b", "code"))], /em volta de código/],
    ["~~`b`~~", [p(t("b", "code"))], /em volta de código/],
    ["[`f()`](https://example.com)", [p(link("f()", "https://example.com"))], /Link em volta de código/],
    ["- [ ] fazer\n- [x] feito", [{ type: "bulletList", content: [item(p(t("[ ] fazer"))), item(p(t("[x] feito")))] }], null],
    ["![Logo](https://example.com/l.png)", [p(link("Logo", "https://example.com/l.png"))], /virou link/],
    ["![](https://example.com/l.png)", [p(link("https://example.com/l.png", "https://example.com/l.png"))], /virou link/],
    ["<script>alert(1)</script>", [p(t("<script>alert(1)</script>"))], /HTML/],
    ["<div onclick=\"x()\">\n\n<b>a</b> <!-- c -->", [p(t('<div onclick="x()">')), p(t("<b>a</b> <!-- c -->"))], /HTML/],
    ["a<br>b", [p(t("a<br>b"))], /HTML/],
    ["##### Cinco", [{ type: "heading", attrs: { level: 4 }, content: [t("Cinco")] }], /nível 4/],
    ["###### Seis", [{ type: "heading", attrs: { level: 4 }, content: [t("Seis")] }], /nível 4/],
    ["antes ![x](draw:figura/slide?ids=a) depois", [p(t("antes")), { type: "figure", attrs: { source: "slide", ids: ["a"], caption: "x" } }, p(t("depois"))], null],
    ["- ```\n  x\n  ```", [{ type: "bulletList", content: [item(p(), { type: "codeBlock", content: [t("x")] })] }], null],
    ["uma\nlinha", [p(t("uma linha"))], null],
    [">", [{ type: "blockquote", content: [p()] }], null],
    ["", [], null],
  ];
  for (const [markdown, want, warning] of cases) {
    const { state, warnings } = applied([], markdown);
    const got = content(state);
    // `paragraph` sem texto e atributos vazios não diferem.
    same(got, want.map((n) => PMNode.fromJSON(schema, n).toJSON() as JSONContent), markdown);
    if (warning) assert.match(warnings.join("\n"), warning, markdown);
    else assert.deepEqual(warnings, [], markdown);
    assert.equal(applied([state], readBack(state)).update.length, 0, `${markdown}: segunda passagem`);
  }
});

test("marcação que a leitura escreve volta a ser formatação, e só ela", () => {
  // Trechos que se cruzam: a leitura não tem outro jeito de escrever.
  const crossed = p(t("a ", "bold"), t("b", "bold", "italic"), t("c", "italic"));
  const state = stored(crossed);
  assert.match(readBack(state), /<em>c<\/em>/);
  same(written(readBack(state)), [crossed]);
  same(written("<em>a"), [p(t("<em>a"))]);
  same(written('<em class="x">a</em>'), [p(t('<em class="x">a</em>'))]);
});

const hrefs = (nodes: JSONContent[]): string[] =>
  nodes.flatMap((n) => [...(n.marks ?? []).filter((m) => m.type === "link").map((m) => String(m.attrs?.href)), ...hrefs(n.content ?? [])]);

test("endereço que o editor não aceita não vira link, de nenhum jeito", () => {
  const evil = [
    "javascript:alert(1)", "JaVaScRiPt:alert(1)", "data:text/html,x", "DATA:text/html;base64,PHN2Zz4=", "vbscript:x", "file:///etc/passwd", "blob:x", "draw:figura/slide?ids=a",
    "java&#115;cript:alert(1)", "&#x6A;avascript:alert(1)", "javascript&colon;alert(1)", "javascript&#58;alert(1)", "java&#10;script:alert(1)", "java&#9;script:alert(1)",
    "&#1;javascript:alert(1)", "java&#0;script:alert(1)&#10;", "java\\script:alert(1)&#13;", "javascript\\:alert(1)", "&nbsp;javascript:alert(1)", "java&Tab;script:alert(1)", "java&NewLine;script:alert(1)", "java&#x2028;script:x", "javascript%3Aalert(1)", "%6Aavascript:alert(1)", "&#x200B;javascript:alert(1)", "java&shy;script:alert(1)",
  ];
  const forms = (u: string) => [`[x](${u})`, `[x](<${u}>)`, `[x](< ${u}>)`, `[x](<\t${u} >)`, `[x](\n${u}\n)`, `![x](${u.replace(/^draw:/, "data:")})`, `<${u}>`, `[x][r]\n\n[r]: ${u}`, `[r]\n\n[r]:\n<${u}>`, `| a |\n|---|\n| [x](${u}) |`, `# [x](${u})`, `[![x](${u.replace(/^draw:/, "data:")})](${u})`];
  for (const u of evil)
    for (const markdown of forms(u)) {
      const state = applied([], markdown).state;
      assert.deepEqual(hrefs(content(state)), [], markdown);
      // Nem depois de lido e mandado de volta.
      assert.deepEqual(hrefs(written(readBack(state))), [], markdown);
    }
  assert.match(applied([], "[x](javascript:alert(1))").warnings.join(), /não aceita/);
  same(written("[x](javascript:alert(1))"), [p(t("[x](javascript:alert(1))"))]);

  // Uma quebra de linha de verdade no meio do endereço não é link em Markdown.
  assert.deepEqual(hrefs(written("[x](java\nscript:alert(1))")), []);
  assert.deepEqual(hrefs(written("[x](<java\nscript:alert(1)>)")), []);

  const good = ["https://example.com/a?b=c&d=e#f", "http://example.com", "mailto:ana@example.com", "tel:+551199", "/relativo", "#ancora", "ftp://example.com"];
  for (const u of good) assert.deepEqual(hrefs(written(`[x](${u})`)), [u]);
  // O que a leitura estragaria sai codificado, e volta igual.
  for (const u of ["<https://example.com/a b>", "<https://example.com/a(b>", "https://example.com/?a=1&amp;copy;=2", "https://example.com/a\\\\b"]) {
    const state = applied([], `[x](${u})`).state;
    assert.equal(hrefs(content(state)).length, 1, u);
    assert.deepEqual(hrefs(written(readBack(state))), hrefs(content(state)), u);
  }
});

test("figura fora do formato recusa a chamada inteira", () => {
  const bad = [
    "draw:figura/slide?ids=a%20b", "draw:figura/slide?ids=a,", "draw:figura/slide?ids=,a", "draw:figura/slide?ids=é", "draw:figura/slide?ids=a&x=1", "draw:figura/slide", "draw:figura/outra?ids=a", "DRAW:figura/slide?ids=a",
    "draw:figura/slide?ids=a#b", "draw:figura/slide?ids=a b", "<draw:figura/slide?ids=a b>", "< draw:figura/slide?ids=a>", "<draw:figura/slide?ids=a&#10;>", "draw:figura/slide?ids=a.b", "draw:x",
  ];
  for (const src of bad) {
    const answer = applyMarkdown([], `Texto bom.\n\n![x](${src})\n`);
    assert.ok("problem" in answer, src);
    assert.match(answer.problem, /Figura com endereço fora do formato/, src);
  }
  // Em código é só texto.
  same(written("`![x](draw:x)`"), [p(t("![x](draw:x)", "code"))]);
});

const paragraphs = (...texts: string[]) => stored(...texts.map((text) => p(t(text))));
/** O que uma pessoa muda, ao mesmo tempo, num editor com a mesma base. */
const typed = (base: Uint8Array, change: (blocks: Y.XmlElement[]) => void) => {
  const doc = opened(base);
  const before = Y.encodeStateVector(doc);
  change(doc.getXmlFragment(DOC_FIELD).toArray() as Y.XmlElement[]);
  return Y.encodeStateAsUpdate(doc, before);
};
const textAt = (block: Y.XmlElement) => block.get(0) as Y.XmlText;

test("a mudança do agente e a de uma pessoa, da mesma base, se juntam sem perder nenhuma", () => {
  const base = paragraphs("um", "dois", "três", "quatro", "cinco");
  const person = typed(base, (blocks) => textAt(blocks[2]).insert(4, " da pessoa"));
  const texts = (...updates: Uint8Array[]) => content(...updates).map((n) => n.content?.map((c) => c.text).join("") ?? "");
  const cases: Record<string, [string, string[]]> = {
    "outro parágrafo": ["um\n\ndois mudado\n\ntrês\n\nquatro\n\ncinco", ["um", "dois mudado", "três da pessoa", "quatro", "cinco"]],
    // As duas pontas mudam, e o que a pessoa escreve muda de lugar no meio delas.
    "um novo antes e outro mudado depois": ["novo\n\num\n\ndois\n\ntrês\n\nquatro\n\ncinco!", ["novo", "um", "dois", "três da pessoa", "quatro", "cinco!"]],
    "um apagado antes e um novo depois": ["dois\n\ntrês\n\nquatro\n\nnovo\n\ncinco", ["dois", "três da pessoa", "quatro", "novo", "cinco"]],
    "o mesmo parágrafo": ["um\n\ndois\n\nOs três\n\nquatro\n\ncinco", ["um", "dois", "Os três da pessoa", "quatro", "cinco"]],
    "novo colado no mudado": ["um\n\ndois\n\nnovo\n\nO três\n\nquatro\n\ncinco", ["um", "dois", "novo", "O três da pessoa", "quatro", "cinco"]],
  };
  for (const [name, [markdown, want]] of Object.entries(cases)) {
    const { update } = applied([base], markdown);
    const got = texts(base, update, person);
    assert.deepEqual(got, want, name);
    assert.deepEqual(texts(base, person, update), got, `${name}: em qualquer ordem`);
  }
});

test("dentro de lista e tabela, o que não mudou também fica com quem escreve", () => {
  const base = applied([], "- um\n- dois\n- três\n\n| a | b |\n|---|---|\n| 1 | 2 |\n| 3 | 4 |\n").state;
  const person = typed(base, ([list, table]) => {
    textAt((list.get(1) as Y.XmlElement).get(0) as Y.XmlElement).insert(4, " da pessoa");
    textAt(((table.get(2) as Y.XmlElement).get(1) as Y.XmlElement).get(0) as Y.XmlElement).insert(1, " da pessoa");
  });
  const { update } = applied([base], "- zero\n- um\n- dois\n- três!\n\n| a | b |\n|---|---|\n| 0 | 0 |\n| 1 | 2 |\n| 3! | 4 |\n");
  assert.equal(readBack(base, update, person), readBack(applied([], "- zero\n- um\n- dois da pessoa\n- três!\n\n| a | b |\n|---|---|\n| 0 | 0 |\n| 1 | 2 |\n| 3! | 4 da pessoa |\n").state));
});

test("duas mudanças da mesma base não se confundem", () => {
  const base = paragraphs("um", "dois");
  const [a, b] = [applied([base], "um A\n\ndois"), applied([base], "um\n\ndois B")];
  assert.equal(readBack(base, a.update, b.update), "um A\n\ndois B\n");
});

test("a mudança é só a diferença, e o estado é ela mais o que havia", () => {
  const long = Array.from({ length: 200 }, (_, i) => `Parágrafo ${i} com algum texto dentro.`).join("\n\n");
  const base = applied([], long).state;
  const { update, state } = applied([base], long.replace("Parágrafo 100", "Parágrafo cem"));
  assert.ok(update.length > 0 && update.length < 100, `${update.length} bytes`);
  same(content(state), content(base, update));
  // Um emoji trocado por outro com a mesma primeira metade.
  const emoji = paragraphs("a 😀 b");
  assert.equal(readBack(emoji, applied([emoji], "a 😁 b").update), "a 😁 b\n");
  // Tudo apagado.
  assert.deepEqual(content(applied([base], "").state), []);
});

test("o que o Markdown não mostra fica como estava no que não foi mudado", () => {
  const cell = (type: string, text: string, attrs?: Record<string, unknown>): JSONContent => ({ type, attrs, content: [p(t(text))] });
  const table: JSONContent = { type: "table", content: [{ type: "tableRow", content: [cell("tableHeader", "a", { colspan: 2 })] }, { type: "tableRow", content: [cell("tableCell", "b"), cell("tableCell", "c")] }] };
  const bad: JSONContent = { type: "figure", attrs: { source: "slide", ids: ["fora do formato"], caption: "duas\nlinhas" } };
  const base = stored(p(t("um")), p(), table, bad, { type: "bulletList", content: [{ type: "listItem", content: [p(t("x"))] }] }, { type: "bulletList", content: [{ type: "listItem", content: [p(t("y"))] }] });
  const markdown = readBack(base);
  assert.equal(applied([base], markdown).update.length, 0);
  assert.equal(applied([base], markdown.replaceAll("\n\n\n", "\n\n")).update.length, 0, "o mesmo texto com outro espaço");
  const { state, warnings } = applied([base], markdown.replace("um", "um!"));
  assert.deepEqual(warnings, []);
  same(content(state).slice(1, 4), content(base).slice(1, 4));
  // Mexer na própria tabela perde o que ela tinha a mais, e o aviso diz.
  assert.match(applied([base], markdown.replace("| b ", "| B ")).warnings.join(), /não representa/);
});

test("registro estragado: o resto vale, com aviso; sem nenhum legível, recusa", () => {
  const base = paragraphs("um");
  const garbage = new TextEncoder().encode("isto não é um registro");
  const { state, warnings } = applied([garbage, base], "um!");
  assert.equal(readBack(state), "um!\n");
  assert.match(warnings.join(), /não pôde ser lido/);
  assert.deepEqual(applyMarkdown([garbage], "um"), { unreadable: true });
});

test("aninhamento e partes acima do teto recusam a chamada; no teto, passam", () => {
  const nested = (depth: number, mark: string) => `${mark.repeat(depth)}a`;
  for (const mark of ["> ", "- ", "1. ", "> - "]) {
    const levels = mark === "> - " ? MAX_DEPTH / 2 : MAX_DEPTH;
    applied([], nested(levels, mark));
    const answer = applyMarkdown([], nested(levels + 1, mark));
    assert.ok("problem" in answer && /encaixadas demais/.test(answer.problem), mark);
  }
  applied([], "a\n\n".repeat(MAX_PARTS / 2));
  for (const markdown of ["a\n\n".repeat(MAX_PARTS / 2 + 1), "| a |\n|---|\n".concat("| b |\n".repeat(MAX_PARTS / 2)), "**a** b ".repeat(MAX_PARTS / 2 + 1), `|${"a|".repeat(1000)}\n|${"-|".repeat(1000)}\n${"|\n".repeat(5000)}`]) {
    const answer = applyMarkdown([], markdown);
    assert.ok("problem" in answer && /partes demais/.test(answer.problem), markdown.slice(0, 20));
  }
});

test("resultado que não se leria de volta é recusado", () => {
  // Cada um cabe no tamanho do Markdown; o que ele gera, não.
  const repeated = `[a]: https://example.com/${"x".repeat(50_000)}\n\n${"[a] b ".repeat(100)}`;
  assert.deepEqual(applyMarkdown([], repeated), { tooLarge: true });
  const wide = `| ${"x".repeat(50_000)} |\n|---|\n${"| a |\n".repeat(200)}`;
  assert.deepEqual(applyMarkdown([], wide), { tooLarge: true });
});
