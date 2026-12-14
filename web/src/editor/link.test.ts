import assert from "node:assert/strict";
import { test } from "node:test";

import { linkFrom } from "./link.ts";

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
