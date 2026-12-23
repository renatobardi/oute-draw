// A triagem do npm audit (scripts/npm-audit.mjs): o que derruba o CI e o que passa.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { avaliar, avisos } from "../../scripts/npm-audit.mjs";

const via = (source, severity, ghsa, title = "t") => ({ source, severity, title, url: `https://github.com/advisories/${ghsa}`, range: "*" });
const relatorio = (vulnerabilities) => ({ auditReportVersion: 2, vulnerabilities });
const ALTO = "GHSA-aaaa-bbbb-cccc";
const BAIXO = "GHSA-dddd-eeee-ffff";
const motivo = "sem correção publicada e sem caminho de exploração neste app";
const comAlto = relatorio({
  ruim: { name: "ruim", severity: "high", via: [via(1, "high", ALTO)] },
  // Efeito em cadeia: só cita o pacote de origem, não é um aviso a mais.
  pai: { name: "pai", severity: "high", via: ["ruim"] },
});

test("aviso alto fora da triagem falha, e o efeito em cadeia não conta duas vezes", () => {
  const { erros } = avaliar(comAlto, { nivel: "high", excecoes: [] });
  assert.equal(erros.length, 1);
  assert.match(erros[0], /high: ruim GHSA-aaaa-bbbb-cccc .*fora da triagem/);
});

test("crítico falha com nível high; baixo e moderado passam e são listados", () => {
  const r = relatorio({
    a: { via: [via(1, "critical", ALTO)] },
    b: { via: [via(2, "low", BAIXO), via(3, "moderate", "GHSA-1111-2222-3333")] },
  });
  const { erros, abaixo } = avaliar(r, { nivel: "high", excecoes: [] });
  assert.equal(erros.length, 1);
  assert.match(erros[0], /^critical: a /);
  assert.deepEqual(abaixo.map((x) => x.aviso).sort(), ["GHSA-1111-2222-3333", BAIXO]);
});

test("exceção com motivo aceita o aviso; a mesma exceção em outro pacote não vale", () => {
  const triagem = { nivel: "high", excecoes: [{ pacote: "ruim", aviso: ALTO, motivo }] };
  assert.deepEqual(avaliar(comAlto, triagem).erros, []);
  const outro = relatorio({ outro: { via: [via(1, "high", ALTO)] } });
  const { erros } = avaliar(outro, triagem);
  assert.equal(erros.length, 2); // o aviso em `outro` e a exceção de `ruim`, que ficou velha
});

test("exceção velha falha, mesmo sem nenhum aviso", () => {
  const { erros } = avaliar(relatorio({}), { nivel: "high", excecoes: [{ pacote: "ruim", aviso: ALTO, motivo }] });
  assert.equal(erros.length, 1);
  assert.match(erros[0], /não casa com nenhum aviso/);
});

test("exceção sem motivo, repetida ou sem pacote falha", () => {
  const sem = avaliar(comAlto, { nivel: "high", excecoes: [{ pacote: "ruim", aviso: ALTO, motivo: " " }] });
  assert.match(sem.erros.join("\n"), /sem "motivo"/);
  const dupla = avaliar(comAlto, { nivel: "high", excecoes: [{ pacote: "ruim", aviso: ALTO, motivo }, { pacote: "ruim", aviso: ALTO, motivo }] });
  assert.match(dupla.erros.join("\n"), /repetida/);
  const vazia = avaliar(comAlto, { nivel: "high", excecoes: [{ aviso: ALTO, motivo }] });
  assert.match(vazia.erros.join("\n"), /sem "pacote" ou "aviso"/);
});

test("relatório de erro do npm, triagem malformada e severidade desconhecida falham", () => {
  assert.equal(avaliar({ error: { code: "ENOLOCK" } }, { nivel: "high", excecoes: [] }).erros.length, 1);
  assert.equal(avaliar(null, { nivel: "high", excecoes: [] }).erros.length, 1);
  assert.equal(avaliar(comAlto, { nivel: "alto", excecoes: [] }).erros.length, 1);
  assert.equal(avaliar(comAlto, { nivel: "high" }).erros.length, 1);
  const estranha = relatorio({ x: { via: [via(1, "catastrophic", ALTO)] } });
  assert.equal(avaliar(estranha, { nivel: "high", excecoes: [] }).erros.length, 1);
});

test("o mesmo GHSA em duas faixas de versão é um aviso só, com a severidade mais alta", () => {
  const r = relatorio({ p: { via: [via(1, "moderate", ALTO), via(2, "high", ALTO)] } });
  assert.deepEqual(avisos(r).map((a) => [a.pacote, a.aviso, a.severidade]), [["p", ALTO, "high"]]);
});

test("a triagem versionada é válida: toda exceção tem pacote, aviso e motivo", async () => {
  const triagem = JSON.parse(await readFile(new URL("../audit-excecoes.json", import.meta.url), "utf8"));
  // Um relatório com exatamente os avisos da lista: nada falta e nada sobra.
  const r = relatorio(Object.fromEntries(triagem.excecoes.map((e, i) => [e.pacote, { via: [via(i, e.severidade ?? "high", e.aviso)] }])));
  assert.deepEqual(avaliar(r, triagem).erros, []);
});
