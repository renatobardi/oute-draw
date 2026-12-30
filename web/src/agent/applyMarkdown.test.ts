// O caminho de volta do documento: o Markdown de um agente no conteúdo gravado (issue #517).
import assert from "node:assert/strict";
import { test } from "node:test";

import { getSchema, type JSONContent } from "@tiptap/core";
import { Node as PMNode } from "@tiptap/pm/model";
import { prosemirrorJSONToYXmlFragment, yXmlFragmentToProsemirrorJSON } from "@tiptap/y-tiptap";
import * as Y from "yjs";

import { DOC_FIELD, Figure, baseExtensions } from "../document/schema.ts";
import { MAX_DOCUMENT, applyMarkdown, type Applied } from "./applyMarkdown.ts";
import { documentForAgent } from "./document.ts";
import { editDocument } from "./editDocument.ts";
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

/** Cada caractere que não é espaço, com as marcas dele: o que a ida e volta tem de guardar. */
const signature = (node: JSONContent): string =>
  node.type === "text"
    ? [...(node.text ?? "")].map((c) => (/\s/.test(c) ? "" : c + (node.marks ?? []).map((m) => m.type[0]).sort().join("") + " ")).join("")
    : `${node.type}(${(node.content ?? []).map(signature).join("")})`;
const roundTrip = (node: JSONContent, why = "") => {
  const markdown = readBack(stored(node));
  assert.equal(written(markdown).map(signature).join(), signature(node), `${why}${JSON.stringify(markdown)}`);
  return markdown;
};

test("título que termina em # volta inteiro", () => {
  for (const text of ["a #", "#", "##", "a ###", "# a # b #", "C# e F#", "a \\#", "a#"]) {
    for (const marks of [[], ["bold"], ["italic"], ["strike"]]) roundTrip({ type: "heading", attrs: { level: 2 }, content: [t(text, ...marks)] });
  }
  assert.equal(readBack(stored({ type: "heading", attrs: { level: 1 }, content: [t("a # b #")] })), "# a # b \\#\n");
  // Sem espaço antes, o "#" não fecha título nenhum, e não ganha barra.
  assert.equal(readBack(stored({ type: "heading", attrs: { level: 1 }, content: [t("C#")] })), "# C#\n");
});

test("formatação encostada em letra e pontuação volta igual", () => {
  for (const mark of ["bold", "italic", "strike"])
    for (const inner of ["(x)", "x.", ".x", "!", "😀", "*", "~", "a b."])
      for (const [before, after] of [["a", "b"], ["a", ""], ["", "b"], [" ", " "], [".", "."]]) {
        const parts = [before && t(before), t(inner, mark), after && t(after)].filter(Boolean) as JSONContent[];
        roundTrip(p(...parts));
      }
  assert.equal(readBack(stored(p(t("a"), t("(x)", "bold"), t("b")))), "a<strong>(x)</strong>b\n");
  assert.equal(readBack(stored(p(t("a"), t("(x)", "italic"), t("b")))), "a<em>(x)</em>b\n");
  assert.equal(readBack(stored(p(t("a"), t("(x)", "strike"), t("b")))), "a<del>(x)</del>b\n");
  // Onde o delimitador já se lia, a saída é a de sempre.
  assert.equal(readBack(stored(p(t("a "), t("(x)", "bold"), t(" b"), t("c", "italic"), t(". "), t("d", "strike")))), "a **(x)** b*c*. ~~d~~\n");
});

test("ao acaso: formatação em qualquer canto de um texto com pontuação volta igual", () => {
  const { below, pick } = randomDocuments(574);
  const letters = ["a", "b", "é", " "];
  const symbols = [...letters, "(", ")", ".", ",", "!", "#", "*", "_", "~", "<", ">", "&", "😀", "[", "]", "`", "\\", "|", "$", '"'];
  const MARKS = [["bold"], ["italic"], ["strike"], ["bold", "italic"], ["bold", "strike"], ["italic", "strike"], ["bold", "italic", "strike"]];
  const some = (from: string[]) => Array.from({ length: 1 + below(3) }, () => pick(from)).join("");
  for (let i = 0; i < 1500; i++) {
    // Um trecho formatado no meio de texto comum, com qualquer pontuação.
    const one = [t(`a${some(symbols)}`), t(`${some(symbols)}b`, ...pick(MARKS)), t(`${some(symbols)}a`)];
    roundTrip(p(...one), `${i}: ${JSON.stringify(one)}\n`);
    // Dois trechos, um dentro ou depois do outro, sem pontuação colada entre eles.
    const two = [t("a "), t(some(letters) + "b", ...pick(MARKS)), t(" "), t("(x)", ...pick(MARKS)), t(some(letters))];
    roundTrip(p(...two), `${i}: ${JSON.stringify(two)}\n`);
  }
});

