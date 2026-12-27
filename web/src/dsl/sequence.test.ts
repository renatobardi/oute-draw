// Diagrama de sequência (#382): a linguagem, o layout, a ida e volta desenho ↔ código, o Mermaid e o PlantUML.
import assert from "node:assert/strict";
import { test } from "node:test";

import { unzipSync } from "fflate";

import { toSceneElement } from "../engine/draw.ts";
import { writeDrawio } from "../formats/drawio-write.ts";
import { writeVsdx } from "../formats/vsdx.ts";
import { parseXml } from "../formats/xml.ts";
import { compileDiagram } from "./compile.ts";
import type { SceneElement } from "./decompile.ts";
import { SEQUENCE_BUDGET, budgetOf, framesOf, overBudget } from "./frames.ts";
import { codeFromScene, decompile, parseCode, printDsl, restyleScene } from "./index.ts";
import { layoutDiagram, type Box } from "./layout.ts";
import { applyOps, parseOps } from "./ops.ts";
import { layoutSequence } from "./sequence.ts";

const EXAMPLE = `sequencia
pessoa "Pessoa" [icone: usuario]
api "API" [icone: servidor]
pessoa > api : POST /pedido
api > api : valida
api --> pessoa : 201
`;

const read = (source: string) => {
  const r = parseCode(source);
  assert.deepEqual(r.errors, [], source);
  return r.diagram;
};

/** O que o canvas guardaria depois de "Aplicar". */
const scene = async (source: string) => {
  const d = read(source);
  const { elements } = await compileDiagram(d, source);
  return elements.map(toSceneElement) as unknown as SceneElement[];
};

type El = SceneElement & Record<string, any>;
const kind = (el: SceneElement) => (el.customData?.dsl as { k: string } | undefined)?.k;
const get = (els: SceneElement[], id: string) => els.find((e) => e.id === id) as El;

const overlap = (a: Box, b: Box) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
const boxOf = (el: El): Box => ({ x: el.x, y: el.y, width: el.width, height: el.height });

// ------------------------------------------------------------------ a linguagem

test("o exemplo da issue lê como sequência: participantes, mensagens em ordem, resposta tracejada e autochamada", () => {
  const d = read(EXAMPLE);
  assert.equal(d.kind, "sequence");
  assert.deepEqual(d.nodes.map((n) => [n.id, n.label, n.icon]), [["pessoa", "Pessoa", "user"], ["api", "API", "server"]]);
  assert.deepEqual(d.edges.map((e) => [e.from, e.to, e.async, e.label]), [
    ["pessoa", "api", false, "POST /pedido"],
    ["api", "api", false, "valida"],
    ["api", "pessoa", true, "201"],
  ]);
  assert.equal(d.lang, "pt");
});

test("em inglês: sequence, e o código impresso volta no idioma", () => {
  const d = read("sequence\nuser\napi\nuser > api : go\napi --> user : ok\n");
  assert.equal(d.kind, "sequence");
  assert.equal(d.lang, "en");
  assert.equal(printDsl(d), "sequence\n\nuser\napi\n\nuser > api : go\napi --> user : ok\n");
});

test("a forma canônica do exemplo é o próprio exemplo, com a linha em branco entre as partes", () => {
  const out = printDsl(read(EXAMPLE));
  assert.equal(out, EXAMPLE.replace("sequencia\n", "sequencia\n\n").replace("\npessoa > api", "\n\npessoa > api"));
  assert.deepEqual(parseCode(out).errors, []);
  assert.equal(printDsl(read(out)), out);
});

test("`sequencia` só liga o modo sozinha na linha e antes de qualquer nó: depois, ou com mais coisa, é um nó como sempre foi", () => {
  assert.equal(read("a\nsequencia\n").kind, undefined);
  assert.deepEqual(read("a\nsequencia\n").nodes.map((n) => n.id), ["a", "sequencia"]);
  assert.equal(read('sequencia "Passo a passo"\n').kind, undefined);
  assert.equal(read("sequencia [icone: globo]\n").kind, undefined);
  // Depois de um nó, ou com seta na linha, é um nó que se liga a outros, como sempre foi.
  assert.deepEqual(read("a\nsequencia\nsequencia > a\n").edges.map((e) => [e.from, e.to]), [["sequencia", "a"]]);
  assert.deepEqual(read("sequencia > a\na\n".replace("sequencia > a\na", "a\nsequencia\na > sequencia")).edges.length, 1);
  assert.equal(read("sequencia\nx\n").kind, "sequence");
  // Antes dela só entram o comentário e o estilo.
  assert.equal(read("// c\nestilo cor: forte\nsequencia\na\nb\na > b\n").kind, "sequence");
  assert.equal(read("sequencia // modo\na\nb\na > b\n").kind, "sequence");
});

