// Quadros e orçamento da IA (#147): o que conta em cada quadro e o que passa do limite.
import assert from "node:assert/strict";
import { test } from "node:test";

import { checkCode } from "../agent/apply.ts";
import { FRAME_BUDGET, framesOf, overBudget, ROOT_FRAME } from "./frames.ts";
import { parseDsl } from "./parser.ts";
import { hasUnappliedEdit } from "./index.ts";

const frames = (source: string) => {
  const r = parseDsl(source);
  assert.deepEqual(r.errors, []);
  return framesOf(r.diagram);
};

test("o orçamento é de 9 nós e 12 ligações por quadro", () => {
  assert.deepEqual(FRAME_BUDGET, { nodes: 9, edges: 12 });
});

test("quadro é o grupo do nível de cima, com o que há dentro dos grupos aninhados", () => {
  const f = frames(`
grupo "Host" {
  a "A"
  grupo "LXC" {
    b "B"
    c "C"
  }
  a > b
  b > c
}
grupo "Outro" {
  d "D"
}
`);
  assert.deepEqual(f, [
    { name: "Host", nodes: 3, edges: 2 },
    { name: "Outro", nodes: 1, edges: 0 },
  ]);
});

test("nós fora de grupo formam um quadro, e a ligação entre quadros conta nos dois", () => {
  const f = frames(`
grupo "G" {
  a "A"
}
x "X"
x > a
`);
  assert.deepEqual(f, [
    { name: "G", nodes: 1, edges: 1 },
    { name: ROOT_FRAME, nodes: 1, edges: 1 },
  ]);
});

test("passar de 9 nós ou de 12 ligações aponta o quadro, em português", () => {
  const nodes = Array.from({ length: 10 }, (_, i) => `n${i} "N${i}"`).join("\n");
  const edges = Array.from({ length: 13 }, (_, i) => `n${i % 9} > n${(i + 1) % 9 === i % 9 ? 9 : (i + 1) % 9}`).join("\n");
  const over = overBudget(frames(`grupo "Tudo" {\n${nodes}\n}\n${edges}`));
  assert.deepEqual(over, [`O quadro "Tudo" tem 10 nós (máximo 9) e 13 ligações (máximo 12).`]);
  assert.deepEqual(overBudget(frames(`a "A"\nb "B"\na > b`)), []);
});

test("checkCode: erro com linha e coluna, ou os quadros, sem desenhar", () => {
  const bad = checkCode(`a "A"\na > b`);
  assert.equal(bad.ok, false);
  assert.ok(!bad.ok && bad.errors[0].line === 2);
  const good = checkCode(`// tipo: fluxo\na "A"\nb "B"\na > b`);
  assert.deepEqual(good, { ok: true, frames: [{ name: ROOT_FRAME, nodes: 2, edges: 1 }], overBudget: [] });
});

test("edição não aplicada no painel: só ela conta para a IA pedir confirmação", () => {
  const scene = `a "A"`;
  assert.equal(hasUnappliedEdit(scene, undefined), false);
  assert.equal(hasUnappliedEdit(scene, { base: scene, text: scene, behind: false }), false);
  assert.equal(hasUnappliedEdit(scene, { base: scene, text: `a "A"\nb "B"`, behind: false }), true);
  // O desenho mudou para o que estava escrito: não há mais o que perder.
  assert.equal(hasUnappliedEdit(`a "A"\nb "B"`, { base: scene, text: `a "A"\nb "B"`, behind: false }), false);
  // O desenho mudou e a edição ficou para trás: ainda é edição.
  assert.equal(hasUnappliedEdit(`c "C"`, { base: scene, text: `a "A"\nb "B"`, behind: false }), true);
});
