// A guarda é o que impede o roteiro de escrever fora do workspace descartável: ela tem teste próprio.
import assert from "node:assert/strict";
import { test } from "node:test";
import { Run, SLUG_RE, parseCookies } from "../lib/harness.mjs";

const run = () => {
  const r = new Run({ base: "https://draw.example.com" });
  r.slug = "e2e-20261226-013000";
  return r;
};

test("leitura passa sempre", () => {
  assert.equal(run().forbidden("GET", "/api/w/workspace-real/scenes"), "");
  assert.equal(run().forbidden("HEAD", "/api/account"), "");
});

test("escrita só no workspace descartável", () => {
  const r = run();
  assert.equal(r.forbidden("POST", "/api/w/e2e-20261226-013000/scenes"), "");
  assert.equal(r.forbidden("DELETE", "/api/w/e2e-20261226-013000/workspace"), "");
  for (const [method, path] of [
    ["POST", "/api/w/workspace-real/scenes"],
    ["DELETE", "/api/w/workspace-real/workspace"],
    ["PUT", "/api/w/workspace-real/library"],
    ["PATCH", "/api/w/e2e-20261226-013001/scenes/1"],
    ["DELETE", "/api/w/E2E-20261226-013000/workspace"],
  ]) assert.notEqual(r.forbidden(method, path), "", `${method} ${path} devia ser barrado`);
});

test("antes de o workspace existir, nenhuma escrita em workspace passa", () => {
  const r = new Run({ base: "https://draw.example.com" });
  assert.notEqual(r.forbidden("POST", "/api/w/qualquer/scenes"), "");
  assert.notEqual(r.forbidden("DELETE", "/api/w//workspace"), "");
});

test("um workspace com nome fora do padrão nunca é alvo, mesmo se virar o do roteiro", () => {
  const r = run();
  r.slug = "workspace-real";
  assert.notEqual(r.forbidden("DELETE", "/api/w/workspace-real/workspace"), "");
});

test("conta, admin, aceite e convite ficam fora", () => {
  const r = run();
  for (const [method, path] of [
    ["DELETE", "/api/account"],
    ["POST", "/api/admin/workspaces/abc/delete"],
    ["POST", "/api/admin/workspaces/abc/suspend"],
    ["POST", "/api/legal/accept"],
    ["POST", "/api/invites/accept"],
  ]) assert.notEqual(r.forbidden(method, path), "", `${method} ${path} devia ser barrado`);
});

test("escrita que o roteiro não conhece é barrada", () => {
  const r = run();
  for (const path of ["/api/qualquer-coisa-nova", "/api/users/1", "/api/w", "/api/workspaces/e2e-20261226-013000/outra-coisa"]) assert.notEqual(r.forbidden("POST", path), "", `${path} devia ser barrado`);
});

test("o perfil, a prévia do convite, o link público e a API de agentes passam", () => {
  const r = run();
  for (const [method, path] of [["PUT", "/api/profile"], ["POST", "/api/profile/avatar"], ["POST", "/api/invites/preview"], ["POST", "/api/public/s/token/unlock"], ["POST", "/api/v1/scenes"]]) assert.equal(r.forbidden(method, path), "");
});

test("só autoriza aplicativo no workspace descartável", () => {
  const r = run();
  const consent = (body) => r.forbidden("POST", "/api/oauth/consent", body);
  assert.equal(consent(JSON.stringify({ allow: true, workspace: "e2e-20261226-013000", scopes: ["read"] })), "");
  assert.equal(consent({ allow: true, workspace: "e2e-20261226-013000" }), "");
  assert.equal(consent(JSON.stringify({ allow: false })), "");
  for (const body of [JSON.stringify({ allow: true, workspace: "workspace-real" }), JSON.stringify({ allow: true }), JSON.stringify({ workspace: "workspace-real" }), JSON.stringify({ allow: "false", workspace: "workspace-real" }), "null", "isto não é JSON", undefined]) assert.notEqual(consent(body), "", `${body} devia ser barrado`);
  r.slug = "workspace-real";
  assert.notEqual(consent(JSON.stringify({ allow: true, workspace: "workspace-real" })), "");
});

