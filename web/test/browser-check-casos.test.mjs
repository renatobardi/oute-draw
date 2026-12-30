// #553: modelos-estilo.mjs não roda no CI, e os modelos mudam (PR #590). Duas auditorias do PR #635 acharam nele
// código que nenhum caso acionava. O CI roda aqui os casos das partes 4 e 8 nos desenhos que o app faz dos modelos:
// todo texto é achado, e o módulo dos casos não tem função, ramo, campo nem coluna que nenhum caso use.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Session } from "node:inspector/promises";
import { before, test } from "node:test";

import { applyCode } from "../src/agent/apply.ts";
import { loadBrands, loadClouds } from "../src/dsl/packs.ts";
import { MODELS } from "../src/models/index.ts";

const url = new URL("../../scripts/browser-check/modelos-estilo-casos.mjs", import.meta.url);

/** Os campos que as funções leram de algum elemento, e se algum deles tinha valor. */
const lidos = new Map();
const espia = (el) =>
  new Proxy(el, {
    get(alvo, campo) {
      const valor = alvo[campo];
      if (typeof campo === "string") lidos.set(campo, lidos.get(campo) === true || (valor !== null && valor !== undefined));
      return valor;
    },
  });

const rodadas = [];
let tabelas;
/** Os trechos do módulo que nenhum caso rodou. */
let parados;

before(async () => {
  await loadBrands();
  await loadClouds().catch(() => undefined);
  // A cobertura do V8 tem de começar antes de o módulo ser lido.
  const v8 = new Session();
  v8.connect();
  await v8.post("Profiler.enable");
  await v8.post("Profiler.startPreciseCoverage", { callCount: true, detailed: true });
  const casos = await import(url.href);
  tabelas = Object.entries(casos).filter(([, v]) => Array.isArray(v));
  for (const caso of tabelas.flatMap(([, linhas]) => linhas)) {
    const { elements } = await applyCode(MODELS.find((m) => m.name === caso.nome).code, []);
    const els = elements.map(espia);
    const caixa = casos.caixaDe(els, caso.texto);
    const irmaos = casos.irmaosDe(els, caixa);
    // Todo elemento do desenho como "o que se moveu": é o máximo que um arrasto pode levar.
    const presos = casos.presosDe(els, els);
    rodadas.push({ caso, elements, caixa: caixa.id, irmaos: irmaos.map((e) => e.id), presos: presos.length });
  }
  const { result } = await v8.post("Profiler.takePreciseCoverage");
  v8.disconnect();
  const fonte = readFileSync(url, "utf8");
  parados = result.find((s) => s.url === url.href).functions.flatMap((f) => f.ranges.filter((r) => r.count === 0).map((r) => fonte.slice(r.startOffset, r.endOffset)));
});

test("cada caso acha no desenho do modelo a caixa do texto, e o nome anda junto com ela", () => {
  assert.ok(rodadas.length >= 10);
  for (const { caso, elements, caixa, irmaos } of rodadas) {
    const t = elements.find((e) => e.type === "text" && e.text === caso.texto);
    assert.ok(irmaos.includes(caixa) && irmaos.includes(t.id), `${caso.nome}, ${caso.texto}`);
  }
});

test("a conferência do texto preso tem o que conferir em algum caso", () => {
  assert.ok(rodadas.some((r) => r.presos > 0));
});

test("nenhum trecho do módulo dos casos fica sem rodar", () => {
  assert.deepEqual(parados, []);
});

test("todo campo que o módulo lê do desenho tem valor em algum caso", () => {
  assert.deepEqual([...lidos].filter(([, teve]) => !teve).map(([campo]) => campo), []);
});

test("toda coluna das tabelas de casos varia", () => {
  for (const [tabela, linhas] of tabelas) {
    for (const coluna of Object.keys(linhas[0])) assert.ok(new Set(linhas.map((l) => l[coluna])).size > 1, `${tabela}.${coluna}`);
  }
});
