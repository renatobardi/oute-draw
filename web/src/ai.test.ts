import assert from "node:assert/strict";
import { test } from "node:test";

import { aiNotice, aiReady, diagramFailureText, dollars, keyErrorText } from "./ai.ts";
import type { AiStatus } from "./api.ts";

const base: AiStatus = { enabled: true, creditEnabled: true, balanceMicro: 3_000_000, ownKeyAvailable: true, hasOwnKey: false, ownKeyHint: "" };

test("o saldo aparece em dólares, sempre para baixo", () => {
  assert.equal(dollars(3_000_000).replace(/\s/g, " "), "US$ 3,00");
  assert.equal(dollars(2_980_875).replace(/\s/g, " "), "US$ 2,98");
  assert.equal(dollars(9_999).replace(/\s/g, " "), "US$ 0,00");
  assert.match(dollars(-9_125), /-/);
});

test("pessoa nova vê o crédito e pode gerar", () => {
  const n = aiNotice(base);
  assert.equal(n.kind, "credit");
  assert.match(n.text, /US\$\s3,00/);
  assert.ok(aiReady(base));
});

test("crédito zerado ou negativo avisa e leva às Configurações quando há onde pôr a chave", () => {
  for (const balanceMicro of [0, -9_125]) {
    const s = { ...base, balanceMicro };
    const n = aiNotice(s);
    assert.equal(n.kind, "empty");
    assert.ok(n.kind === "empty" && n.canAddKey);
    assert.match(n.text, /acabou/);
    assert.match(n.text, /Configurações/);
    assert.ok(!aiReady(s));
  }
});

test("sem DRAW_SECRET_KEY o aviso não manda salvar chave", () => {
  const n = aiNotice({ ...base, balanceMicro: 0, ownKeyAvailable: false });
  assert.equal(n.kind, "empty");
  assert.ok(n.kind === "empty" && !n.canAddKey);
  assert.doesNotMatch(n.text, /chave/);
});

test("chave própria vale mesmo com o crédito zerado, e só mostra o fim dela", () => {
  const s = { ...base, balanceMicro: 0, hasOwnKey: true, ownKeyHint: "7a9z" };
  const n = aiNotice(s);
  assert.equal(n.kind, "own");
  assert.match(n.text, /7a9z/);
  assert.ok(aiReady(s));
});

test("sem chave da casa não há crédito; a chave própria é o caminho", () => {
  assert.equal(aiNotice({ ...base, creditEnabled: false, balanceMicro: 0 }).kind, "empty");
  assert.equal(aiNotice({ ...base, creditEnabled: false, ownKeyAvailable: false, balanceMicro: 0 }).kind, "off");
});

test("antes de saber o saldo, o botão não trava", () => {
  assert.ok(aiReady(null));
});

test("os erros ao salvar a chave ficam em português e não repetem o que foi digitado", () => {
  for (const status of [400, 429, 501, 502, 500]) assert.match(keyErrorText(status), /chave|Claude|servidor/i);
});

test("DSL inválida duas vezes: erro claro com no máximo três achados; outros 422 não são esse erro", () => {
  const text = diagramFailureText(422, "invalid_diagram", ["2:1: Nó x.", "2:5: Nó y.", "3:1: z", "4:1: w"]);
  assert.match(text ?? "", /nem na segunda tentativa/);
  assert.match(text ?? "", /2:1: Nó x\. · 2:5: Nó y\. · 3:1: z$/);
  assert.doesNotMatch(text ?? "", /4:1/);
  assert.match(diagramFailureText(422, "invalid_diagram", undefined) ?? "", /Reescreva a descrição/);
  assert.equal(diagramFailureText(422, undefined, undefined), null);
  assert.equal(diagramFailureText(502, "invalid_diagram", []), null);
});