test("a sequência não tem grupo, título, nota nem destaque, e a cadeia vira erro: uma mensagem por linha", () => {
  const first = (source: string) => parseCode(source).errors[0]?.message ?? "";
  assert.match(first('sequencia\ngrupo "G" {\n}\n'), /não tem grupos/);
  assert.match(first("sequencia\na\nb\ntitulo: x\n"), /não tem título, nota nem destaque/);
  assert.match(first("sequencia\na\nb\nnota a: x\n"), /não tem título/);
  assert.match(first("sequencia\na\nb\ndestaque a, b\n"), /não tem título/);
  assert.match(first("sequencia\na\nb\nc\na > b > c\n"), /uma mensagem por linha/);
  // Antes do modo, a anotação impede o modo (ela já é um erro, como sempre foi, sem nó).
  assert.equal(read("a\ntitulo: x\nsequencia\n").kind, undefined);
});

test("duas mensagens iguais entre os mesmos participantes continuam sendo duas", async () => {
  const d = read("sequencia\na\nb\na > b : ping\na > b : ping\nb --> a\n");
  assert.equal(d.edges.length, 3);
  const els = await scene("sequencia\na\nb\na > b : ping\na > b : ping\nb --> a\n");
  assert.equal(els.filter((e) => kind(e) === "msg").length, 3);
  const code = codeFromScene(els)!;
  assert.equal(code.match(/a > b : ping/g)!.length, 2);
  assert.equal(decompile(els)!.diagram.edges.length, 3);
});

test("a sequência respeita os tetos da linguagem: 300 participantes e 600 mensagens", () => {
  const nodes = Array.from({ length: 301 }, (_, i) => `p${i}`).join("\n");
  assert.match(parseCode(`sequencia\n${nodes}\n`).errors[0].message, /Nós demais/);
  const edges = Array.from({ length: 601 }, () => "a > b").join("\n");
  assert.match(parseCode(`sequencia\na\nb\n${edges}\n`).errors[0].message, /Conexões demais/);
});

// ------------------------------------------------------------------ o layout

test("o exemplo desenha participantes no topo, linhas de vida tracejadas, resposta tracejada e autochamada", async () => {
  const els = await scene(EXAMPLE);
  const life = els.filter((e) => kind(e) === "life") as El[];
  assert.equal(life.length, 2);
  for (const l of life) {
    assert.equal(l.type, "line");
    assert.equal(l.strokeStyle, "dashed");
    assert.equal(l.width, 0);
    assert.ok(l.y > 0 && l.height > 100);
  }
  const msgs = els.filter((e) => kind(e) === "msg") as El[];
  assert.deepEqual(msgs.map((m) => m.strokeStyle), ["solid", "solid", "dashed"]);
  // A autochamada é um laço: quatro pontos, volta à mesma linha de vida.
  assert.equal(msgs[1].points.length, 4);
  assert.equal(msgs[0].points.length, 2);
  // Uma mensagem por linha, de cima para baixo.
  assert.ok(msgs[0].y < msgs[1].y && msgs[1].y < msgs[2].y);
  // As pontas das mensagens estão nas linhas de vida.
  const xs = new Set(life.map((l) => l.x));
  assert.ok(xs.has(msgs[0].x) && xs.has(msgs[0].x + msgs[0].width));
  // A resposta vai da direita para a esquerda.
  assert.ok(msgs[2].points[1][0] < 0);
  // Cabeçalhos em cima: nenhum começa abaixo da primeira mensagem.
  for (const n of els.filter((e) => kind(e) === "node")) assert.ok(n.y + (n.height as number) < msgs[0].y);
});

/**
 * Todas as caixas do desenho que não podem se cobrir, com o dono de cada uma: os cabeçalhos dos participantes (com o nome
 * e o ícone, que são do mesmo dono) e os rótulos das mensagens.
 */
const readable = (els: SceneElement[]) =>
  (els as El[])
    .filter((e) => ["node", "nlabel", "ncaption", "icon", "epill"].includes(kind(e) ?? ""))
    .map((e) => {
      const m = e.customData!.dsl as { id?: string; edge?: string };
      return { id: e.id, owner: m.id ?? m.edge!, box: boxOf(e) };
    });