test("formatações que se cruzam voltam iguais", () => {
  const italic = t("a", "italic");
  for (const nodes of [[italic, t("b", "italic", "strike"), t("c", "strike")], [t("a", "bold"), t("b", "bold", "strike"), t("c", "strike")], [t("x. ", "bold", "italic"), t("y", "italic")]])
    roundTrip(p(...nodes));
});

test("régua, citação e figura dentro de um item voltam iguais", () => {
  const rule: JSONContent = { type: "horizontalRule" };
  const quote = (text: string): JSONContent => ({ type: "blockquote", content: [p(t(text))] });
  const figure: JSONContent = { type: "figure", attrs: { source: "slide", ids: ["s1"], caption: "f" } };
  const cases = [[rule], [figure, rule], [quote("a"), quote("b")], [quote("a"), quote("b"), quote("c")], [quote("a"), figure], [bullets(item(p(t("x")))), figure], [quote("a"), rule]];
  for (const list of [bullets, numbers])
    for (const rest of cases) {
      for (const node of [list(item(p(t("um")), ...rest), item(p(t("dois")))), list(item(p(t("fora")), bullets(item(p(t("um")), ...rest))))]) {
        const markdown = readBack(stored(node));
        same(written(markdown), content(stored(node)), markdown);
      }
    }
  assert.equal(readBack(stored(bullets(item(p(t("um")), rule)))), "- um\n  ***\n");
  assert.equal(readBack(stored(p(t("um")), rule)), "um\n\n---\n");
});

test("texto hostil ao lado de uma formatação não vira HTML nem link", () => {
  const hostile = ["<script>alert(1)</script>", '<strong onclick="x()">', "</strong><img src=x onerror=1>", "[x](javascript:alert(1))", "<javascript:alert(1)>", "</del>", "\u0000b", "\u0000B<del>"];
  for (const text of hostile)
    for (const mark of ["bold", "italic", "strike"]) {
      const node = p(t("a"), t(`(${text})`, mark), t(text), t("#", mark));
      const clean = JSON.parse(JSON.stringify(node).replaceAll("\\u0000", "\ufffd")) as JSONContent;
      const markdown = readBack(stored(node));
      const { state, warnings } = applied([], markdown);
      // Só as marcas do documento: nenhum link, nenhum aviso de HTML lido como texto.
      assert.equal(content(state).map(signature).join(), signature(clean), markdown);
      assert.deepEqual(warnings, [], markdown);
    }
  // Um endereço com o caractere dos marcadores não forja delimitador, e a conta não cresce com a quantidade deles.
  const forged = `https://a.b/${"\u0000b".repeat(20_000)}${"\u0000B".repeat(20_000)}`;
  const markdown = readBack(stored(p(t("a"), link("(x)", forged), t("b", "bold"))));
  assert.doesNotMatch(markdown, /<strong>|\u0000/);
});

test("muita formatação colada em pontuação: a leitura e a volta terminam dentro do prazo", () => {
  // Cada trecho troca o delimitador pela marcação, o pior caso; o documento fica perto do teto de partes.
  const nodes = Array.from({ length: 1_200 }, () => p(t("a"), t("(x)", "bold"), t("b"), t("(y)", "italic"), t("c"), t("(z)", "strike")));
  const base = stored(...nodes);
  const start = performance.now();
  const markdown = readBack(base);
  applied([], markdown);
  const took = performance.now() - start;
  assert.ok(took < 20_000, `${took} ms`);
});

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
    // Com e sem o escopo read: quem não pode ler também não apaga o que a pessoa digita.
    for (const blind of [false, true]) {
      const answer = applyMarkdown([base], markdown, blind);
      assert.ok("state" in answer, name);
      const got = texts(base, answer.update, person);
      assert.deepEqual(got, want, `${name}, sem read: ${blind}`);
      assert.deepEqual(texts(base, person, answer.update), got, `${name}: em qualquer ordem`);
    }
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

const item = (...nodes: JSONContent[]): JSONContent => ({ type: "listItem", content: nodes });
const bullets = (...items: JSONContent[]): JSONContent => ({ type: "bulletList", content: items });
const numbers = (...items: JSONContent[]): JSONContent => ({ type: "orderedList", attrs: { start: 1 }, content: items });
const grid = (...texts: string[]): JSONContent => ({
  type: "table",
  content: [{ type: "tableRow", content: texts.map((text) => ({ type: "tableHeader", content: [p(t(text))] })) }, { type: "tableRow", content: texts.map((text) => ({ type: "tableCell", content: [p(t(text))] })) }],
});