test("só cria e só mantém workspace com o nome do roteiro", () => {
  const r = run();
  assert.equal(r.forbidden("POST", "/api/workspaces", JSON.stringify({ name: "x", slug: "e2e-20261226-013000" })), "");
  assert.equal(r.forbidden("POST", "/api/workspaces", { name: "x", slug: "e2e-20261226-013000" }), "");
  assert.notEqual(r.forbidden("POST", "/api/workspaces", JSON.stringify({ name: "x", slug: "meu-time" })), "");
  assert.notEqual(r.forbidden("POST", "/api/workspaces", "isto não é JSON"), "");
  assert.notEqual(r.forbidden("POST", "/api/workspaces", undefined), "");
  assert.equal(r.forbidden("POST", "/api/workspaces/e2e-20261226-013000/keep"), "");
  assert.notEqual(r.forbidden("POST", "/api/workspaces/meu-time/keep"), "");
});

test("o nome do workspace do roteiro", () => {
  assert.match("e2e-20261226-013000", SLUG_RE);
  for (const bad of ["e2e", "e2e-2026", "meu-e2e-20261226-013000", "e2e-20261226-013000-x", "e2e-explorar"]) assert.doesNotMatch(bad, SLUG_RE);
});

test("o segredo da sessão: um cookie, vários, ou só o valor", () => {
  const base = "https://draw.example.com";
  assert.deepEqual(parseCookies("abc", "_oute_draw", base).map((c) => [c.name, c.value]), [["_oute_draw", "abc"]]);
  assert.deepEqual(parseCookies("_oute_draw_0=a=b; _oute_draw_1=c", "_oute_draw", base).map((c) => [c.name, c.value]), [["_oute_draw_0", "a=b"], ["_oute_draw_1", "c"]]);
  const [c] = parseCookies("_oute_draw=v", "_oute_draw", base);
  assert.equal(c.domain, "draw.example.com");
  assert.equal(c.secure, true);
});

test("o relatório não leva o segredo nem o e-mail da conta", () => {
  const r = run();
  r.me = { user: { email: "pessoa.real@gmail.com" } };
  r.secret("valor-do-cookie-secreto");
  const out = r.mask("falhou para pessoa.real@gmail.com com valor-do-cookie-secreto e outra@empresa.com.br; exemplo@example.com fica");
  assert.ok(!out.includes("pessoa.real"));
  assert.ok(!out.includes("valor-do-cookie-secreto"));
  assert.ok(!out.includes("empresa.com.br"));
  assert.ok(out.includes("exemplo@example.com"));
});

test("com a identidade posta pelo roteiro (CI), aceitar convite e termos passam; conta e admin continuam fora", () => {
  const ci = new Run({ base: "http://127.0.0.1:18011", local: true, identity: "ana-e2e@exemplo.test" });
  ci.slug = "e2e-20261226-013000";
  for (const [method, path] of [["POST", "/api/invites/accept"], ["POST", "/api/legal/accept"]]) assert.equal(ci.forbidden(method, path), "", `${method} ${path} devia passar no CI`);
  for (const [method, path] of [["DELETE", "/api/account"], ["POST", "/api/admin/workspaces/abc/delete"], ["POST", "/api/w/workspace-real/scenes"]]) assert.notEqual(ci.forbidden(method, path), "", `${method} ${path} devia seguir barrado`);
});

test("sem app local com identidade posta, o aceite continua barrado e o cookie de identidade não se cria", () => {
  for (const cfg of [
    { base: "http://127.0.0.1:8080", local: true, identity: "" }, // app local em modo dev
    { base: "https://draw.example.com", local: false, identity: "ana-e2e@exemplo.test" }, // um endereço de verdade
  ]) {
    const r = new Run(cfg);
    assert.notEqual(r.forbidden("POST", "/api/invites/accept"), "");
    assert.notEqual(r.forbidden("POST", "/api/legal/accept"), "");
  }
  assert.throws(() => new Run({ base: "https://draw.example.com", local: false, identity: "ana-e2e@exemplo.test" }).identityCookie("ana-e2e@exemplo.test"), /só vale contra um app local/);
});