test("nenhum rótulo se sobrepõe: nem a outro rótulo, nem a um cabeçalho, nem a uma mensagem", async () => {
  const source = `sequencia
navegador "Navegador"
proxy "oauth2-proxy com um nome comprido" [icone: escudo]
app "App"
banco "Banco de dados do time" [icone: banco, legenda: "Postgres"]
navegador > proxy : GET /api/v1/desenhos?workspace=... com muito texto
proxy > app : encaminha com a identidade do login
app > app : valida a permissão do usuário no workspace
app > banco : SELECT
banco --> app : linhas
app --> proxy : 200 OK
proxy --> navegador : 200 OK com o corpo
navegador > banco : atalho pelo qual a mensagem atravessa duas colunas inteiras
`;
  const els = await scene(source);
  const boxes = readable(els);
  for (const [i, a] of boxes.entries()) {
    for (const b of boxes.slice(i + 1)) {
      if (a.owner === b.owner) continue;
      assert.ok(!overlap(a.box, b.box), `${a.id} × ${b.id}`);
    }
  }
  // O rótulo cabe entre as linhas de vida das pontas da mensagem.
  const life = new Map((els.filter((e) => kind(e) === "life") as El[]).map((l) => [(l.customData!.dsl as { id: string }).id, l.x]));
  for (const m of els.filter((e) => kind(e) === "msg") as El[]) {
    const { from, to } = m.customData!.dsl as { from: string; to: string };
    const pill = get(els, `${m.id}-pill`);
    if (!pill) continue;
    const [lo, hi] = [Math.min(life.get(from)!, life.get(to)!), Math.max(life.get(from)!, life.get(to)!)];
    if (from === to) {
      // A autochamada: o rótulo fica à direita da linha de vida, antes da próxima coluna.
      const next = [...life.values()].filter((x) => x > lo).sort((p, q) => p - q)[0];
      assert.ok(pill.x > lo && (next === undefined || pill.x + pill.width <= next), `${m.id} cabe ao lado do laço`);
    } else assert.ok(pill.x >= lo && pill.x + pill.width <= hi, `${m.id} cabe entre as colunas`);
    // O rótulo fica em cima da linha, sem cobri-la; o da autochamada, ao lado do laço.
    if (from !== to) assert.ok(pill.y + pill.height <= m.y, m.id);
    // E nenhuma mensagem passa por baixo do rótulo de outra.
    for (const other of els.filter((e) => kind(e) === "msg") as El[]) {
      if (other.id === m.id) continue;
      const line = { x: other.x - 1, y: other.y - 1, width: other.width + 2, height: other.height + 2 };
      assert.ok(!overlap(line, boxOf(pill)), `${other.id} × rótulo de ${m.id}`);
    }
  }
});

test("a autochamada não encosta na linha de vida da coluna seguinte, mesmo com rótulo longo", () => {
  const d = read('sequencia\na\nb\nc\na > a : um rótulo bem comprido para uma autochamada\nb > c : x\n');
  const l = layoutSequence(d);
  const self = l.edges[0].label!;
  assert.ok(self.x + self.width <= l.lifelines!.b.x, "cabe antes da coluna de b");
});

test("a largura entre colunas acomoda o maior rótulo", () => {
  const long = "x".repeat(80);
  const short = layoutSequence(read("sequencia\na\nb\na > b : x\n"));
  const wide = layoutSequence(read(`sequencia\na\nb\na > b : ${long}\n`));
  const gap = (l: ReturnType<typeof layoutSequence>) => l.lifelines!.b.x - l.lifelines!.a.x;
  assert.ok(gap(wide) > gap(short) + 200);
  assert.ok(wide.edges[0].label!.width + 24 <= gap(wide));
});

test("o layout é determinístico e a ordem das mensagens é a das linhas, de cima para baixo", () => {
  const d = read(EXAMPLE);
  assert.deepEqual(layoutSequence(d), layoutSequence(read(EXAMPLE)));
  const ys = layoutSequence(d).edges.map((e) => e.points[0][1]);
  assert.deepEqual([...ys].sort((a, b) => a - b), ys);
  assert.equal(new Set(ys).size, ys.length);
});

test("o `estilo direcao` não vira a sequência de lado", async () => {
  const sideways = await scene("estilo direcao: baixo\nsequencia\na\nb\na > b : x\n");
  const plain = await scene("sequencia\na\nb\na > b : x\n");
  assert.deepEqual(sideways.map((e) => [e.id, e.x, e.y]), plain.map((e) => [e.id, e.x, e.y]));
});

// ------------------------------------------------------------------ desenho → código

test("renomear participante e mensagem no desenho atualiza o código, e a ordem se mantém", async () => {
  const els = await scene(EXAMPLE);
  const edited = els.map((e) => {
    if (e.id === "dsl-n-api-label") return { ...e, text: "Servidor", originalText: "Servidor" };
    if (e.id === "dsl-e-0-label") return { ...e, text: "POST /pedidos", originalText: "POST /pedidos" };
    if (e.id === "dsl-e-2-label") return { ...e, text: "201 Created", originalText: "201 Created" };
    return e;
  });
  const code = codeFromScene(edited)!;
  assert.equal(
    code,
    'sequencia\n\npessoa "Pessoa" [icone: usuario]\napi "Servidor" [icone: servidor]\n\npessoa > api : POST /pedidos\napi > api : valida\napi --> pessoa : 201 Created\n',
  );
  assert.deepEqual(parseCode(code).errors, []);
});

test("sem mudança no canvas volta o texto escrito, com os comentários; mover não muda o código", async () => {
  const source = `// o login\n${EXAMPLE}`;
  const els = await scene(source);
  assert.equal(codeFromScene(els), source);
  assert.equal(codeFromScene(els.map((e) => ({ ...e, x: 999 }))), source);
  assert.equal(decompile(els)!.owned.length, els.length);
});

