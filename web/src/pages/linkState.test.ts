import assert from "node:assert/strict";
import { test } from "node:test";

import { linkScreen, type ShareInfo } from "./linkState.ts";

const view: ShareInfo = { mode: "view", hasPassword: false };
const edit: ShareInfo = { mode: "edit", hasPassword: false };
const locked: ShareInfo = { mode: "view", hasPassword: true };
const base = { info: null, failure: null, access: "", name: "" };

test("sem resposta ainda: carregando", () => {
  assert.equal(linkScreen(base), "loading");
});

test("404 sem motivo: link indisponível, mesmo com info já lida", () => {
  assert.equal(linkScreen({ ...base, failure: { status: 404 } }), "unavailable");
  assert.equal(linkScreen({ ...base, info: view, failure: { status: 404 } }), "unavailable");
  assert.equal(linkScreen({ ...base, failure: { status: 404, reason: "outro" } }), "unavailable");
});

test("404 com motivo: tela própria de expirado e de revogado", () => {
  assert.equal(linkScreen({ ...base, failure: { status: 404, reason: "expired" } }), "expired");
  assert.equal(linkScreen({ ...base, info: locked, failure: { status: 404, reason: "revoked" } }), "revoked");
});

test("outra falha (sem rede, 500): erro com nova tentativa", () => {
  assert.equal(linkScreen({ ...base, failure: { status: 0 } }), "error");
  assert.equal(linkScreen({ ...base, failure: { status: 500 } }), "error");
});

test("link com senha: pede a senha até haver prova de acesso", () => {
  assert.equal(linkScreen({ ...base, info: locked }), "password");
  assert.equal(linkScreen({ ...base, info: locked, access: "prova" }), "drawing");
});

test("leitura abre anônima; edição pede o nome uma vez", () => {
  assert.equal(linkScreen({ ...base, info: view }), "drawing");
  assert.equal(linkScreen({ ...base, info: edit }), "name");
  assert.equal(linkScreen({ ...base, info: edit, name: "Ana" }), "drawing");
});

test("a tela da senha diz por que não abriu", async () => {
  const { unlockMessage } = await import("./linkState.ts");
  assert.match(unlockMessage(401), /Senha incorreta/);
  assert.match(unlockMessage(429), /Muitas tentativas/);
  for (const status of [0, 400, 500, 503]) assert.match(unlockMessage(status), /Não foi possível conferir/);
});