test("um bloco que a leitura escreve como vários continua o mesmo, com o que alguém digita nele", () => {
  const cases: Record<string, JSONContent> = {
    "sublista num item numerado com espaço no começo": numbers(item(p(t("abc"))), item(p(t(" def")), bullets(item(p(t("alvo"))))), item(p(t("fim")))),
    "item vazio seguido de tabela": bullets(item(p(), grid("alvo"))),
    "item vazio seguido de parágrafo": bullets(item(p(), p(t("alvo")))),
    "item com espaço no começo seguido de parágrafo": numbers(item(p(t(" a")), p(t("alvo")))),
    "item com espaço no começo seguido de código": numbers(item(p(t(" a")), { type: "codeBlock", content: [t("alvo")] })),
    "duas listas seguidas": bullets(item(p(t("alvo")))),
  };
  const findText = (y: Y.XmlFragment): Y.XmlText | undefined => {
    for (const child of y.toArray()) {
      if (child instanceof Y.XmlText) {
        if (child.toString() === "alvo") return child;
      } else {
        const found = findText(child as Y.XmlElement);
        if (found) return found;
      }
    }
  };
  for (const [name, node] of Object.entries(cases)) {
    // O mesmo bloco aparece antes, com outro texto no lugar do alvo: a sequência de um não vale pela do outro.
    const twin = JSON.parse(JSON.stringify(node).replaceAll("alvo", "outro")) as JSONContent;
    const base = name === "duas listas seguidas" ? stored(p(t("um")), node, bullets(item(p(t("b")))), p(t("dois"))) : stored(p(t("um")), twin, p(t("meio")), node, p(t("dois")));
    const markdown = readBack(base);
    assert.equal(applied([base], markdown).update.length, 0, `${name}: o texto devolvido igual`);
    const doc = opened(base);
    const before = Y.encodeStateVector(doc);
    findText(doc.getXmlFragment(DOC_FIELD))?.insert(4, " DA PESSOA");
    const typing = Y.encodeStateAsUpdate(doc, before);
    const changed = applied([base], `novo\n\n${markdown.replace(/dois\n$/, "dois!\n\nfim\n")}`);
    assert.deepEqual(changed.warnings, [], name);
    const got = content(base, changed.update, typing);
    const want = [p(t("novo")), ...content(base, typing).slice(0, -1), p(t("dois!")), p(t("fim"))];
    assert.match(JSON.stringify(got), /alvo DA PESSOA/, name);
    same(got, want, name);
  }
});

/** Documentos ao acaso, sempre os mesmos para a mesma semente. */
const randomDocuments = (seed: number, plain = false) => {
  // mulberry32: o período é longo, e com `Math.imul` a conta cabe num inteiro.
  const below = (n: number) => {
    seed = (seed + 0x6d2b79f5) | 0;
    let x = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) % n;
  };
  const pick = <T>(list: readonly T[]): T => list[below(list.length)];
  const many = <T>(max: number, make: () => T): T[] => Array.from({ length: 1 + below(max) }, make);
  const WORDS = plain ? ["a", "fim b", "dois", "😀", "x, y", "(z)"] : ["a", " def", "fim ", "  dois", "1. x", "- y", "# z", "> q", "| c |", "---", "[ ] t", "*", "`", "<b>", "&amp;", "a\\", "**(x)**", " ", "😀", "2)", "+", "===", "```", "[r]: https://a.b", "a #", "#"];
  const MARKS = [[], [], [], ["bold"], ["italic"], ["strike"], ["code"], ["bold", "italic"]];
  const line = (): JSONContent => plain ? p(t(pick(WORDS), ...pick(MARKS)), ...(below(3) ? [] : [{ type: "hardBreak" }, t(pick(WORDS))])) : p(...(below(5) ? many(3, () => (below(8) ? t(pick(WORDS), ...pick(MARKS)) : { type: "hardBreak" })) : []));
  /** `plain` é um documento sem o que a leitura escreve torto. */
  const items = (depth: number) => many(3, () => item(plain ? p(t(pick(WORDS))) : line(), ...(below(2) ? many(2, () => (plain ? pick([bullets, numbers])(...many(2, () => item(p(t(pick(WORDS)))))) : block(depth - 1))) : [])));
  const block = (depth: number): JSONContent => {
    const inner = () => block(depth - 1);
    switch (below(depth > 0 ? 10 : 5)) {
      case 0:
        return { type: "heading", attrs: { level: 1 + below(4) }, content: line().content?.filter((n) => n.type === "text") };
      case 1:
        return { type: "codeBlock", attrs: { language: pick([null, "go"]) }, content: below(4) ? [t(pick(["x", "a\n\nb", "```", " y\n"]))] : [] };
      case 2:
        return pick<JSONContent>([{ type: "horizontalRule" }, { type: "figure", attrs: { source: "slide", ids: plain ? ["s1"] : pick([["s1"], [], ["fora do formato"]]), caption: pick(["", "a ] b", "x\ny"]) } }]);
      case 5:
      case 6:
        return bullets(...items(depth));
      case 7:
        return { ...numbers(...items(depth)), attrs: { start: pick([1, 1, 3]) } };
      case 8:
        return { type: "blockquote", content: many(2, inner) };
      case 9:
        return { type: "table", content: many(2, () => 0).map((_, row) => ({ type: "tableRow", content: Array.from({ length: 2 }, () => ({ type: plain ? (row ? "tableCell" : "tableHeader") : pick(["tableHeader", "tableCell"]), attrs: { colspan: plain ? 1 : pick([1, 1, 2]) }, content: plain ? [p(t(pick(WORDS)))] : many(2, () => (below(4) ? line() : inner())) })) })) };
      default:
        return line();
    }
  };
  return { below, pick, make: () => many(5, () => block(3)) };
};

