// #553: nada nas partes 4 e 8 de modelos-estilo.mjs pode sobrar sem um caso que o acione (três auditorias do PR #635).
// O roteiro não roda no CI, então ele não escolhe nada no desenho: cada caso é uma linha de ids, num módulo que é só
// dado, e é aqui que cada linha é conferida com o desenho que o app faz do modelo.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { isDeepStrictEqual } from "node:util";
import { parseAst } from "rolldown/parseAst";

import { applyCode } from "../src/agent/apply.ts";
import { MODELS } from "../src/models/index.ts";
import * as casos from "../../scripts/browser-check/modelos-estilo-casos.mjs";

const ler = (nome) => readFileSync(new URL(`../../scripts/browser-check/${nome}`, import.meta.url), "utf8");
const trecho = (texto, no) => texto.slice(no.start, no.end);
/** O nó da árvore e todos os que estão dentro dele. */
const filhos = (no) => Object.values(no).flat().filter((v) => v?.type);
const nos = (no) => [no, ...filhos(no).flatMap(nos)];
/** Os primeiros nós, de cima para baixo, que não são dado. */
const codigo = (no) => (DADO.includes(no.type) ? filhos(no).flatMap(codigo) : [no]);

/** O que um módulo só de dado pode ter. O resto (função, conta, condição, chamada, `?.`) é recusado. */
const DADO = ["Program", "ExportNamedDeclaration", "VariableDeclaration", "VariableDeclarator", "Identifier", "ArrayExpression", "ObjectExpression", "Property", "Literal"];
/** O que escolhe elementos num desenho, ou dá um segundo caminho a um valor. */
const escolhe = (no) =>
  (no.type === "CallExpression" && ["filter", "find", "findIndex", "some", "includes"].includes(no.callee.property?.name)) ||
  (no.type === "LogicalExpression" && no.operator !== "&&") ||
  no.optional === true;

/** O que o desenho diz sobre o nó da caixa: o oráculo de cada coluna que fala de elementos. */
const doDesenho = (els, caixa) => {
  const no = caixa.replace(/^dsl-n-/, "");
  const ids = (quais) => quais.map((e) => e.id);
  return {
    grupo: ids(els.filter((e) => e.groupIds.includes(`dsl-ng-${no}`))),
    titulo: ids(els.filter((e) => e.type === "text" && e.id === `${caixa}-label`))[0],
    setas: ids(els.filter((e) => e.type === "arrow" && [e.startBinding?.elementId, e.endBinding?.elementId].includes(caixa))),
    linhaDeVida: els.some((e) => e.id === `dsl-l-${no}`) || undefined,
  };
};
/** As colunas de cada tabela que o desenho confere. */
const TABELAS = { MOVER: ["grupo", "setas", "linhaDeVida"], REDIMENSIONAR: ["titulo", "setas"] };

