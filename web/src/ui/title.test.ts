import assert from "node:assert/strict";
import { test } from "node:test";

import { pageTitle } from "./title.ts";

test("o título da aba leva só a marca Draw", () => {
  assert.equal(pageTitle(), "Draw");
  assert.equal(pageTitle(""), "Draw");
  assert.equal(pageTitle("   "), "Draw");
  assert.equal(pageTitle(null), "Draw");
  assert.equal(pageTitle("Arquitetura"), "Arquitetura · Draw");
  assert.equal(pageTitle("  Entrar "), "Entrar · Draw");
});
