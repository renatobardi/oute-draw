import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";

import { serverMessage } from "./apiMessages.ts";

test("a frase em inglês do servidor nunca chega crua à tela", () => {
  assert.equal(serverMessage(400, "comment must have between 1 and 10000 characters"), "O comentário precisa ter de 1 a 10.000 caracteres.");
  assert.equal(serverMessage(409, "too many tokens: revoke one first"), "Há tokens demais. Revogue um antes de criar outro.");
  // Frase desconhecida (por exemplo, a de um erro interno): cai na do status, em português.
  assert.equal(serverMessage(400, "pq: relation does not exist"), "O pedido não foi aceito. Confira o que foi preenchido e tente de novo.");
});

test("status sem frase própria vira uma frase, sem o número", () => {
  for (const status of [400, 409, 418, 422, 429, 500, 502, 503, 0]) {
    const message = serverMessage(status);
    assert.doesNotMatch(message, /\d{3}|Erro/, `${status}: ${message}`);
    assert.match(message, /[.]$/, `${status}: termina com ponto`);
  }
  assert.match(serverMessage(503), /servidor/);
  assert.match(serverMessage(429), /Espere/);
});

test("entrada hostil: frase enorme, com HTML ou com nome de propriedade de objeto não vira mensagem", () => {
  for (const detail of ["<img src=x onerror=alert(1)>", "x".repeat(100_000), "__proto__", "constructor", "toString", "hasOwnProperty"]) {
    const message = serverMessage(400, detail);
    assert.equal(typeof message, "string");
    assert.equal(message, "O pedido não foi aceito. Confira o que foi preenchido e tente de novo.", detail.slice(0, 20));
  }
});

test("as frases traduzidas existem no servidor: uma frase que mudou lá não fica órfã aqui", () => {
  const dir = new URL("../../internal/server/", import.meta.url);
  const go = readdirSync(dir)
    .filter((name) => name.endsWith(".go") && !name.endsWith("_test.go"))
    .map((name) => readFileSync(new URL(name, dir), "utf8"))
    .join("\n");
  const source = readFileSync(new URL("./apiMessages.ts", import.meta.url), "utf8");
  const keys = [...source.split("const KNOWN")[1].split("};")[0].matchAll(/^\s*"([^"]+)":/gm)].map((m) => m[1]);
  assert.ok(keys.length > 20, "a tabela foi lida");
  const missing = keys.filter((key) => !go.includes(`"${key}"`));
  assert.deepEqual(missing, []);
});