test("ao acaso: devolver a própria leitura não muda nada, e somar um parágrafo só soma", () => {
  const { make } = randomDocuments(517);
  for (let i = 0; i < 500; i++) {
    const nodes = make();
    const base = stored(...nodes);
    const markdown = readBack(base);
    assert.equal(applied([base], markdown).update.length, 0, `${i}: ${JSON.stringify(nodes)}\n${markdown}`);
    const more = content(applied([base], `${markdown}\n\nmais um\n`).state);
    same(more.filter((n) => n.content?.[0]?.text !== "mais um"), content(base), `${i}: ${JSON.stringify(nodes)}\n${markdown}`);
  }
});

/** Cada texto do documento, na ordem. */
const textsOf = (y: Y.XmlFragment): Y.XmlText[] => y.toArray().flatMap((c) => (c instanceof Y.XmlText ? [c] : textsOf(c as Y.XmlElement)));
/** Uma pessoa digita ` PESSOA` no fim do texto que tem `word`. */
const typedAt = (base: Uint8Array, word: string) => {
  const doc = opened(base);
  const before = Y.encodeStateVector(doc);
  const text = textsOf(doc.getXmlFragment(DOC_FIELD)).find((x) => x.toDelta().some((d: { insert: string }) => d.insert.split(" ").includes(word)));
  assert.ok(text, word);
  text.insert(text.length, " PESSOA");
  return Y.encodeStateAsUpdate(doc, before);
};

test("duas listas do mesmo tipo, juntas ou com uma linha vazia entre elas: mudar um item não toca nos outros nem nas listas", () => {
  for (const list of [bullets, numbers])
    for (const between of [[], [p()], [p(), p()]])
      for (const inside of [false, true]) {
        const two = (first: string[], second: string[]) => {
          const pair = [list(...first.map((x) => item(p(t(x))))), ...between, list(...second.map((x) => item(p(t(x)))))];
          // Também dentro de um item de outra lista.
          return [p(t("t")), ...(inside ? [bullets(item(p(t("fora")), ...pair))] : pair), p(t("f"))];
        };
        const base = stored(...two(["a", "b"], ["c", "d"]));
        const markdown = readBack(base);
        const mark = (x: string) => new RegExp(`((?:-|\\d\\.) )${x}\\n`);
        const cases: [string, string, string[], string[]][] = [
          ["muda a", markdown.replace(mark("a"), "$1a!\n"), ["a!", "b"], ["c", "d"]],
          ["muda d", markdown.replace(mark("d"), "$1d!\n"), ["a", "b"], ["c", "d!"]],
          ["muda c por outro texto", markdown.replace(mark("c"), "$1outro\n"), ["a", "b"], ["outro", "d"]],
          ["soma à primeira", markdown.replace(/( *)(-|\d\.) b\n/, "$1$2 b\n$1$2 novo\n"), ["a", "b", "novo"], ["c", "d"]],
          ["tira o b", markdown.replace(/ *(-|\d\.) b\n/, ""), ["a"], ["c", "d"]],
        ];
        for (const [name, changed, first, second] of cases) {
          assert.notEqual(changed, markdown, name);
          const { update, warnings } = applied([base], changed);
          const where = `${name}, ${between.length} linhas, ${inside ? "dentro" : "fora"}`;
          assert.deepEqual(warnings, [], where);
          same(content(base, update), content(stored(...two(first, second))), where);
          for (const typedIn of ["b", "c", "d"]) {
            if (name === "tira o b" && typedIn === "b") continue;
            assert.match(JSON.stringify(content(base, update, typedAt(base, typedIn))), / PESSOA/, `${where}: digitado em ${typedIn}`);
          }
        }
      }
  // Um parágrafo no meio das duas: cada uma continua a sua.
  const base = stored(bullets(item(p(t("a")))), p(), bullets(item(p(t("c")))));
  const { update } = applied([base], "- a\n\nnovo\n\n- c\n");
  for (const word of ["a", "c"]) assert.match(JSON.stringify(content(base, update, typedAt(base, word))), / PESSOA/, word);
});

