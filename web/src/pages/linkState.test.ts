import assert from "node:assert/strict";
import { test } from "node:test";

import { linkScreen, type ShareInfo } from "./linkState.ts";

const view: ShareInfo = { mode: "view", hasPassword: false };
const edit: ShareInfo = { mode: "edit", hasPassword: false };
const locked: ShareInfo = { mode: "view", hasPassword: true };
const base = { info: null, errorStatus: null, access: "", name: "" };

test("sem resposta ainda: carregando", () => {
  assert.equal(linkScreen(base), "loading");
});

test("404: link indisponível, mesmo com info já lida", () => {
  assert.equal(linkScreen({ ...base, errorStatus: 404 }), "unavailable");
  assert.equal(linkScreen({ ...base, info: view, errorStatus: 404 }), "unavailable");
});

test("outra falha (sem rede, 500): erro com nova tentativa", () => {
  assert.equal(linkScreen({ ...base, errorStatus: 0 }), "error");
  assert.equal(linkScreen({ ...base, errorStatus: 500 }), "error");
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
