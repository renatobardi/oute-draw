import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { scattered } from "../../test/diagrams.ts";

// O mesmo arquivo é conferido pelo gerador em Go (internal/dsl/generators_test.go): os testes de
// cruzamento, aqui, e os de tempo, lá, medem o mesmo diagrama.
test("scattered produz o código guardado para o teste em Go", () => {
  const file = readFileSync(new URL("../../test/fixtures/geradores/sorteio-300-600.txt", import.meta.url), "utf8");
  assert.equal(scattered(300, 600), file);
});