test("apagar um participante tira as mensagens dele no próximo Aplicar", async () => {
  const els = await scene(EXAMPLE);
  const gone = new Set(["dsl-n-pessoa", "dsl-n-pessoa-icon", "dsl-n-pessoa-label"]);
  const edited = els.map((e) => (gone.has(e.id) ? { ...e, isDeleted: true } : e));
  const found = decompile(edited)!;
  assert.deepEqual(found.diagram.edges.map((e) => [e.from, e.to]), [["api", "api"]]);
  for (const id of ["dsl-e-0", "dsl-e-0-label", "dsl-e-2", "dsl-e-2-pill", "dsl-l-pessoa"]) assert.ok(found.owned.includes(id), id);
  assert.equal(found.diagram.kind, "sequence");
  assert.match(codeFromScene(edited)!, /^sequencia\n/);
});

test("arrastar uma mensagem para outra altura troca a ordem no código; mensagens iguais seguem a ordem escrita", async () => {
  const els = await scene("sequencia\na\nb\na > b : um\nb > a : dois\na > b : três\n");
  // Leva a primeira para baixo da última.
  const edited = els.map((e) => (e.id === "dsl-e-0" ? { ...e, y: (e.y as number) + 400 } : e));
  assert.deepEqual(decompile(edited)!.diagram.edges.map((e) => e.label), ["dois", "três", "um"]);
  assert.deepEqual(decompile(els)!.diagram.edges.map((e) => e.label), ["um", "dois", "três"]);
});

test("tracejar ou continuar uma mensagem no desenho atualiza o código", async () => {
  const els = await scene("sequencia\na\nb\na > b : x\n");
  const edited = els.map((e) => (e.id === "dsl-e-0" ? { ...e, strokeStyle: "dashed" } : e));
  assert.match(codeFromScene(edited)!, /a --> b : x/);
});

test("o desenho de uma sequência segue sequência mesmo sem nenhuma mensagem", async () => {
  const els = await scene(EXAMPLE);
  const none = els.map((e) => (kind(e) === "msg" || kind(e) === "epill" || kind(e) === "elabel" ? { ...e, isDeleted: true } : e));
  assert.equal(decompile(none)!.diagram.kind, "sequence");
  assert.match(codeFromScene(none)!, /^sequencia\n/);
});

test("trocar o estilo repinta sem mover participantes, linhas de vida nem mensagens", async () => {
  const els = await scene(EXAMPLE);
  const still = (c: Parameters<typeof restyleScene>[1]) => {
    const { patches } = restyleScene(els, c);
    for (const e of els) {
      if (!["msg", "life", "node"].includes(kind(e) ?? "")) continue;
      const p = patches.get(e.id) ?? {};
      for (const key of ["x", "y", "width", "height", "points"]) assert.ok(!(key in p), `${e.id} ${key}`);
    }
    return patches;
  };
  for (const connector of ["straight", "arc"] as const) still({ style: { connector } });
  still({ style: { color: "strong" } });
  still({ style: { text: "l", font: "mono" } });
  // O esboço traça também as linhas de vida e as mensagens.
  const sketch = still({ style: { finish: "sketch" } });
  assert.equal(sketch.get("dsl-e-0")!.roughness, 1);
  assert.equal(sketch.get("dsl-l-api")!.roughness, 1);
});

// ------------------------------------------------------------------ operações

const SEQ = read("sequencia\na\nb\na > b : um\nb > a : dois\na > b : um\n");
const run = (ops: unknown[]) => {
  const parsed = parseOps({ ops });
  assert.ok(parsed.ok, JSON.stringify(parsed));
  return applyOps(SEQ, parsed.ops);
};

test("operações: add_edge com index põe a mensagem nessa posição e empurra as seguintes", () => {
  const r = run([{ op: "add_edge", from: "b", to: "b", label: "grava", index: 2 }]);
  assert.ok(r.ok);
  assert.deepEqual(r.diagram.edges.map((e) => e.label), ["um", "grava", "dois", "um"]);
  assert.equal(r.diagram.kind, "sequence");
  // Sem index, entra no fim; no fim também vale index = tamanho + 1.
  assert.deepEqual((run([{ op: "add_edge", from: "a", to: "b", label: "fim" }]) as { diagram: { edges: { label: string }[] } }).diagram.edges.at(-1)!.label, "fim");
  assert.ok(run([{ op: "add_edge", from: "a", to: "b", index: 4 }]).ok);
  assert.equal(run([{ op: "add_edge", from: "a", to: "b", index: 5 }]).ok, false);
});