test("juntar duas listas que tinham outro conteúdo no meio dá uma lista só, com aviso", () => {
  const base = stored(numbers(item(p(t("a"))), item(p(t("b")))), p(t("meio")), numbers(item(p(t("c"))), item(p(t("d")))));
  const { state, warnings } = applied([base], "1. a\n2. b\n3. c\n4. d\n");
  same(content(state), content(stored(numbers(...["a", "b", "c", "d"].map((x) => item(p(t(x))))))));
  assert.match(warnings.join(), /pode ter se perdido/);
  assert.equal(applied([state], readBack(state)).update.length, 0);
});

test("texto só de símbolos trocado de lugar também dá aviso", () => {
  for (const text of ["...", "?", "-", "casa"]) {
    const { warnings } = applied([stored(p(t(text)), p(t("um")), p(t("dois")))], `um\n\ndois\n\n\\${text}\n`.replace("\\casa", "casa"));
    assert.match(warnings.join(), /pode ter se perdido/, text);
  }
  assert.deepEqual(applied([stored(p(t("...")), p(t("um")))], "um\n").warnings, []);
});

test("ao acaso: o agente muda um bloco, a pessoa digita em outro, e nada se perde sem aviso", () => {
  for (const plain of [true, false]) {
    const { below, make } = randomDocuments(99, plain);
    let tried = 0;
    for (let i = 0; tried < 400; i++) {
      // Cada texto ganha uma palavra só dele, para o agente e a pessoa acharem o seu.
      let n = 0;
      const mark = (node: JSONContent): JSONContent => {
        const inner = node.content?.map(mark) ?? [];
        const own = node.type === "codeBlock" || inner.some((c) => c.type === "text");
        return own ? { ...node, content: [...inner, t(` w${n++}w`)] } : { ...node, ...(node.content ? { content: inner } : {}) };
      };
      const nodes = make().map(mark);
      if (n < 2) continue;
      const base = stored(...nodes);
      const agent = below(n);
      const person = (agent + 1 + below(n - 1)) % n;
      const markdown = readBack(base);
      const word = `w${agent}w`;
      const kinds = [word + "!", `${word} mais`, "outro"];
      const changed = below(4) ? markdown.replace(word, kinds[below(3)]) : below(2) ? `novo\n\n${markdown.replace(word, "outro")}` : `${markdown.replace(word, "outro")}\n\nnovo\n`;
      const { update, warnings } = applied([base], changed);
      const after = JSON.stringify(content(base, update, typedAt(base, `w${person}w`)));
      tried++;
      const why = `${plain} ${i}: ${JSON.stringify(nodes)}\n${markdown}\nmuda ${word}, digita em w${person}w`;
      if (plain) {
        assert.match(after, / PESSOA/, why);
        assert.deepEqual(warnings, [], why);
      } else if (!/ PESSOA/.test(after)) {
        assert.ok(warnings.some((w) => /pode ter se perdido|não representa/.test(w)), why);
      }
    }
  }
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

test("o estado que pode ficar no lugar dos registros: com o que espera um registro que falta, e nunca com um estragado", () => {
  // Alguém escreveu duas mudanças em sequência, e só a segunda está gravada: ela espera a primeira.
  const doc = opened(stored(p(t("antes"))));
  const log: Uint8Array[] = [Y.encodeStateAsUpdate(doc)];
  const parts: Uint8Array[] = [];
  doc.on("update", (u: Uint8Array) => parts.push(u));
  const text = (doc.getXmlFragment(DOC_FIELD).get(0) as Y.XmlElement).get(0) as Y.XmlText;
  text.insert(5, " um");
  text.insert(8, " dois");
  log.push(parts[1]);
  const out = applied(log, `${readBack(...log)}\n\nnovo`);
  assert.equal(out.damaged, false);
  assert.equal(readBack(out.state), "antes\n\nnovo\n");
  assert.equal(readBack(out.state, parts[0]), "antes um dois\n\nnovo\n", "a primeira chega depois, e a que esperava aparece");

  assert.equal(applied([...log, new Uint8Array([9, 9, 9, 9])], "x").damaged, true);
});

/** Um documento de muitas cópias: apagado, cada bloco deixa uma marca própria, e o resultado junto cresce. */
const byManyHands = (count: number) => {
  const doc = new Y.Doc();
  const fragment = doc.getXmlFragment(DOC_FIELD);
  for (let i = 0; i < count; i++) {
    doc.clientID = 1000 + i;
    fragment.insert(i, [new Y.XmlElement("paragraph")]);
  }
  return Y.encodeStateAsUpdate(doc);
};
/** Um parágrafo digitado por duas pessoas, letra a letra: ele ocupa gravado muito mais do que ocupa escrito. */
const typedByTwo = (letters: number, first = 1) => {
  const doc = new Y.Doc();
  const paragraph = new Y.XmlElement("paragraph");
  const text = new Y.XmlText();
  paragraph.insert(0, [text]);
  doc.getXmlFragment(DOC_FIELD).insert(0, [paragraph]);
  for (let i = 0; i < letters; i++) {
    doc.clientID = first + (i % 2);
    text.insert(i, "a");
  }
  return Y.encodeStateAsUpdate(doc);
};
/** Muitos parágrafos, cada um digitado por duas pessoas, letra a letra: apagado, cada um deixa a sua marca. */
const paragraphsByTwo = (paragraphs: number, letters: number) => {
  const doc = new Y.Doc();
  const fragment = doc.getXmlFragment(DOC_FIELD);
  for (let p = 0; p < paragraphs; p++) {
    doc.clientID = 1;
    const text = new Y.XmlText();
    const paragraph = new Y.XmlElement("paragraph");
    paragraph.insert(0, [text]);
    fragment.insert(p, [paragraph]);
    for (let i = 0; i < letters; i++) {
      doc.clientID = 1 + (i % 2);
      text.insert(i, "a");
    }
  }
  return Y.encodeStateAsUpdate(doc);
};
/** Cada `[a]` repete o endereço: um texto curto que dá um documento do tamanho que se quiser. */
const linked = (links: number) => `[a]: https://example.com/${"x".repeat(10_000)}\n\n${"[a] b ".repeat(links)}`;

test("sem o escopo read, o 413 sai só do Markdown enviado ou só do gravado, e nunca dos dois juntos", () => {
  const blind = (old: Uint8Array[], markdown: string) => {
    const answer = applyMarkdown(old, markdown, true);
    return "state" in answer ? { ownWarnings: answer.ownWarnings } : answer;
  };
  // Cada resposta sobre o vazio é a do Markdown sozinho: 80 passa do teto do texto, e 75 não.
  const texts = [0, 1, 60, 75, 80, 88, 101].map((links) => linked(links));
  const alone = texts.map((markdown) => blind([], markdown));
  assert.deepEqual(alone.map((a) => "tooLarge" in a), [false, false, false, false, true, true, true]);
  const garbage = new Uint8Array([9, 9, 9, 9]);
  // O que apagar os blocos não tira: outro tipo na raiz, e o que chegou sem aquilo de que depende.
  const beside = () => {
    const doc = new Y.Doc();
    doc.getXmlFragment(DOC_FIELD).insert(0, [new Y.XmlElement("paragraph")]);
    doc.getMap("outro").set("k", "x".repeat(300_000));
    return Y.encodeStateAsUpdate(doc);
  };
  const orphan = () => {
    const doc = new Y.Doc();
    const text = new Y.XmlText();
    doc.getXmlFragment(DOC_FIELD).insert(0, [text]);
    const before = Y.encodeStateVector(doc);
    text.insert(0, "x".repeat(300_000));
    return Y.encodeStateAsUpdate(doc, before);
  };
  const docs: Record<string, [Uint8Array[], "o que o vazio responde" | "o gravado recusa tudo"]> = {
    "300 KB fora do documento": [[beside()], "o gravado recusa tudo"],
    "300 KB sem aquilo de que dependem": [[orphan()], "o gravado recusa tudo"],
    "4.000 cópias": [[byManyHands(4_000)], "o que o vazio responde"],
    "12.000 cópias": [[byManyHands(12_000)], "o que o vazio responde"],
    "20.000 cópias": [[byManyHands(20_000)], "o gravado recusa tudo"],
    "30.000 cópias": [[byManyHands(30_000)], "o gravado recusa tudo"],
    "um parágrafo digitado a dois": [[typedByTwo(80_000)], "o que o vazio responde"],
    "2.000 parágrafos digitados a dois": [[paragraphsByTwo(2_000, 20)], "o que o vazio responde"],
    "2.000 parágrafos digitados a dois e um registro estragado": [[paragraphsByTwo(2_000, 20), garbage], "o gravado recusa tudo"],
    "500 parágrafos digitados a dois e um registro estragado": [[paragraphsByTwo(500, 20), garbage], "o que o vazio responde"],
    "4.000 cópias e um registro estragado": [[byManyHands(4_000), garbage], "o que o vazio responde"],
    "12.000 cópias e um registro estragado": [[byManyHands(12_000), garbage], "o gravado recusa tudo"],
  };
  for (const [name, [old, want]] of Object.entries(docs)) {
    for (const [i, markdown] of texts.entries()) {
      const expected = want === "o gravado recusa tudo" && !("tooLarge" in alone[i]) ? { storedTooLarge: true } : alone[i];
      assert.deepEqual(blind(old, markdown), expected, `${name}, ${markdown.length} caracteres`);
    }
  }
  // Com o mesmo texto já lá, também.
  for (const [i, markdown] of texts.entries()) if (!("tooLarge" in alone[i])) assert.deepEqual(blind([applied([], markdown).state], markdown), alone[i]);
});

test("sem o escopo read, a junção que não cabe dá lugar ao texto inteiro, mesmo com o maior número de cópia em uso", () => {
  // O parágrafo digitado a dois fica, e com o resto passaria de 1 MiB; as duas cópias têm os dois maiores números.
  const old = typedByTwo(80_000, 0xfffffffe);
  const markdown = `${"a".repeat(80_000)}\n\n${linked(60)}`;
  const answer = applyMarkdown([old], markdown, true);
  assert.ok("state" in answer, JSON.stringify(answer));
  const empty = applyMarkdown([], markdown, true);
  assert.ok("state" in empty);
  assert.equal(readBack(answer.state), readBack(empty.state));
  assert.equal(readBack(old, answer.update), readBack(empty.state), "o registro que se soma leva ao mesmo texto");
  assert.deepEqual(answer.ownWarnings, empty.ownWarnings);
  // E quem pode ler recebe a recusa de sempre.
  assert.deepEqual(applyMarkdown([old], markdown), { tooLarge: true });
});

test("sem o escopo read, o que fica é o texto mandado, e só ele", () => {
  for (const old of [[typedByTwo(100)], [byManyHands(10)], [stored(p(t("antes")))]]) {
    const answer = applyMarkdown(old, "depois\n", true);
    assert.ok("state" in answer);
    assert.equal(readBack(answer.state), "depois\n");
    assert.equal(readBack(...old, answer.update), "depois\n", "o registro que se soma leva ao mesmo texto");
  }
});

test("sem o escopo read, o maior texto que cabe sozinho entra no lugar do maior gravado que não é recusado", () => {
  const blind = (old: Uint8Array[], markdown: string) => applyMarkdown(old, markdown, true);
  // O gravado: um parágrafo digitado a dois e 1.500 parágrafos escritos de uma vez, que o texto repete e por isso a
  // junção mantém, e o maior número de parágrafos vazios, cada um de uma cópia, que ainda não é recusado por si.
  const [letters, kept] = [56_000, 1_500];
  const heavy = (copies: number) => {
    const doc = new Y.Doc();
    Y.applyUpdate(doc, typedByTwo(letters));
    const fragment = doc.getXmlFragment(DOC_FIELD);
    doc.clientID = 3;
    for (let i = 0; i < kept; i++) {
      const paragraph = new Y.XmlElement("paragraph");
      paragraph.insert(0, [new Y.XmlText(`fica ${i}`)]);
      fragment.insert(1 + i, [paragraph]);
    }
    for (let i = 0; i < copies; i++) {
      doc.clientID = 1000 + i;
      fragment.insert(1 + kept + i, [new Y.XmlElement("paragraph")]);
    }
    return Y.encodeStateAsUpdate(doc);
  };
  let [fits, refused] = [4_000, 20_000];
  while (refused - fits > 100) {
    const middle = (fits + refused) >> 1;
    if ("storedTooLarge" in blind([heavy(middle)], "x\n")) refused = middle;
    else fits = middle;
  }
  const old = heavy(fits);
  // O texto: os mesmos parágrafos com um novo depois de cada um, que a junção põe um a um antes de não caber (cada um
  // deixa a sua marca ao sair), e o endereço repetido até o teto do texto.
  const many = `${"a".repeat(letters)}\n\n${Array.from({ length: kept }, (_, i) => `fica ${i}\n\nentra ${i}\n\n`).join("")}`;
  const text = (links: number) => `${many}${linked(links)}`;
  let [under, over] = [0, 101];
  while (over - under > 1) {
    const middle = (under + over) >> 1;
    if ("tooLarge" in blind([], text(middle))) over = middle;
    else under = middle;
  }
  assert.ok(under > 20 && text(under).length < 100_000, `${under} endereços com ${2 * kept} parágrafos, ${text(under).length} caracteres`);
  const empty = blind([], text(under));
  assert.ok("state" in empty);
  const answer = blind([old], text(under));
  assert.ok("state" in answer, JSON.stringify(answer).slice(0, 200));
  assert.ok(answer.state.length <= MAX_DOCUMENT, `${answer.state.length} bytes guardados`);
  // O que fica é o gravado apagado, as marcas do que a junção pôs e o texto: perto do teto, ou não é o caso.
  assert.ok(answer.state.length > MAX_DOCUMENT - 150_000, `${answer.state.length} bytes guardados: longe do teto`);
  assert.ok(answer.state.length > empty.state.length + 200_000 + kept * 10, `${answer.state.length} bytes guardados, ${empty.state.length} do texto sozinho`);
  assert.equal(readBack(answer.state), readBack(empty.state));
  assert.equal(readBack(old, answer.update), readBack(empty.state), "o registro que se soma leva ao mesmo texto");
});

/**
 * Trocas ao acaso em documentos ao acaso, uma ou duas por chamada, cada uma num texto sorteado: quantas chamadas foram
 * feitas, quantas recusadas, em quantas uma pessoa digitava em outro bloco e quantas tinham duas trocas.
 */
const randomEdits = (seed: number, plain: boolean, count: number) => {
  const { below, make } = randomDocuments(seed, plain);
  const plainOf = (text: Y.XmlText) => (text.toDelta() as { insert: unknown }[]).map((d) => (typeof d.insert === "string" ? d.insert : "")).join("");
  /** O documento sem os blocos de texto em que os trechos estão: esses a troca muda, e ficam como a leitura os escreve. */
  const rest = (nodes: JSONContent[]): JSONContent[] =>
    nodes.map((node) => {
      if (!node.content) return node;
      if (node.type === "codeBlock" || node.content.some((c) => c.type === "text" || c.type === "hardBreak")) return node.content.some((c) => /NOVO[QR]/.test(c.text ?? "")) ? { type: "paragraph", content: [t("o trecho")] } : node;
      return { ...node, content: rest(node.content) };
    });
  const seen = { done: 0, refused: 0, typed: 0, two: 0 };
  for (let i = 0; i < count; i++) {
    const nodes = make();
    const doc = opened(stored(...nodes));
    const texts = textsOf(doc.getXmlFragment(DOC_FIELD));
    if (!texts.length) continue;
    /** Onde cada trecho está: o texto e a posição nele. O segundo, quando há, fica em outro bloco. */
    const passages = [{ text: below(texts.length), at: 0, old: "ALVOQ", fresh: "NOVOQ" }];
    const second = below(texts.length);
    if (below(2) && texts[second].parent !== texts[passages[0].text].parent) passages.push({ text: second, at: 0, old: "ALVOR", fresh: "NOVOR" });
    for (const passage of passages) {
      passage.at = below(plainOf(texts[passage.text]).length + 1);
      texts[passage.text].insert(passage.at, passage.old);
    }
    const base = Y.encodeStateAsUpdate(doc);
    const why = `${plain ? "simples " : ""}${i}: ${JSON.stringify(content(base))}\n${readBack(base)}`;
    const answer = editDocument([base], (markdown) => {
      for (const [n, { old, fresh }] of passages.entries()) {
        if (markdown.split(old).length !== 2) return { refused: { edit: n + 1, count: markdown.split(old).length - 1 } };
        markdown = markdown.replace(old, fresh);
      }
      return { text: markdown };
    });
    // A leitura pode escrever o trecho duas vezes (um endereço repetido): a troca nem começa.
    if ("refused" in answer) continue;
    if ("unkept" in answer) {
      // No documento que o Markdown devolve igual não há o que recusar.
      assert.ok(!plain, `${JSON.stringify(answer)}\n${why}`);
      seen.refused++;
      continue;
    }
    assert.ok("state" in answer, `${JSON.stringify(answer)}\n${why}`);
    seen.done++;
    if (passages.length > 1) seen.two++;

    // O que tinha de acontecer no gravado: só o texto de cada trecho muda.
    const wanted = opened(base);
    const own = textsOf(wanted.getXmlFragment(DOC_FIELD));
    wanted.transact(() => {
      for (const { text, at, old, fresh } of passages) {
        own[text].delete(at, old.length);
        own[text].insert(at, fresh);
      }
    });
    same(rest(content(base, answer.update as Uint8Array)), rest(content(Y.encodeStateAsUpdate(wanted))), why);

    // Uma pessoa digita em outro bloco, sobre o documento de antes, e o registro dela chega depois.
    const person = opened(base);
    const others = textsOf(person.getXmlFragment(DOC_FIELD));
    const other = below(others.length);
    if (passages.some(({ text }) => others[other].parent === others[text].parent)) continue;
    const before = Y.encodeStateVector(person);
    others[other].insert(plainOf(others[other]).length, "DIGITADO");
    const typed = Y.encodeStateAsUpdate(person, before);
    own[other].insert(plainOf(own[other]).length, "DIGITADO");
    same(rest(content(base, answer.update as Uint8Array, typed)), rest(content(Y.encodeStateAsUpdate(wanted))), `com a pessoa digitando: ${why}`);
    seen.typed++;
  }
  return seen;
};

test("ao acaso: a troca de um trecho deixa o resto como está gravado, ou é recusada", (context) => {
  // Com tudo o que a leitura escreve torto: a recusa existe, e não é a saída de sempre.
  const hostile = randomEdits(519, false, 1500);
  context.diagnostic(`com o que a leitura escreve torto: ${JSON.stringify(hostile)}`);
  assert.ok(hostile.done > hostile.refused && hostile.refused > 100 && hostile.typed > 300 && hostile.two > 100, JSON.stringify(hostile));
  // Sem nada disso, toda troca é feita.
  const plain = randomEdits(520, true, 500);
  context.diagnostic(`sem nada disso: ${JSON.stringify(plain)}`);
  assert.ok(plain.done > 400 && plain.typed > 200 && plain.two > 100, JSON.stringify(plain));
});
