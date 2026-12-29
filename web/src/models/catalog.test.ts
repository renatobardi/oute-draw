// Catálogo de modelos (#414): todo modelo é válido e o que tem código é lido pelo mesmo `parseCode` do código colado.
import assert from "node:assert/strict";
import { before, test } from "node:test";

import { readdirSync } from "node:fs";

import { effectiveRole } from "../dsl/compile.ts";
import { budgetOf, framesOf, overBudget } from "../dsl/frames.ts";
import { parseCode } from "../dsl/index.ts";
import { groupPill, layoutDiagram } from "../dsl/layout.ts";
import { loadBrands, loadClouds } from "../dsl/packs.ts";
import { crosses, segments } from "../dsl/route.ts";
import { MODELS, STAGES, type Model } from "./index.ts";
import { previewFromCode, previewOf } from "./preview.ts";

// Sem os pacotes de marca, `parseCode` responde "Ícone desconhecido" para `react`, `go`, `postgresql`, `docker`…
// que os modelos por código usam. O de nuvem é baixado no build: sem ele (sem rede), só os modelos que o usam falhariam.
before(async () => {
  await loadBrands();
  await loadClouds().catch(() => undefined);
});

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

test("todo arquivo da pasta é um modelo do catálogo, e o id é o nome do arquivo", () => {
  const files = readdirSync(new URL(".", import.meta.url))
    .filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts") && !f.endsWith(".gen.ts") && !["index.ts", "types.ts", "build.ts", "preview.ts"].includes(f))
    .map((f) => f.slice(0, -3))
    .sort();
  assert.deepEqual(MODELS.map((m) => m.id).sort(), files);
});

test("o modelo por código é lido pelo modo do próprio código e tem miniatura gerada", async () => {
  const withCode = MODELS.filter((m) => m.code !== undefined);
  assert.ok(withCode.length >= 1);
  for (const m of withCode) {
    const shapes = (await previewFromCode(m.code!)) as { x: number; y: number; width: number; height: number }[];
    assert.ok(shapes.length >= 2, `${m.id}: a miniatura ficaria vazia`);
    for (const s of shapes) assert.ok(s.x >= -1 && s.y >= -21 && s.x + s.width <= 661 && s.y + s.height <= 321, `${m.id}: a miniatura sai do quadro`);
  }
  assert.equal(parseCode(MODELS.find((m) => m.id === "sequence")!.code!).diagram.kind, "sequence");
});

