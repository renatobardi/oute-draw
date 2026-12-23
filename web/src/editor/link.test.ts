import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { asksBeforeOpening, linkFrom, linkOpener, openInNewTab, openableLink } from "./link.ts";

test("aceita https, http e mailto, e completa o que veio sem protocolo", () => {
  assert.equal(linkFrom("https://exemplo.com/a"), "https://exemplo.com/a");
  assert.equal(linkFrom("  exemplo.com/a "), "https://exemplo.com/a");
  assert.equal(linkFrom("exemplo.com:8080/a"), "https://exemplo.com:8080/a");
  assert.equal(linkFrom("mailto:a@exemplo.com"), "mailto:a@exemplo.com");
  assert.equal(linkFrom("localhost:3000"), "https://localhost:3000/");
});

test("recusa protocolo que roda código ou lê arquivo", () => {
  for (const bad of ["javascript:alert(1)", "JavaScript:alert(1)", " data:text/html,x", "vbscript:x", "file:///etc/passwd", "java\tscript:alert(1)"]) {
    assert.equal(linkFrom(bad), null, bad);
  }
});

test("número depois dos dois-pontos não vira porta quando o endereço continua", () => {
  assert.equal(linkFrom("mailto:123@exemplo.com"), "mailto:123@exemplo.com");
  assert.equal(linkFrom("javascript:1@exemplo.com"), null);
  assert.equal(linkFrom("data:1@exemplo.com"), null);
  assert.equal(linkFrom("exemplo.com:8080"), "https://exemplo.com:8080/");
  assert.equal(linkFrom("exemplo.com:8080?a=1"), "https://exemplo.com:8080/?a=1");
});

test("recusa vazio, frase e palavra solta", () => {
  for (const bad of ["", "   ", "um texto qualquer", "palavra", "https://"]) assert.equal(linkFrom(bad), null, bad);
});

test("com dedo ou caneta o endereço aparece antes de abrir; com mouse o link abre direto, em outra aba", () => {
  assert.equal(asksBeforeOpening("touch"), true);
  assert.equal(asksBeforeOpening("pen"), true);
  assert.equal(asksBeforeOpening("mouse"), false);
  assert.equal(asksBeforeOpening(""), false);
});

test("o endereço mostrado é o que vai abrir", () => {
  assert.equal(openableLink("https://exemplo.com/a%20b"), "https://exemplo.com/a%20b");
  assert.equal(openableLink("HTTP://Exemplo.com"), "http://exemplo.com/");
  assert.equal(openableLink("mailto:ana@exemplo.com"), "mailto:ana@exemplo.com");
  // Letra cirílica no lugar da latina: a janela mostra o domínio em punycode.
  assert.match(openableLink("https://еxemplo.com")!, /^https:\/\/xn--/);
});

const HOSTILE = [
  "javascript:alert(1)",
  "JavaScript:alert(1)",
  " javascript:alert(1)",
  "java\tscript:alert(1)",
  "\u0001javascript:alert(1)",
  "data:text/html,<script>alert(1)</script>",
  "vbscript:x",
  "file:///etc/passwd",
  "about:blank",
  "blob:https://exemplo.com/x",
  "ftp://exemplo.com/",
  "https://[",
  "https://",
  "https://exemplo.com/a b",
  " https://exemplo.com/",
  "",
];

// Relativos à página do app: o navegador os resolveria para dentro do próprio app.
const RELATIVE = [
  "/oauth2/sign_out",
  "/oauth2/sign_out?rd=https://exemplo.com",
  "/scene/2?element=x",
  "//exemplo.com/x",
  "\\\\exemplo.com\\x",
  "./x",
  "x",
  "#x",
  "?x=1",
  "https:/oauth2/sign_out",
  "https:oauth2/sign_out",
  "https:\\\\exemplo.com",
];

test("endereço hostil vindo do desenho não ganha botão de abrir", () => {
  for (const url of HOSTILE) assert.equal(openableLink(url), null, url);
});

test("endereço relativo ao app não é seguido", () => {
  for (const url of RELATIVE) assert.equal(openableLink(url), null, url);
});

test("o toque mostra o endereço; o mouse abre em outra aba só o endereço aceito", () => {
  const shown: string[] = [];
  const opened: string[] = [];
  const open = linkOpener((link) => shown.push(link), (href) => opened.push(href));
  open("https://exemplo.com/a", "touch");
  open("https://exemplo.com/b", "pen");
  open("/oauth2/sign_out", "touch");
  open("https://exemplo.com/c", "mouse");
  open("https://outro.exemplo/d", "");
  for (const url of [...HOSTILE, ...RELATIVE]) open(url, "mouse");
  // O toque só mostra: quem abre é a janela, que passa o endereço por `openableLink`.
  assert.deepEqual(shown, ["https://exemplo.com/a", "https://exemplo.com/b", "/oauth2/sign_out"]);
  assert.deepEqual(opened, ["https://exemplo.com/c", "https://outro.exemplo/d"]);
});

test("abrir é sempre em outra aba, sem acesso à aba do app e sem dizer de onde veio", () => {
  const calls: unknown[][] = [];
  const g = globalThis as { window?: unknown };
  const before = g.window;
  g.window = { open: (...args: unknown[]) => calls.push(args) };
  try {
    openInNewTab("https://outro.exemplo/d");
  } finally {
    g.window = before;
  }
  assert.deepEqual(calls, [["https://outro.exemplo/d", "_blank", "noopener,noreferrer"]]);
});

// O editor e o adaptador não rodam no Node: o teste confere a ligação entre eles pelo código.
test("o adaptador sempre segura o motor, e o editor e a janela abrem só por openInNewTab", () => {
  const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
  const editor = read("./Editor.tsx");
  const adapter = read("../engine/excalidraw.tsx");
  const preview = read("./LinkPreview.tsx");
  assert.match(editor, /onLinkOpen=\{linkOpener\(setLinkPreview, openInNewTab\)\}/);
  // `preventDefault` vem antes de tudo, sem condição: com mouse, dedo ou caneta.
  assert.match(adapter, /onLinkOpen=\{\(element, event\) => \{\n(\s*\/\/[^\n]*\n)*\s*event\.preventDefault\(\);\n\s*if \(element\.link\) latest\.current\.onLinkOpen\(element\.link, pointerType\.current\);/);
  assert.match(preview, /const href = openableLink\(link\);/);
  assert.match(preview, /if \(href\) openInNewTab\(href\);/);
  // Nenhum outro `window.open` nesses arquivos, e o único do módulo é o de `openInNewTab`.
  for (const source of [editor, adapter, preview]) assert.doesNotMatch(source, /window\.open\(/);
  assert.equal(read("./link.ts").match(/window\.open\(/g)?.length, 1);
});
