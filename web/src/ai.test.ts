import assert from "node:assert/strict";
import { test } from "node:test";

import { aiNotice, aiReady, diagramFailureText, dollars, editFailureText, editIsStale, keyErrorText, previewLines, previewSummary } from "./ai.ts";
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
  const typed = "sk-or-v1-abcdef123456";
  const expected: Record<number, RegExp> = {
    400: /não foi aceita.*chave inteira do OpenRouter/,
    429: /OpenRouter pediu para esperar/,
    501: /não guarda chaves próprias/,
    502: /Não foi possível conferir a chave agora/,
    500: /Não foi possível salvar a chave/,
  };
  for (const [status, pattern] of Object.entries(expected)) {
    const text = keyErrorText(Number(status));
    assert.match(text, pattern, `status ${status}`);
    assert.ok(!text.includes(typed), `status ${status} repete a chave`);
  }
  assert.equal(keyErrorText(418), keyErrorText(500), "status desconhecido cai na mensagem genérica");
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

test("a edição recusada duas vezes diz que o desenho não mudou e o que a IA errou", () => {
  assert.equal(editFailureText(500, "invalid_edit", []), null);
  assert.equal(editFailureText(422, "invalid_diagram", []), null);
  const text = editFailureText(422, "invalid_edit", ['Operação 1 (remove_node): o nó "x" não existe.', "b", "c", "d"])!;
  assert.match(text, /O desenho não mudou/);
  assert.match(text, /o nó "x" não existe/);
  assert.doesNotMatch(text, / · d$/, "só os 3 primeiros");
});

test("a prévia diz o que entra, o que muda e o que sai", () => {
  const preview = {
    added: [{ kind: "node" as const, id: "cache", text: "Cache" }, { kind: "edge" as const, id: "api → cache", text: "API → Cache" }],
    changed: [{ kind: "node" as const, id: "api", text: "API", what: ['rótulo: "API" → "Gateway"', "sai do grupo"] }],
    removed: [{ kind: "group" as const, id: "g1", text: "Servidor" }],
  };
  assert.deepEqual(previewLines(preview), [
    { sign: "+", text: "nó Cache" },
    { sign: "+", text: "ligação API → Cache" },
    { sign: "~", text: 'nó API: rótulo: "API" → "Gateway"; sai do grupo' },
    { sign: "-", text: "grupo Servidor" },
  ]);
  assert.equal(previewSummary(preview), "2 entram, 1 muda, 1 sai");
  assert.equal(previewSummary({ added: [], changed: [], removed: [] }), "Nada muda");
});

test("a prévia não vale se o desenho mudou desde o pedido", () => {
  assert.equal(editIsStale("a > b", "a > b"), false);
  assert.equal(editIsStale("a > b", "a > b\nc"), true);
  assert.equal(editIsStale("a > b", null), true);
});
