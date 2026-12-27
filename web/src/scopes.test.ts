import assert from "node:assert/strict";
import test from "node:test";

import type { Scope } from "./api.ts";
import { SCOPES, preChecked } from "./scopes.ts";

test("o escopo de apagar de vez nunca vem marcado: a pessoa o dá de propósito", () => {
  assert.deepEqual(preChecked(["read", "write", "comment", "delete"]), ["read", "write", "comment"]);
  assert.deepEqual(preChecked(["delete"]), []);
  assert.deepEqual(preChecked([]), []);
});

test("a tela conhece cada escopo, e o de apagar avisa que não tem volta", () => {
  const ids: Scope[] = ["read", "write", "comment", "delete"];
  assert.deepEqual(SCOPES.map((s) => s.id), ids);
  assert.match(SCOPES.find((s) => s.id === "delete")?.hint ?? "", /Não tem volta/);
});