test("operações: duas mensagens iguais se distinguem pela posição", () => {
  const ambiguous = run([{ op: "update_edge", from: "a", to: "b", label: "x" }]);
  assert.ok(!ambiguous.ok && /index/.test(ambiguous.errors[0]));
  const third = run([{ op: "update_edge", from: "a", to: "b", label: "terceira", index: 3 }]);
  assert.ok(third.ok);
  assert.deepEqual(third.diagram.edges.map((e) => e.label), ["um", "dois", "terceira"]);
  const removed = run([{ op: "remove_edge", from: "a", to: "b", index: 1 }]);
  assert.ok(removed.ok);
  assert.deepEqual(removed.diagram.edges.map((e) => e.label), ["dois", "um"]);
  // A posição tem de ser a da ligação citada.
  const wrong = run([{ op: "remove_edge", from: "a", to: "b", index: 2 }]);
  assert.ok(!wrong.ok && /posição 2/.test(wrong.errors[0]));
  assert.ok(!run([{ op: "remove_edge", from: "a", to: "b", index: 9 }]).ok);
});

test("operações: index inválido é recusado, e a sequência não aceita grupo", () => {
  for (const index of [0, -1, 1.5, "1", 601]) {
    const parsed = parseOps({ ops: [{ op: "remove_edge", from: "a", to: "b", index }] });
    assert.equal(parsed.ok, false, String(index));
  }
  const group = run([{ op: "add_group", id: "g", name: "G" }]);
  assert.ok(!group.ok && /não tem grupos/.test(group.errors[0]));
  const r = run([{ op: "remove_node", id: "b" }]);
  assert.ok(r.ok);
  assert.equal(r.diagram.edges.length, 0);
});

// ------------------------------------------------------------------ orçamento

test("a sequência tem orçamento próprio: um quadro, com participantes e mensagens", () => {
  const d = read("sequencia\na\nb\na > b : x\n");
  assert.deepEqual(framesOf(d), [{ name: "(sequência)", nodes: 2, edges: 1 }]);
  assert.equal(budgetOf(d), SEQUENCE_BUDGET);
  assert.deepEqual(overBudget(framesOf(d), budgetOf(d)), []);
  // 12 mensagens passam do orçamento do quadro comum, e cabem no da sequência.
  const twelve = read(`sequencia\na\nb\n${"a > b : x\n".repeat(13)}`);
  assert.deepEqual(overBudget(framesOf(twelve), budgetOf(twelve)), []);
  const many = read(`sequencia\na\nb\n${"a > b : x\n".repeat(21)}`);
  assert.deepEqual(overBudget(framesOf(many), budgetOf(many)), ["A sequência tem 21 mensagens (máximo 20)."]);
  const wide = read(`sequencia\n${Array.from({ length: 8 }, (_, i) => `p${i}`).join("\n")}\n`);
  assert.deepEqual(overBudget(framesOf(wide), budgetOf(wide)), ["A sequência tem 8 participantes (máximo 7)."]);
});

// ------------------------------------------------------------------ Mermaid

const MERMAID = `sequenceDiagram
    autonumber
    participant U as Usuário
    actor B as Browser
    participant API
    U->>B: abre a página
    B->>+API: POST /pedido
    API->>API: valida
    Note over API: regra do time
    alt ok
      API-->>-B: 201
    else erro
      API--x B: 422
    end
    B-->>U: mostra
    B->>API: POST /pedido
    B->>API: POST /pedido
`;

test("Mermaid sequenceDiagram entra: participantes, mensagens em ordem, tracejadas, autochamada e duplicadas; o resto é avisado", () => {
  const r = parseCode(MERMAID);
  assert.deepEqual(r.errors, []);
  assert.equal(r.converted, true);
  assert.equal(r.diagram.kind, "sequence");
  assert.deepEqual(r.diagram.nodes.map((n) => [n.id, n.label, n.icon]), [["U", "Usuário", undefined], ["B", "Browser", "user"], ["API", "API", undefined]]);
  assert.deepEqual(r.diagram.edges.map((e) => [e.from, e.to, e.async, e.label]), [
    ["U", "B", false, "abre a página"],
    ["B", "API", false, "POST /pedido"],
    ["API", "API", false, "valida"],
    ["API", "B", true, "201"],
    ["API", "B", true, "422"],
    ["B", "U", true, "mostra"],
    ["B", "API", false, "POST /pedido"],
    ["B", "API", false, "POST /pedido"],
  ]);
  assert.deepEqual(r.warnings.map((w) => [w.line, w.message.split(" ")[0]]), [[2, '"autonumber"'], [9, '"note"'], [10, '"alt"'], [12, '"else"']]);
});

test("Mermaid: o que não é sequência não entra por engano, e o erro diz a linha", () => {
  assert.match(parseCode("sequenceDiagram\nA ?? B").errors[0].message, /não reconhecido/);
  assert.equal(parseCode("sequenceDiagram\nA ?? B").errors[0].line, 2);
  assert.match(parseCode("sequenceDiagram\n").errors[0].message, /nenhum participante/);
  assert.match(parseCode("sequenceDiagram\nA->>B: x\nend\n").errors[0].message, /sem bloco/);
  assert.match(parseCode("sequenceDiagram\nloop x\nA->>B: x\n").errors[0].message, /Falta "end"/);
  assert.match(parseCode("classDiagram\nA <|-- B").errors[0].message, /flowchart, graph e sequenceDiagram/);
  // Comentário e frontmatter antes do cabeçalho.
  assert.deepEqual(parseCode("---\ntitle: x\n---\n%% c\nsequenceDiagram\nA->>B: x\n").errors, []);
});

