import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { asksBeforeOpening, linkFrom, linkOpener, openableLink } from "./link.ts";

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

test("com dedo ou caneta o endereço aparece antes de abrir; com mouse o link abre direto", () => {
  assert.equal(asksBeforeOpening("touch"), true);
  assert.equal(asksBeforeOpening("pen"), true);
  assert.equal(asksBeforeOpening("mouse"), false);
  assert.equal(asksBeforeOpening(""), false);
});

test("o endereço mostrado é o que vai abrir, já resolvido", () => {
  const page = "https://draw.example/scene/1";
  assert.equal(openableLink("https://exemplo.com/a b", page), "https://exemplo.com/a%20b");
  assert.equal(openableLink("/scene/2?element=x", page), "https://draw.example/scene/2?element=x");
  assert.equal(openableLink("mailto:ana@exemplo.com", page), "mailto:ana@exemplo.com");
  // Letra cirílica no lugar da latina: a janela mostra o domínio em punycode.
  assert.match(openableLink("https://еxemplo.com", page)!, /^https:\/\/xn--/);
});

test("endereço hostil vindo do desenho não ganha botão de abrir", () => {
  const page = "https://draw.example/scene/1";
  for (const url of ["javascript:alert(1)", "JavaScript:alert(1)", " javascript:alert(1)", "java\tscript:alert(1)", "data:text/html,<script>alert(1)</script>", "vbscript:x", "file:///etc/passwd", "about:blank", "https://["]) {
    assert.equal(openableLink(url, page), null, url);
  }
});

test("o toque mostra o endereço e segura o motor; o mouse deixa o motor abrir", () => {
  const shown: string[] = [];
  const open = linkOpener((link) => shown.push(link));
  assert.equal(open("https://exemplo.com/a", "touch"), true);
  assert.equal(open("https://exemplo.com/b", "pen"), true);
  assert.equal(open("https://exemplo.com/c", "mouse"), false);
  assert.deepEqual(shown, ["https://exemplo.com/a", "https://exemplo.com/b"]);
});

// O editor e o adaptador não rodam no Node: o teste confere que o link passa de um para o outro.
test("o editor liga onLinkOpen a linkOpener, e o adaptador segura o link assumido", () => {
  const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
  assert.match(read("./Editor.tsx"), /onLinkOpen=\{linkOpener\(setLinkPreview\)\}/);
  assert.match(read("../engine/excalidraw.tsx"), /latest\.current\.onLinkOpen\(element\.link, pointerType\.current\)\) event\.preventDefault\(\);/);
});
