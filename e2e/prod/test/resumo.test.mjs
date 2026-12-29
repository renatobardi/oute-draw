// O veredito do CI sobre as partes: reprova o que não foi provado (nenhuma jornada, parte sem resultado, pulada fora da lista, estouro de tempo).
import assert from "node:assert/strict";
import { test } from "node:test";
import { TETO_MS, judge } from "../lib/resumo.mjs";

const j = (suite, name, status = "ok", reason = "") => ({ suite, name, status, reason, ms: 1 });
const part = (parte, jornadasLista, extra = {}) => ({ parte, jornadasLista, fatal: "", ficaram: 0, tempoMs: 1000, ...extra });
const expected = [j("01", "a"), j("03", "b"), j("07", "c")].map(({ suite, name }) => ({ suite, name }));
const ok = [part("1/2", [j("01", "a"), j("03", "b")]), part("2/2", [j("07", "c")])];
const problems = (parts, skippable = []) => judge({ parts, expected, skippable }).problems;

test("tudo rodou e passou: aprovado", () => {
  const v = judge({ parts: ok, expected, skippable: [] });
  assert.deepEqual(v.problems, []);
  assert.equal(v.jornadas, 3);
  assert.equal(v.passaram, 3);
});

test("zero jornada reprova, mesmo com as partes verdes", () => {
  assert.match(problems([part("1/2", []), part("2/2", [])]).join("\n"), /nenhuma jornada rodou/);
});

test("uma parte sem resultado reprova", () => {
  assert.match(problems([ok[0]]).join("\n"), /faltou o resultado da parte 2\/2/);
  assert.match(problems([]).join("\n"), /nenhuma jornada rodou/);
});

test("jornada do roteiro que não rodou em parte nenhuma reprova, e a que o roteiro não lista também", () => {
  assert.match(problems([part("1/2", [j("01", "a")]), part("2/2", [j("07", "c")])]).join("\n"), /"03 · b" não rodou em parte nenhuma/);
  assert.match(problems([ok[0], part("2/2", [j("07", "c"), j("77", "x")])]).join("\n"), /"77 · x" rodou e o roteiro não a lista/);
});

test("falhou reprova; pulada só passa se estiver na lista", () => {
  assert.match(problems([part("1/2", [j("01", "a"), j("03", "b", "falhou")]), ok[1]]).join("\n"), /falhou: 03 · b/);
  const skipped = [part("1/2", [j("01", "a", "pulado", "sem Google"), j("03", "b")]), ok[1]];
  assert.match(problems(skipped).join("\n"), /pulado fora da lista de puladas: 01 · a \(sem Google\)/);
  assert.deepEqual(problems(skipped, [{ suite: "01", name: "a", motivo: "sem Google" }]), []);
  assert.match(problems([part("1/2", [j("01", "a", "bloqueado"), j("03", "b")]), ok[1]], [{ suite: "01", name: "b", motivo: "x" }]).join("\n"), /bloqueado fora da lista/);
});

test("parada fatal, item que ficou para trás e parte acima do teto reprovam", () => {
  assert.match(problems([part("1/2", ok[0].jornadasLista, { fatal: "sem sessão\nmais" }), ok[1]]).join("\n"), /a parte 1\/2 parou: sem sessão/);
  assert.match(problems([part("1/2", ok[0].jornadasLista, { ficaram: 2 }), ok[1]]).join("\n"), /deixou 2 item/);
  assert.match(problems([part("1/2", ok[0].jornadasLista, { tempoMs: TETO_MS + 1 }), ok[1]]).join("\n"), /mais que o teto/);
  assert.deepEqual(problems([part("1/2", ok[0].jornadasLista, { tempoMs: TETO_MS }), ok[1]]), []);
});

test("partes que não dizem de quantas são reprovam", () => {
  assert.match(problems([part("", ok[0].jornadasLista), ok[1]]).join("\n"), /não dizem de quantas são/);
  assert.match(problems([part("1/2", ok[0].jornadasLista), part("2/3", ok[1].jornadasLista)]).join("\n"), /não dizem de quantas são/);
});

test("a jornada que roda em todas as partes (02 e 99) precisa passar em todas", () => {
  const e = [{ suite: "02", name: "cria" }];
  const parts = [part("1/2", [j("02", "cria")]), part("2/2", [j("02", "cria", "falhou")])];
  assert.match(judge({ parts, expected: e, skippable: [] }).problems.join("\n"), /falhou: 02 · cria/);
});
