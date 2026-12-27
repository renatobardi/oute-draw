// Catálogo de modelos (#414): todo modelo é válido e o que tem código é lido pelo mesmo `parseCode` do código colado.
import assert from "node:assert/strict";
import { test } from "node:test";

import { budgetOf, framesOf, overBudget } from "../dsl/frames.ts";
import { parseCode } from "../dsl/index.ts";
import { MODELS, STAGES, type Model } from "./index.ts";

const HEX = /#[0-9a-f]{3,8}\b/i;

/** O que está errado no modelo, uma frase por problema. Vazio: serve. */
export const problems = (m: Model): string[] => {
  const out: string[] = [];
  if (!m.id.trim()) out.push("sem id");
  if (!m.name.trim()) out.push("sem nome");
  if (!m.hint.trim()) out.push("sem frase curta");
  if (!STAGES.some((s) => s.id === m.stage)) out.push(`etapa desconhecida: ${String(m.stage)}`);
  if (m.keywords.length === 0) out.push("sem palavras de busca");
  if ((m.code === undefined) === (m.elements === undefined)) out.push("precisa de código ou de elementos, só um dos dois");
  if (m.code !== undefined) {
    const r = parseCode(m.code);
    for (const e of r.errors) out.push(`código, linha ${e.line}: ${e.message}`);
    if (HEX.test(m.code)) out.push("cor escrita no código");
    if (r.diagram.style?.color !== undefined) out.push("cor escrita no código (cor do estilo)");
    for (const line of overBudget(framesOf(r.diagram), budgetOf(r.diagram))) out.push(line);
  }
  return out;
};

test("todo modelo tem etapa, nome e frase, e o id é único", () => {
  assert.ok(MODELS.length >= 6);
  assert.equal(new Set(MODELS.map((m) => m.id)).size, MODELS.length, "id repetido");
  for (const m of MODELS) assert.deepEqual(problems(m), [], m.id);
});

test("o modelo feito por código tem miniatura em \"Novo desenho\" e é a Sequência, lida pelo modo de sequência", () => {
  const withCode = MODELS.filter((m) => m.code !== undefined);
  assert.deepEqual(withCode.map((m) => m.id), ["sequence"]);
  for (const m of withCode) {
    // A miniatura mede texto no navegador (`build.ts`): aqui só se confere que existe.
    assert.equal(typeof m.preview, "function", `${m.id}: a miniatura ficaria vazia`);
    assert.equal(parseCode(m.code!).diagram.kind, "sequence");
  }
});

test("as dez etapas existem, em ordem, com id único", () => {
  assert.deepEqual(
    STAGES.map((s) => s.name),
    ["Descobrir", "Requisitos", "Planejar", "Desenhar", "Decidir e proteger", "Construir", "Testar", "Entregar", "Operar e encerrar", "IA e dados"],
  );
  assert.equal(new Set(STAGES.map((s) => s.id)).size, STAGES.length);
});

test("os seis modelos de antes seguem no catálogo, com o mesmo nome e a mesma frase", () => {
  assert.deepEqual(
    MODELS.slice(0, 6).map((m) => [m.id, m.name, m.hint]),
    [
      ["architecture", "Arquitetura", "Serviços, grupos e dados"],
      ["flow", "Fluxo", "Etapas e decisões"],
      ["sequence", "Sequência", "Chamadas entre participantes"],
      ["data-model", "Modelo de dados", "Entidades e relações"],
      ["roadmap", "Roadmap", "Fases, marcos e gates"],
      ["retro", "Retro", "Bom, a melhorar, ações"],
    ],
  );
});

const base = { id: "x", name: "X", hint: "x", stage: "desenhar", keywords: ["x"] } as const;

test("a verificação pega o modelo ruim: sem nome, etapa errada, código inválido, cor escrita e quadro grande", () => {
  assert.ok(problems({ ...base, name: "", elements: () => [] }).includes("sem nome"));
  assert.ok(problems({ ...base, stage: "nada" as never, elements: () => [] }).some((p) => p.startsWith("etapa desconhecida")));
  assert.ok(problems({ ...base, code: "isto não é código ))((" }).some((p) => p.startsWith("código")));
  assert.ok(problems({ ...base, code: 'a "A" cor #ff0000' }).some((p) => p.includes("cor escrita")));
  assert.ok(problems({ ...base, code: 'a "A"\nb "B"', elements: () => [] }).some((p) => p.includes("só um dos dois")));
  const nodes = Array.from({ length: 10 }, (_, i) => `n${i} "N${i}"`).join("\n");
  assert.ok(problems({ ...base, code: nodes }).some((p) => p.includes("10 nós (máximo 9)")));
  const edges = Array.from({ length: 13 }, () => "a > b").join("\n");
  assert.ok(problems({ ...base, code: `a "A"\nb "B"\n${edges}` }).some((p) => p.includes("13 ligações (máximo 12)")));
  assert.deepEqual(problems({ ...base, code: 'a "A"\nb "B"\na > b' }), []);
});
