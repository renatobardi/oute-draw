// #553: nada nas partes 4 e 8 de modelos-estilo.mjs pode sobrar sem um caso que o acione (três auditorias do PR #635).
// O roteiro não roda no CI: o que ele escolhe no desenho fica num módulo puro, que o CI roda nos desenhos que o app faz
// dos modelos. A regra é testada por corte: tirar qualquer pedaço da escolha tem de mudar o resultado de algum caso.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { before, test } from "node:test";
import { parseAst } from "rolldown/parseAst";

import { applyCode } from "../src/agent/apply.ts";
import { loadBrands, loadClouds } from "../src/dsl/packs.ts";
import { MODELS } from "../src/models/index.ts";

const ler = (nome) => readFileSync(new URL(`../../scripts/browser-check/${nome}`, import.meta.url), "utf8");
const fonte = ler("modelos-estilo-casos.mjs");
const roteiro = ler("modelos-estilo.mjs");
const trecho = (texto, no) => texto.slice(no.start, no.end);
/** O nó da árvore e todos os que estão dentro dele. */
const nos = (no) => [no, ...Object.values(no).flat().filter((v) => v?.type).flatMap(nos)];
const importar = (codigo) => import(`data:text/javascript,${encodeURIComponent(codigo)}`);

/** O módulo com um pedaço a menos: cada conta vira um dos seus lados, e cada `?.` vira `.`. */
const cortes = () =>
  nos(parseAst(fonte)).flatMap((no) => {
    const novos = [
      ...(/^(Binary|Logical)Expression$/.test(no.type) ? [no.left, no.right].map((lado) => `(${trecho(fonte, lado)})`) : []),
      ...(no.type === "MemberExpression" && no.optional ? [trecho(fonte, no).replace("?.", ".")] : []),
    ];
    return novos.map((novo) => ({ corte: `${trecho(fonte, no)} → ${novo}`, codigo: fonte.slice(0, no.start) + novo + fonte.slice(no.end) }));
  });

let modulo;
let casos;
before(async () => {
  await loadBrands();
  await loadClouds().catch(() => undefined);
  modulo = await importar(fonte);
  casos = await Promise.all(
    [...modulo.MOVER, ...modulo.REDIMENSIONAR].map(async (caso) => ({ caso, els: (await applyCode(MODELS.find((m) => m.name === caso.nome).code, [])).elements })),
  );
});

/** O que o módulo escolhe em cada caso, só com os ids. */
const escolhas = (m) =>
  casos.map(({ caso, els }) => {
    try {
      return JSON.stringify(m.noDe(els, caso.no), (_, v) => v?.id ?? v);
    } catch {
      return "erro";
    }
  });

test("tirar qualquer pedaço da escolha muda o resultado de algum caso", async () => {
  const certo = escolhas(modulo).join();
  const sobram = [];
  for (const { corte, codigo } of cortes()) if (escolhas(await importar(codigo)).join() === certo) sobram.push(corte);
  assert.deepEqual(sobram, []);
});

test("nas partes 4 e 8 o roteiro não escolhe no desenho por conta própria", () => {
  const partes = nos(parseAst(roteiro)).filter((no) => no.id?.name === "arrasta" || (no.type === "IfStatement" && trecho(roteiro, no.test).includes('"8"')));
  assert.equal(partes.length, 2);
  const proprias = partes.flatMap(nos).filter((no) => no.type === "CallExpression" && /^(antes|depois)\.(filter|find|some)$/.test(trecho(roteiro, no.callee)));
  assert.deepEqual(proprias.map((no) => trecho(roteiro, no)), []);
});

test("cada caso acha no desenho a caixa e o nome do nó, e o roteiro usa tudo o que o módulo devolve", () => {
  assert.deepEqual(Object.keys(modulo), ["MOVER", "REDIMENSIONAR", "noDe"]);
  for (const { caso, els } of casos) {
    const no = modulo.noDe(els, caso.no);
    assert.ok(no.pecas.includes(no.caixa) && no.pecas.includes(no.titulo), `${caso.nome}, ${caso.no}`);
    assert.ok(no.presas.every((seta) => seta.startBinding && seta.endBinding), `${caso.nome}, ${caso.no}: seta presa só de um lado`);
    for (const campo of Object.keys(no)) assert.match(roteiro, new RegExp(`\\b${campo}\\b`));
  }
});

test("toda coluna das tabelas de casos varia", () => {
  for (const linhas of [modulo.MOVER, modulo.REDIMENSIONAR]) {
    for (const coluna of Object.keys(linhas[0])) assert.ok(new Set(linhas.map((l) => l[coluna])).size > 1, coluna);
  }
});
