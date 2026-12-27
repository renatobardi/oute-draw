import assert from "node:assert/strict";
import { test } from "node:test";
import { editCode } from "./apply.ts";

// O orçamento de um quadro (9 nós, 12 conexões) é regra da IA do app; o agente externo (budget = false)
// vale pelos tetos da linguagem (#381).
const nodes = (n: number) => Array.from({ length: n }, (_, i) => `n${i} "N"\n`).join("");
const add = (id: string) => JSON.stringify({ ops: [{ op: "add_node", id }] });

test("a edição da IA recusa quadro que passou de 9 nós; a do agente externo aceita", () => {
  const code = nodes(9);
  const ai = editCode(code, add("extra"));
  assert.equal(ai.ok, false);
  const free = editCode(code, add("extra"), false);
  assert.equal(free.ok, true);
  if (free.ok) assert.equal(free.preview.added.length, 1);
});

test("sem orçamento, o teto da linguagem continua valendo: 300 nós", () => {
  assert.equal(editCode(nodes(299), add("ultimo"), false).ok, true);
  const over = editCode(nodes(300), add("a301"), false);
  assert.equal(over.ok, false);
  if (!over.ok) assert.match(over.errors.join("\n"), /300/);
});

test("sem orçamento, as outras recusas seguem: id que não existe e mais de 50 operações", () => {
  const unknown = editCode(nodes(2), JSON.stringify({ ops: [{ op: "remove_node", id: "nada" }] }), false);
  assert.equal(unknown.ok, false);
  const fifty1 = JSON.stringify({ ops: Array.from({ length: 51 }, (_, i) => ({ op: "add_node", id: `x${i}` })) });
  assert.equal(editCode(nodes(2), fifty1, false).ok, false);
});