test("Mermaid: id com caractere de palavra reservada ou que não é id vira id seguro, e o rótulo fica", () => {
  const d = parseCode('sequenceDiagram\nparticipant nota as Nota fiscal\nparticipant 2fa\nnota->>2fa: x\n').diagram;
  assert.deepEqual(d.nodes.map((n) => [n.id, n.label]), [["p1", "Nota fiscal"], ["p2", "2fa"]]);
  assert.deepEqual(parseCode(printDsl(d)).errors, []);
});

test("Mermaid: o código convertido desenha e volta como linguagem do Draw", async () => {
  const r = parseCode(MERMAID);
  const code = printDsl(r.diagram);
  assert.match(code, /^sequencia\n/);
  const els = await scene(code);
  assert.equal(els.filter((e) => kind(e) === "msg").length, 8);
  assert.equal(codeFromScene(els), code);
});

// ------------------------------------------------------------------ PlantUML

const PLANTUML = `@startuml
title Pedido
autonumber
actor Pessoa
participant "API do pedido" as API
database Banco
Pessoa -> API : POST /pedido
activate API
API -> API : valida
API -> Banco : grava
Banco --> API : ok
alt sucesso
  API --> Pessoa : 201
else falha
  API --> Pessoa : 500
end
note over API : fim
Pessoa -> API : POST /pedido
Pessoa -> API : POST /pedido
@enduml`;

test("PlantUML de sequência entra: participantes e seus tipos, mensagens em ordem, tracejadas, autochamada e duplicadas; o resto é avisado", () => {
  const r = parseCode(PLANTUML);
  assert.deepEqual(r.errors, []);
  assert.equal(r.diagram.kind, "sequence");
  assert.deepEqual(r.diagram.nodes.map((n) => [n.id, n.label, n.icon, n.role]), [
    ["Pessoa", "Pessoa", "user", undefined],
    ["API", "API do pedido", undefined, undefined],
    ["Banco", "Banco", "database", "dados"],
  ]);
  assert.deepEqual(r.diagram.edges.map((e) => [e.from, e.to, e.async, e.label]), [
    ["Pessoa", "API", false, "POST /pedido"],
    ["API", "API", false, "valida"],
    ["API", "Banco", false, "grava"],
    ["Banco", "API", true, "ok"],
    ["API", "Pessoa", true, "201"],
    ["API", "Pessoa", true, "500"],
    ["Pessoa", "API", false, "POST /pedido"],
    ["Pessoa", "API", false, "POST /pedido"],
  ]);
  assert.deepEqual(r.warnings.map((w) => w.message.split(" ")[0]), ['"title"', '"autonumber"', '"activate"', '"alt"', '"else"', '"note"']);
});

test("PlantUML: a seta para a esquerda inverte, a de fora do diagrama é avisada, e o texto de dentro de um título não é mensagem", () => {
  const r = parseCode("@startuml\nparticipant A\nparticipant B\nA <- B : volta\nA <-> B : nos dois\n[-> A : de fora\nA ->] : para fora\ntitle A -> B\n@enduml");
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.diagram.edges.map((e) => [e.from, e.to, e.label]), [["B", "A", "volta"], ["A", "B", "nos dois"]]);
  assert.equal(r.warnings.filter((w) => /fora do diagrama/.test(w.message)).length, 2);
});

test("PlantUML: só mensagens entre nomes simples também é sequência; componentes e classes seguem como antes", () => {
  assert.equal(parseCode("@startuml\nAlice -> Bob : oi\nBob --> Alice : ok\n@enduml").diagram.kind, "sequence");
  assert.equal(parseCode("@startuml\n[API] --> [Banco] : SQL\n@enduml").diagram.kind, undefined);
  assert.equal(parseCode("@startuml\nactor C\npackage x {\n[a]\n}\nC --> a\n@enduml").diagram.kind, undefined);
  assert.equal(parseCode("@startuml\nclass Pedido {\n id\n}\nPedido --> Item\n@enduml").diagram.kind, undefined);
  assert.equal(parseCode("@startuml\nPedido <|-- Item\n@enduml").diagram.kind, undefined);
});

test("PlantUML: erros dizem a linha, e o desenho de um exemplo volta como linguagem do Draw", async () => {
  assert.match(parseCode("@startuml\nparticipant A\n??? x\n@enduml").errors[0].message, /não reconhecido/);
  assert.match(parseCode("@startuml\nparticipant\n@enduml").errors[0].message, /nome do participante/);
  assert.match(parseCode("@startuml\nparticipant A\nend\n@enduml").errors[0].message, /sem bloco/);
  assert.match(parseCode("@startuml\nparticipant A\nloop x\n@enduml").errors[0].message, /Falta "end"/);
  const code = printDsl(parseCode(PLANTUML).diagram);
  assert.equal(codeFromScene(await scene(code)), code);
});