test("miniatura gerada do código, sem miniatura desenhada à mão: caixas com a cor do papel e ligações", async () => {
  const shapes = (await previewFromCode('a "A" [papel: servico]\nb "B" [papel: dados]\na > b')) as { type: string; strokeColor: string; backgroundColor?: string; points?: number[][] }[];
  assert.equal(shapes.filter((s) => s.type === "rectangle").length, 2);
  assert.ok(shapes.some((s) => s.points));
  for (const s of shapes.filter((x) => x.type === "rectangle")) assert.match(s.backgroundColor!, /^#/);
  assert.deepEqual(await previewFromCode("isto não é código ))(("), []);
});

test("a miniatura desenhada à mão, quando existe, vale mais que a gerada", async () => {
  const hand = [{ type: "rectangle" }];
  assert.deepEqual(await previewOf({ ...base, code: 'a "A"\nb "B"\na > b', preview: () => hand }), hand);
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

test("modelo novo com código, com ícone de marca e sem miniatura à mão, passa pela regra geral", () => {
  const code = 'grupo "Serviço" papel: servico {\n  app "App" [icone: react]\n  api "API" [icone: go]\n}\ndb "Banco" [icone: postgresql, papel: dados]\napp > api : chama\napi > db : grava';
  assert.deepEqual(problems({ ...base, code }), []);
  assert.ok(problems({ ...base, code: 'a "A" [icone: marca-que-nao-existe-xyz]' }).some((p) => p.startsWith("código")));
});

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

// Os oito modelos da descoberta ao desenho (#419).
const DISCOVERY: [string, string][] = [
  ["upstream-downstream", "descobrir"],
  ["use-cases", "requisitos"],
  ["screen-flow", "requisitos"],
  ["team-dependencies", "planejar"],
  ["c4-context", "desenhar"],
  ["c4-containers", "desenhar"],
  ["data-flow", "desenhar"],
  ["threat-dfd", "decidir-proteger"],
];

test("os oito modelos da descoberta ao desenho estão na etapa certa, com código", () => {
  for (const [id, stage] of DISCOVERY) {
    const m = MODELS.find((x) => x.id === id);
    assert.ok(m, `${id} não está no catálogo`);
    assert.equal(m.stage, stage, id);
    assert.ok(m.code !== undefined, `${id}: sem código`);
  }
});

/** O quanto a seta anda além do caminho mais curto entre os centros das duas pontas (em px). */
const DETOUR_MAX = 300;

/** O que está errado nas setas do código: sobre um nó, sobre o nome de um grupo ou de outra seta, ou numa volta grande. */
const arrowProblems = async (code: string): Promise<string[]> => {
  const out: string[] = [];
  const d = parseCode(code).diagram;
  const layout = await layoutDiagram(d);
  d.edges.forEach((e, i) => {
    const where = `${e.from} > ${e.to}`;
    const segs = segments(layout.edges[i].points);
    for (const [other, box] of Object.entries(layout.nodes)) {
      if (other !== e.from && other !== e.to && segs.some((s) => crosses(s, box))) out.push(`${where} passa sobre o nó ${other}`);
    }
    for (const g of d.groups) {
      const box = layout.groups[g.key];
      if (box && segs.some((s) => crosses(s, groupPill(box, g.name)))) out.push(`${where} passa sobre o nome do grupo ${g.name}`);
    }
    layout.edges.forEach((o, j) => {
      if (j !== i && o.label && segs.some((s) => crosses(s, o.label!))) out.push(`${where} passa sobre o nome da seta ${d.edges[j].from} > ${d.edges[j].to}`);
    });
    const len = segs.reduce((n, [p, q]) => n + Math.abs(p[0] - q[0]) + Math.abs(p[1] - q[1]), 0);
    const [a, b] = [layout.nodes[e.from], layout.nodes[e.to]];
    const shortest = Math.abs(a.x + a.width / 2 - (b.x + b.width / 2)) + Math.abs(a.y + a.height / 2 - (b.y + b.height / 2));
    if (len - shortest > DETOUR_MAX) out.push(`${where} dá uma volta de ${Math.round(len - shortest)} px`);
  });
  return out;
};

test("nos oito, nenhuma seta passa sobre nó ou nome, nem dá uma volta grande", async () => {
  for (const [id] of DISCOVERY) assert.deepEqual(await arrowProblems(MODELS.find((x) => x.id === id)!.code!), [], id);
});

test("o teste das voltas pega o código da issue: login fora do grupo, atendente antes do estorno e nome de grupo comprido", async () => {
  const screens = `grupo "Compra" papel: servico {
  home "Início"
  prod "Produto"
  carr "Carrinho"
  pag "Pagamento"
  ok "Confirmação"
}
login "Login"
home > prod
prod > carr
carr > pag
carr > login
login > pag
pag > ok
pag --> carr`;
  assert.ok((await arrowProblems(screens)).some((p) => p.startsWith("login > pag dá uma volta")));
  const cases = `cliente "Cliente"
grupo "Loja" {
  c1 "Comprar produto"
  c2 "Acompanhar pedido"
  c3 "Cancelar pedido"
  c4 "Aprovar estorno"
}
atend "Atendente"
cliente > c1
cliente > c2
cliente > c3
c3 --> c4
atend > c4`;
  assert.ok((await arrowProblems(cases)).some((p) => p.startsWith("atend > c4 dá uma volta")));
  // Com o nome comprido, a seta que entra no grupo de cima para baixo passa sobre o nome dele.
  const phases = `estilo direcao: baixo
grupo "Upstream · descoberta" {
  a "Oportunidade"
  b "Spec pronta"
}
c "Compromisso"
grupo "Downstream · entrega" {
  d "Desenho técnico"
  e "Verificação"
}
a > b > c > d > e`;
  assert.ok((await arrowProblems(phases)).some((p) => p.includes("passa sobre o nome do grupo")));
});

test("o fluxo de autenticação é um modelo de sequência da etapa Decidir e proteger, dentro do orçamento (#427)", () => {
  const m = MODELS.find((x) => x.id === "auth-flow");
  assert.ok(m, "auth-flow ausente");
  assert.equal(m.stage, "decidir-proteger");
  const d = parseCode(m.code!).diagram;
  assert.equal(d.kind, "sequence");
  assert.ok(d.nodes.length <= 7 && d.edges.length <= 20, `${d.nodes.length} participantes, ${d.edges.length} mensagens`);
});

test("os modelos de IA marcam com papel pessoa e ia os passos de pessoa e de agente (#428)", () => {
  const papeis = (id: string) => {
    const d = parseCode(MODELS.find((m) => m.id === id)!.code!).diagram;
    return Object.fromEntries(d.nodes.map((n) => [n.id, effectiveRole(d, n.role, n.group)]));
  };
  const de = (id: string, role: string) => Object.entries(papeis(id)).filter(([, r]) => r === role).map(([n]) => n).sort();
  assert.deepEqual([de("ciclo-aidlc", "pessoa"), de("ciclo-aidlc", "ia")], [["elab", "val"], ["code", "design"]]);
  assert.deepEqual([de("spec-codigo", "pessoa"), de("spec-codigo", "ia")], [["int", "rev"], ["cod", "tst"]]);
  assert.deepEqual([de("agente-rag", "pessoa"), de("agente-rag", "ia")], [["user"], ["orq"]]);
});

test("os dois modelos de raia estão na etapa certa, com uma faixa por área e todo passo numa faixa (#442)", () => {
  for (const [id, stage, lanes] of [["processo-entre-areas", "requisitos", 3], ["jornada-service-blueprint", "descobrir", 4]] as const) {
    const m = MODELS.find((x) => x.id === id);
    assert.ok(m, `${id} não está no catálogo`);
    assert.equal(m.stage, stage, id);
    const d = parseCode(m.code!).diagram;
    assert.equal(d.kind, "swimlane", id);
    assert.equal(d.groups.length, lanes, id);
    assert.ok(d.nodes.every((n) => n.group !== null), id);
  }
});

test("os modelos de tabela estão na etapa certa: um de entidades e três tabelas simples (#443)", () => {
  for (const [id, stage, simple] of [["data-model", "desenhar", false], ["raci", "planejar", true], ["matriz-requisito-teste", "testar", true], ["pessoa-agente", "ia-dados", true]] as const) {
    const m = MODELS.find((x) => x.id === id);
    assert.ok(m, `${id} não está no catálogo`);
    assert.equal(m.stage, stage, id);
    const d = parseCode(m.code!).diagram;
    assert.equal(d.kind, "table", id);
    assert.equal(!!d.table, simple, id);
  }
});

// Os doze modelos de grade (#444). Roadmap e Retro deixam de ser desenho fixo.
const GRID_MODELS: [string, string][] = [
  ["story-map", "requisitos"],
  ["event-storming", "descobrir"],
  ["matriz-impacto-esforco", "planejar"],
  ["painel-blocos", "desenhar"],
  ["mapa-riscos", "decidir-proteger"],
  ["cronograma-marcos", "planejar"],
  ["roadmap", "planejar"],
  ["estrategia-testes", "testar"],
  ["go-no-go", "entregar"],
  ["linha-do-tempo-postmortem", "operar-encerrar"],
  ["retro", "operar-encerrar"],
  ["wireframe", "desenhar"],
];

test("os doze modelos de grade estão na etapa certa, com código em modo grade e sem desenho fixo (#444)", () => {
  for (const [id, stage] of GRID_MODELS) {
    const m = MODELS.find((x) => x.id === id);
    assert.ok(m, `${id} não está no catálogo`);
    assert.equal(m.stage, stage, id);
    assert.ok(m.code !== undefined && m.elements === undefined, `${id}: sem código`);
    assert.equal(parseCode(m.code).diagram.kind, "grid", id);
    assert.deepEqual(problems(m), [], id);
  }
});

test("o Retro mantém uma cor por coluna, como o desenho fixo de antes (#444)", () => {
  const d = parseCode(MODELS.find((m) => m.id === "retro")!.code!).diagram;
  for (const [column, role] of ["dados", "mensageria", "destaque"].entries()) {
    const roles = d.nodes.filter((n) => n.cell!.column === column).map((n) => n.role);
    assert.ok(roles.length >= 1, `coluna ${column} sem cartão`);
    assert.deepEqual([...new Set(roles)], [role], `coluna ${column}`);
  }
});
