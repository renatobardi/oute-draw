// A divisão em partes: toda suíte roda em uma parte, nenhuma em duas, e nenhuma parte fica muito mais pesada que as outras.
import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { test } from "node:test";
import { PESOS, partir, parseParte } from "../lib/partes.mjs";

const ids = readdirSync(new URL("../suites/", import.meta.url)).filter((f) => f.endsWith(".mjs")).map((f) => f.replace(/\.mjs$/, "")).filter((id) => !/^(02|99)-/.test(id));

test("cada suíte cai em exatamente uma parte, para qualquer número de partes", () => {
  for (const total of [1, 2, 3, 4, 7]) {
    const parts = partir(ids, total);
    assert.equal(parts.length, total);
    assert.deepEqual(parts.flat().sort(), [...ids].sort(), `com ${total} partes alguma suíte sumiu ou repetiu`);
  }
});

test("as três partes ficam equilibradas pelos pesos (a mais pesada, até 25% acima da média)", () => {
  const parts = partir(ids, 3).map((p) => p.reduce((s, id) => s + (PESOS[id] ?? 30), 0));
  const media = parts.reduce((a, b) => a + b) / 3;
  assert.ok(Math.max(...parts) <= media * 1.25, `partes de peso ${parts.join(", ")}`);
});

test("toda suíte do roteiro tem peso: uma nova sem peso entra como padrão e este teste lembra de medi-la", () => {
  assert.deepEqual(ids.filter((id) => !(id in PESOS)), []);
});

test("a divisão não muda de uma chamada para outra", () => {
  assert.deepEqual(partir(ids, 3), partir([...ids].reverse(), 3));
});

test("E2E_PARTE: n/total, ou vazio para rodar tudo", () => {
  assert.equal(parseParte(""), null);
  assert.deepEqual(parseParte("2/3"), { n: 2, total: 3 });
  for (const ruim of ["0/3", "4/3", "a/b", "2", "2/3/4", "-1/3"]) assert.throws(() => parseParte(ruim), /E2E_PARTE/, ruim);
});
