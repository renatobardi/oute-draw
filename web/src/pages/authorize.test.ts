import assert from "node:assert/strict";
import test from "node:test";

import { leaveTo, problemText, readRequest, refusalOf } from "./authorize.ts";

test("o pedido é lido campo a campo, e o que não é do pedido fica de fora", () => {
  const q = readRequest("?client_id=abc&redirect_uri=http%3A%2F%2F127.0.0.1%3A7%2Fcb&state=s&state=outro&code_challenge=x&allow=true&workspace=oute&scopes=write&__proto__=1");
  assert.equal(q.client_id, "abc");
  assert.equal(q.redirect_uri, "http://127.0.0.1:7/cb");
  assert.equal(q.state, "s"); // a primeira
  assert.equal(q.response_type, ""); // ausente vira vazio, e o servidor recusa
  // A resposta da pessoa nunca vem do endereço.
  for (const k of ["allow", "workspace", "scopes", "__proto__"]) assert.equal(Object.hasOwn(q, k), false, k);
  assert.deepEqual(Object.keys(readRequest("")).sort(), ["client_id", "code_challenge", "code_challenge_method", "redirect_uri", "resource", "response_type", "scope", "state"]);
});

test("a tela só navega para um endereço de aplicativo, nunca para algo que roda na página", () => {
  for (const ok of ["https://exemplo.test/cb?code=1&state=s", "http://127.0.0.1:7777/callback?code=1", "http://localhost/cb", "http://[::1]:9/cb", "cursor://anysphere.cursor-mcp/oauth/callback?code=1", "com.exemplo.app:/cb?code=1"])
    assert.equal(leaveTo(ok), ok, ok);
  for (const bad of [
    "javascript:alert(1)",
    "JavaScript:alert(1)",
    " javascript:alert(1)",
    "java\nscript:alert(1)",
    "java\tscript:alert(1)",
    "\u0001javascript:alert(1)",
    "data:text/html,<script>alert(1)</script>",
    "vbscript:msgbox(1)",
    "blob:https://exemplo.test/1",
    "file:///etc/passwd",
    "about:blank",
    "view-source:https://exemplo.test",
    "http://exemplo.test/cb",
    "http://localhost.exemplo.test/cb",
    "http://127.0.0.1@exemplo.test/cb",
    "//exemplo.test/cb",
    "/api/tokens",
    "",
    "   ",
    "https://exemplo.test/cb\n",
    null,
    undefined,
    42,
    {},
    ["https://exemplo.test"],
  ])
    assert.equal(leaveTo(bad), null, String(bad));
});

test("o texto de um erro vem da tela, nunca do que o servidor ou o aplicativo escreveram", () => {
  const known = new Set(["invalid_client", "invalid_request", undefined].map(problemText));
  for (const code of ["<script>alert(1)</script>", "constructor", "__proto__", "", "server_error", "invalid_scope"]) {
    const text = problemText(code);
    assert.ok(known.has(text), code);
    assert.ok(!text.includes("<"), code);
  }
});

test("a volta de um erro mostra o destino, e um endereço que não serve não vira botão", () => {
  assert.deepEqual(refusalOf("m", "https://evil.test/cb?error=x"), { text: "m", back: { to: "https://evil.test/cb?error=x", where: "evil.test" } });
  assert.equal(refusalOf("m", "https://exemplo.test@evil.test/cb").back?.where, "evil.test"); // o destino de verdade
  assert.equal(refusalOf("m", "http://127.0.0.1:7/cb").back?.where, "127.0.0.1:7");
  for (const app of ["cursor://anysphere.cursor-mcp/cb", "googlechromes://evil.test/cb", "x-safari-https:/evil.test", "app://open?url=https://evil.test"]) assert.equal(refusalOf("m", app).back?.where, app);
  for (const bad of ["javascript:alert(1)", "http://evil.test/cb", "//evil.test", "", undefined]) assert.deepEqual(refusalOf("m", bad), { text: "m" }, String(bad));
});