// ------------------------------------------------------------------ entrada hostil e teto de tempo

/** O limite de uma chamada ao servidor (internal/dsl.DefaultTimeout); o teste não fica no limite exato. */
const SERVER_LIMIT_MS = 20_000;

test("a maior sequência que o servidor aceita (300 participantes, 600 mensagens) desenha bem abaixo do limite", async () => {
  // O código tem teto de 20.000 caracteres: nomes curtos, para caberem os 300 e as 600.
  const names = Array.from({ length: 300 }, (_, i) => `p${i}`);
  const lines = ["sequencia", ...names];
  for (let i = 0; i < 600; i++) lines.push(`${names[(i * 7) % 300]} ${i % 3 ? ">" : "-->"} ${names[(i * 13 + 1) % 300]} : m${i % 50}`);
  const source = lines.join("\n");
  const started = Date.now();
  const d = read(source);
  const els = await compileDiagram(d, source);
  const spent = Date.now() - started;
  assert.equal(els.elements.filter((e) => (e.custom as { dsl: { k: string } }).dsl.k === "msg").length, 600);
  assert.ok(spent < SERVER_LIMIT_MS / 4, `${spent} ms`);
  assert.ok(source.length <= 20_000);
  // E a pior entrada de rótulos: cada mensagem atravessa todas as colunas, com o texto no tamanho máximo.
  const wide = ["sequencia", ...names, ...Array.from({ length: 190 }, (_, i) => `${names[0]} > ${names[299]} : ${"w".repeat(80 + (i % 10))}`)].join("\n");
  const again = Date.now();
  await compileDiagram(read(wide), wide);
  assert.ok(Date.now() - again < SERVER_LIMIT_MS / 4);
});

test("rótulo hostil (aspas, quebra, barras, HTML) vai ao desenho como texto e volta ao código sem virar outra instrução", async () => {
  const hostile = 'a "b" <img src=x onerror=alert(1)> \\ // fim';
  const source = `sequencia\na\nb\na > b : "${hostile.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"\n`;
  const d = read(source);
  assert.equal(d.edges[0].label, hostile);
  const els = await scene(source);
  assert.equal(get(els, "dsl-e-0-label").text, hostile);
  const code = codeFromScene(els.map((e) => (e.id === "dsl-e-0-label" ? { ...e, text: `${hostile}\ngrupo "x" {`, originalText: `${hostile}\ngrupo "x" {` } : e)))!;
  const back = parseCode(code);
  assert.deepEqual(back.errors, []);
  assert.equal(back.diagram.edges.length, 1);
  assert.equal(back.diagram.groups.length, 0);
});

test("Mermaid e PlantUML hostis: linha enorme sem seta, setas repetidas e blocos aninhados fundo respondem logo", () => {
  const started = Date.now();
  parseCode(`sequenceDiagram\n${"-".repeat(19_000)}\n`);
  parseCode(`sequenceDiagram\nA${"-->>".repeat(4000)}B: x\n`);
  parseCode(`sequenceDiagram\n${"alt x\n".repeat(2000)}A->>B: x\n${"end\n".repeat(2000)}`);
  parseCode(`@startuml\nparticipant A\nA ${"-".repeat(19_000)} B\n@enduml`);
  parseCode(`@startuml\nparticipant A\nA ${"<-".repeat(5000)} B : x\n@enduml`);
  parseCode(`@startuml\n${"alt x\n".repeat(2000)}A -> B : x\n${"end\n".repeat(2000)}@enduml`);
  assert.ok(Date.now() - started < 2000);
});

test("metadados de sequência malformados, de um arquivo ou de um convidado, são ignorados e não derrubam a leitura", async () => {
  const els = await scene(EXAMPLE);
  const hostile = [
    { k: "msg" },
    { k: "msg", i: "0", from: "a", to: "b" },
    { k: "msg", i: 1.5, from: "a", to: "b" },
    { k: "msg", i: 0, from: 7, to: { x: 1 } },
    { k: "msg", i: 0, from: "__proto__", to: "constructor" },
    { k: "life" },
    { k: "life", id: 3 },
  ].map((dsl, i) => ({ id: `j${i}`, type: i % 2 ? "arrow" : "line", customData: { dsl } }) as SceneElement);
  // O que é malformado não vira mensagem nem participante, e o resto do desenho segue lendo igual.
  assert.equal(codeFromScene([...els, ...hostile]), EXAMPLE);
  assert.deepEqual(decompile([...els, ...hostile])!.diagram.edges.length, 3);
  // Um documento que diz `kind` de outro jeito não liga o modo; um desenho sem mensagem nenhuma e sem o `kind` não é sequência.
  const forged = els.map((e) => {
    const m = e.customData?.dsl as { doc?: { kind?: unknown } } | undefined;
    return m?.doc ? { ...e, customData: { ...e.customData, dsl: { ...m, doc: { ...m.doc, kind: ["sequence"] } } } } : e;
  });
  assert.equal(decompile(forged)!.diagram.kind, "sequence", "as mensagens do desenho já bastam");
  const plain = await scene("a\nb\na > b\n");
  const hand = plain.map((e) => {
    const m = e.customData?.dsl as { doc?: unknown } | undefined;
    return m?.doc ? { ...e, customData: { ...e.customData, dsl: { ...m, doc: { ...(m.doc as object), kind: "SEQUENCE" } } } } : e;
  });
  assert.equal(decompile(hand)!.diagram.kind, undefined);
});

