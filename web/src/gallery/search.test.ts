// Busca da galeria de modelos (#418).
import assert from "node:assert/strict";
import { test } from "node:test";

import { MODELS } from "../models/index.ts";
import { filterModels, fold, stageCounts } from "./search.ts";
import type { Model } from "../models/types.ts";

const m = (id: string, name: string, stage: Model["stage"], keywords: string[], hint = "frase"): Model => ({ id, name, hint, stage, keywords, code: "a > b" });
const sample = [
  m("sequence", "Sequência", "desenhar", ["mensagens", "chamadas"], "Quem fala com quem, em ordem"),
  m("retro", "Retro", "operar-encerrar", ["retrospectiva", "lições"]),
  m("flow", "Fluxo", "planejar", ["decisão", "processo"]),
];

test("fold tira acento e caixa", () => {
  assert.equal(fold("SEQUÊNCIA Decisão ÇÃO"), "sequencia decisao cao");
});

test("a busca ignora acento e caixa, nos dois lados", () => {
  assert.deepEqual(filterModels(sample, "sequencia").map((x) => x.id), ["sequence"]);
  assert.deepEqual(filterModels(sample, "SEQUÊNCIA").map((x) => x.id), ["sequence"]);
  assert.deepEqual(filterModels(sample, "decisao").map((x) => x.id), ["flow"]);
  assert.deepEqual(filterModels(sample, "LIÇÕES").map((x) => x.id), ["retro"]);
  assert.deepEqual(filterModels(sample, "licoes").map((x) => x.id), ["retro"]);
});

test("a busca olha nome, frase, etapa e palavras; todas as palavras digitadas precisam casar", () => {
  assert.deepEqual(filterModels(sample, "quem fala").map((x) => x.id), ["sequence"]);
  assert.deepEqual(filterModels(sample, "operar").map((x) => x.id), ["retro"]);
  assert.deepEqual(filterModels(sample, "mensagens ordem").map((x) => x.id), ["sequence"]);
  assert.deepEqual(filterModels(sample, "mensagens lições"), []);
});

test("sem texto volta tudo; a etapa filtra; texto só de espaços não filtra", () => {
  assert.equal(filterModels(sample, "").length, 3);
  assert.equal(filterModels(sample, "   ").length, 3);
  assert.deepEqual(filterModels(sample, "", "planejar").map((x) => x.id), ["flow"]);
  assert.deepEqual(filterModels(sample, "sequencia", "planejar"), []);
});

test("a contagem por etapa acompanha a busca", () => {
  assert.equal(stageCounts(sample, "").get("desenhar"), 1);
  assert.equal(stageCounts(sample, "retro").get("desenhar"), undefined);
});

test("no catálogo real, 'sequencia' acha o modelo de sequência com ou sem acento", () => {
  const a = filterModels(MODELS, "sequencia").map((x) => x.id);
  assert.ok(a.includes("sequence"));
  assert.deepEqual(filterModels(MODELS, "SEQUÊNCIA").map((x) => x.id), a);
});