test("nas partes 4 e 8 nada sobra: o módulo é só dado, o roteiro não escolhe, e cada linha bate com o desenho", async () => {
  const sobram = [];
  const fonte = ler("modelos-estilo-casos.mjs");
  const roteiro = ler("modelos-estilo.mjs");
  const arvore = nos(parseAst(roteiro));

  for (const no of codigo(parseAst(fonte))) sobram.push(`o módulo tem código: ${no.type}: ${trecho(fonte, no).slice(0, 60)}`);
  for (const nome of Object.keys(casos)) if (!(nome in TABELAS)) sobram.push(`o módulo exporta o que não é tabela de casos: ${nome}`);

  // As partes do roteiro que rodam as tabelas, e onde cada uma abre a linha do caso.
  const arrasta = arvore.find((no) => no.id?.name === "arrasta")?.init;
  const parte8 = arvore.find((no) => no.type === "IfStatement" && trecho(roteiro, no.test).includes('"8"'));
  const borda = arvore.find((no) => no.id?.name === "naBorda")?.init;
  const laco8 = nos(parte8).find((no) => no.type === "ForOfStatement" && trecho(roteiro, no.right) === "REDIMENSIONAR");
  for (const no of [arrasta, parte8?.consequent, borda].filter(Boolean).flatMap(nos).filter(escolhe)) sobram.push(`o roteiro escolhe: ${trecho(roteiro, no).slice(0, 80)}`);

  // Desvio novo só entra aqui, junto com o caso que aciona os dois lados. O da forma e o da linha de vida são conferidos
  // abaixo; o das alças é a nova tentativa, que só o navegador decide.
  const desvios = [arrasta, borda, laco8].filter(Boolean).flatMap(nos).filter((no) => ["IfStatement", "ConditionalExpression", "SwitchStatement"].includes(no.type));
  const achados = desvios.map((no) => trecho(roteiro, no.test ?? no.discriminant));
  const permitidos = ['alvo.type === "rectangle"', "porId(depois).get(caixa).width > alvo.width + 20", "linhaDeVida"];
  for (const d of achados) if (!permitidos.includes(d)) sobram.push(`o roteiro tem um desvio que nenhum caso está conferido para acionar: ${d}`);
  for (const d of permitidos) if (!achados.includes(d)) sobram.push(`o desvio permitido já não existe: ${d}`);

  // Nenhum nome declarado nessas partes (coluna lida, parâmetro, constante) fica sem uso.
  for (const parte of [arrasta, borda, laco8].filter(Boolean)) {
    const dentro = nos(parte);
    const declarados = dentro.flatMap((no) => [
      ...(no.type === "VariableDeclarator" ? [no.id] : []),
      ...(no.type === "ArrowFunctionExpression" ? no.params : []),
    ]);
    const nomes = declarados.flatMap(nos).filter((no) => no.type === "Identifier");
    // Num padrão `{ a }`, o mesmo nome aparece como chave e como valor, no mesmo lugar: conta o lugar.
    const lugares = (nome) => new Set(dentro.filter((no) => no.type === "Identifier" && no.name === nome).map((no) => no.start));
    for (const nome of new Set(nomes.map((no) => no.name))) if (lugares(nome).size < 2) sobram.push(`o roteiro declara e não usa: ${nome}`);
  }

  const abre = { MOVER: arrasta?.params[0], REDIMENSIONAR: laco8?.left.declarations[0].id };
  for (const [tabela, doDes] of Object.entries(TABELAS)) {
    const linhas = casos[tabela];
    const colunas = [...new Set(linhas.flatMap(Object.keys))].sort();
    const lidas = (abre[tabela]?.properties ?? []).map((p) => p.key.name).sort();
    if (!isDeepStrictEqual(lidas, colunas)) sobram.push(`${tabela}: o roteiro lê [${lidas}] e a tabela tem [${colunas}]`);
    for (const coluna of colunas) {
      if (new Set(linhas.map((l) => JSON.stringify(l[coluna]))).size < 2) sobram.push(`${tabela}: a coluna ${coluna} não varia`);
    }
    for (const linha of linhas) {
      const modelo = MODELS.find((m) => m.name === linha.nome);
      const els = (await applyCode(modelo.code, [])).elements;
      const caixa = els.find((e) => e.id === linha.caixa);
      if (!caixa) {
        sobram.push(`${tabela}, ${linha.nome}, ${linha.slug}: a caixa ${linha.caixa} não está no desenho`);
        continue;
      }
      const certo = doDesenho(els, linha.caixa);
      for (const coluna of doDes) {
        if (!isDeepStrictEqual(linha[coluna], certo[coluna])) sobram.push(`${tabela}, ${linha.slug}: ${coluna} é ${JSON.stringify(linha[coluna])}, o desenho diz ${JSON.stringify(certo[coluna])}`);
      }
      // Cada seta listada tem as duas pontas presas: o roteiro mede as duas sem perguntar.
      for (const id of linha.setas) {
        const seta = els.find((e) => e.id === id);
        if (!(seta?.startBinding && seta.endBinding)) sobram.push(`${tabela}, ${linha.slug}: a seta ${id} não está presa nas duas pontas`);
      }
    }
  }
  // O único desvio por forma no arrasto (onde segurar a caixa) tem caso dos dois lados.
  const formas = new Set();
  for (const linha of casos.MOVER) {
    const els = (await applyCode(MODELS.find((m) => m.name === linha.nome).code, [])).elements;
    formas.add(els.find((e) => e.id === linha.caixa)?.type === "rectangle");
  }
  if (formas.size < 2) sobram.push("MOVER: nenhuma caixa de outra forma que não retângulo, ou nenhum retângulo");

  assert.deepEqual(sobram, []);
});