test("mensagem bem formada plantada num desenho com grupo, título ou nota não o torna sequência: o código sai legível", async () => {
  const planted = { id: "plantada", type: "arrow", customData: { dsl: { k: "msg", i: 0, from: "a", to: "b" } } } as SceneElement;
  for (const source of ['titulo: T\na\nb\na > b\n', 'grupo "G" {\n  a\n}\nb\na > b\n', "a\nb\nnota a: x\na > b\n"]) {
    const els = await scene(source);
    const found = decompile([...els, planted])!;
    assert.equal(found.diagram.kind, undefined, source);
    assert.deepEqual(parseCode(codeFromScene([...els, planted])!).errors, [], source);
  }
  // Também com `kind` forjado no documento.
  const forged = (await scene("titulo: T\na\nb\na > b\n")).map((e) => {
    const m = e.customData?.dsl as { doc?: object } | undefined;
    return m?.doc ? { ...e, customData: { ...e.customData, dsl: { ...m, doc: { ...m.doc, kind: "sequence" } } } } : e;
  });
  assert.deepEqual(parseCode(codeFromScene(forged)!).errors, []);
});

test("os diagramas de antes não mudam: o layout de um diagrama comum não passa pela sequência", async () => {
  const d = read("a\nb\na > b\n");
  assert.equal(d.kind, undefined);
  const l = await layoutDiagram(d);
  assert.equal(l.lifelines, undefined);
});

// ------------------------------------------------------------------ exportação

/** O que o editor guarda (índice e versão completos), para os exportadores. */
const stored = async (source: string) => {
  const d = read(source);
  const { elements, files } = await compileDiagram(d, source);
  const list = elements.map(toSceneElement).map((e, i) => ({ isDeleted: false, version: 1, versionNonce: 1, index: `a${i}`, boundElements: null, groupIds: [], frameId: null, ...e }));
  return { elements: list as never[], files: Object.fromEntries(files.map((f) => [f.id, f])) };
};

test("draw.io: linhas de vida e resposta saem tracejadas, as mensagens são setas com ponta, e todo texto vai junto", async () => {
  const { elements, files } = await stored(EXAMPLE);
  const xml = writeDrawio({ elements, files, title: "seq" });
  const cells = [...xml.matchAll(/<mxCell [^>]*>/g)].map((m) => m[0]);
  const edges = cells.filter((c) => c.includes('edge="1"'));
  // Duas linhas de vida e três mensagens: cinco arestas, três tracejadas (as duas linhas de vida e a resposta).
  assert.equal(edges.length, 5);
  assert.equal(edges.filter((c) => c.includes("dashed=1")).length, 3);
  assert.equal(edges.filter((c) => c.includes("endArrow=block")).length, 3);
  for (const text of ["Pessoa", "API", "POST /pedido", "valida", "201"]) assert.ok(cells.some((c) => c.includes(`value="${text}"`)), text);
  // A autochamada leva o laço: dois pontos de passagem.
  assert.equal((xml.match(/<Array as="points">/g) ?? []).length, 1);
  assert.doesNotThrow(() => parseXml(xml));
});

test("Visio: as linhas de vida e as mensagens saem como linhas com padrão tracejado e ponta, e os textos vão junto", async () => {
  const { elements, files } = await stored(EXAMPLE);
  const parts = unzipSync(writeVsdx({ elements, files, title: "seq" }));
  const page = new TextDecoder().decode(parts["visio/pages/page1.xml"]);
  const shapes = page.split("<Shape ").slice(1);
  const lines = shapes.filter((s) => s.includes('Cell N="BeginX"'));
  // As duas linhas de vida, as três mensagens: cinco linhas; dessas, três tracejadas e três com ponta.
  assert.equal(lines.length, 5);
  assert.equal(lines.filter((s) => s.includes('N="LinePattern" V="2"')).length, 3);
  assert.equal(lines.filter((s) => /N="EndArrow" V="[1-9]/.test(s)).length, 3);
  for (const text of ["Pessoa", "API", "POST /pedido", "valida", "201"]) assert.ok(page.includes(`>${text}<`) || page.includes(text), text);
  assert.doesNotThrow(() => parseXml(page));
});
