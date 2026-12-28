// Edição por operações (#148): o que o pedido cita muda, o resto fica idêntico; id que não existe é recusado;
// aplicar é um passo só do histórico. As respostas da IA são simuladas.
import assert from "node:assert/strict";
import { test } from "node:test";

import { editCode, outlineCode } from "../agent/apply.ts";
import { toSceneElement } from "../engine/draw.ts";
import { compileDiagram } from "./compile.ts";
import { decompile, type SceneElement } from "./decompile.ts";
import { codeFromScene, drawParsed, parseCode, printDsl, type DrawTarget } from "./index.ts";
import { applyOps, MAX_OPS, parseOps, type Op } from "./ops.ts";

const BASE = `estilo direcao: direita

navegador "Navegador" [icone: globo, papel: externo]
grupo "Servidor" papel: servico {
  api "API" [icone: cubo, legenda: "Go"]
  auth "Auth" [icone: escudo, papel: seguranca]
}
db "Postgres" [icone: banco, papel: dados]
fila "Fila" [icone: fila]

navegador > api : HTTPS
api > auth : valida
api > db : SQL
api --> fila : evento
`;

const diagram = (source = BASE) => {
  const r = parseCode(source);
  assert.deepEqual(r.errors, []);
  return r.diagram;
};
const apply = (ops: Op[], source = BASE) => {
  const r = applyOps(diagram(source), ops);
  assert.ok(r.ok, r.ok ? "" : r.errors.join("\n"));
  return r;
};
const refused = (ops: unknown, source = BASE) => {
  const parsed = parseOps({ ops });
  if (!parsed.ok) return parsed.errors;
  const r = applyOps(diagram(source), parsed.ops);
  assert.equal(r.ok, false, "devia recusar");
  return r.ok ? [] : r.errors;
};

// ------------------------------------------------------------------ preserva o que não foi citado

test("um pedido que cita um nó muda só esse nó: os outros ficam idênticos no modelo", () => {
  const before = diagram();
  const { diagram: after, preview } = apply([{ op: "update_node", id: "db", label: "Postgres 16", caption: "primário" }]);
  assert.deepEqual(after.nodes.filter((n) => n.id !== "db"), before.nodes.filter((n) => n.id !== "db"));
  assert.deepEqual(after.nodes.find((n) => n.id === "db"), { ...before.nodes.find((n) => n.id === "db"), label: "Postgres 16", caption: "primário" });
  assert.deepEqual(after.edges, before.edges);
  assert.deepEqual(after.groups, before.groups);
  assert.deepEqual(after.style, before.style);
  assert.deepEqual(preview.added, []);
  assert.deepEqual(preview.removed, []);
  assert.deepEqual(preview.changed.map((c) => [c.kind, c.id]), [["node", "db"]]);
});

const byId = (elements: readonly SceneElement[]) => new Map(elements.map((el) => [el.id, el]));
/** O que o elemento mostra, sem a posição: o layout automático pode mover. */
const look = (el: SceneElement & Record<string, unknown>) => ({
  id: el.id,
  type: el.type,
  text: el.text,
  stroke: el.strokeColor,
  fill: el.backgroundColor,
  dash: el.strokeStyle,
  role: (el.customData as Record<string, unknown> | undefined)?.role,
  fileId: el.fileId,
});

test("no desenho, os elementos dos nós e ligações não citados mantêm id, texto, cor e estilo", async () => {
  const before = diagram();
  const { diagram: after } = apply([{ op: "update_node", id: "db", label: "Postgres 16" }]);
  const a = byId((await compileDiagram(before, BASE)).elements.map((e) => toSceneElement(e as Record<string, unknown>)) as unknown as SceneElement[]);
  const b = byId((await compileDiagram(after, printDsl(after))).elements.map((e) => toSceneElement(e as Record<string, unknown>)) as unknown as SceneElement[]);
  assert.deepEqual([...b.keys()].sort(), [...a.keys()].sort(), "mesmos elementos, nenhum a mais nem a menos");
  const changed = [...a.keys()].filter((id) => JSON.stringify(look(a.get(id) as never)) !== JSON.stringify(look(b.get(id) as never)));
  // Só o texto do nó citado: o rótulo.
  assert.deepEqual(changed, ["dsl-n-db-label"]);
});

test("a ligação não citada mantém origem, destino, rótulo e se é assíncrona", () => {
  const { diagram: after } = apply([{ op: "remove_edge", from: "api", to: "db" }]);
  assert.deepEqual(after.edges.map((e) => [e.from, e.to, e.async, e.label]), [
    ["navegador", "api", false, "HTTPS"],
    ["api", "auth", false, "valida"],
    ["api", "fila", true, "evento"],
  ]);
});

// ------------------------------------------------------------------ pedidos simulados

test('"agrupe os serviços": um grupo novo, com api e auth dentro, e nada mais muda', () => {
  const ops: Op[] = [
    { op: "add_group", id: "servicos", name: "Serviços", role: "servico" },
    { op: "update_node", id: "api", group: "servicos" },
    { op: "update_node", id: "auth", group: "servicos" },
  ];
  const { diagram: after, preview } = apply(ops);
  const g = after.groups.find((x) => x.key === "servicos")!;
  assert.equal(g.name, "Serviços");
  assert.equal(g.parent, null);
  assert.deepEqual(after.nodes.filter((n) => n.group === "servicos").map((n) => n.id).sort(), ["api", "auth"]);
  const before = diagram();
  for (const n of before.nodes.filter((x) => !["api", "auth"].includes(x.id))) assert.deepEqual(after.nodes.find((x) => x.id === n.id), n);
  assert.deepEqual(after.edges, before.edges);
  assert.deepEqual(preview.added.map((a) => [a.kind, a.text]), [["group", "Serviços"]]);
  assert.deepEqual(preview.changed.map((c) => c.id).sort(), ["api", "auth"]);
  assert.match(preview.changed[0].what!.join(" "), /vai para o grupo "Serviços"/);
  // O código impresso lê de volta com o grupo.
  const reread = diagram(printDsl(after));
  assert.deepEqual(reread.nodes.filter((n) => n.group === reread.groups.find((x) => x.name === "Serviços")!.key).map((n) => n.id).sort(), ["api", "auth"]);
});

test('"adicione cache": um nó novo e a ligação dele; o resto fica como está', () => {
  const ops: Op[] = [
    { op: "add_node", id: "cache", label: "Cache", icon: "banco", role: "dados" },
    { op: "add_edge", from: "api", to: "cache", label: "GET" },
  ];
  const { diagram: after, preview } = apply(ops);
  const before = diagram();
  assert.deepEqual(after.nodes.slice(0, before.nodes.length), before.nodes);
  assert.deepEqual(after.nodes.at(-1), { id: "cache", label: "Cache", icon: "database", role: "dados", group: null, order: after.nodes.at(-1)!.order });
  assert.deepEqual(after.edges.slice(0, before.edges.length), before.edges);
  assert.deepEqual(after.edges.at(-1), { from: "api", to: "cache", async: false, label: "GET" });
  assert.deepEqual(preview.added.map((a) => [a.kind, a.id]), [["node", "cache"], ["edge", "api → cache"]]);
  assert.deepEqual(preview.changed, []);
  assert.deepEqual(preview.removed, []);
});

test("remover um nó leva as ligações dele, e a prévia diz quais", () => {
  const { diagram: after, preview } = apply([{ op: "remove_node", id: "fila" }]);
  assert.equal(after.nodes.some((n) => n.id === "fila"), false);
  assert.equal(after.edges.some((e) => e.to === "fila"), false);
  assert.deepEqual(preview.removed.map((r) => [r.kind, r.id]), [["node", "fila"], ["edge", "api → fila"]]);
});

test("remover um grupo mantém o que havia dentro, no nível de cima", () => {
  const { diagram: after, preview } = apply([{ op: "remove_group", id: "g1" }]);
  assert.equal(after.groups.length, 0);
  assert.deepEqual(after.nodes.filter((n) => ["api", "auth"].includes(n.id)).map((n) => n.group), [null, null]);
  assert.deepEqual(preview.removed.map((r) => r.kind), ["group"]);
});

test("remover o grupo do meio entre três: a prévia cita só ele; ao reler, os de depois são renumerados sem perder nome, papel nem conteúdo", () => {
  const three = `grupo "A" papel: servico {
  a1 "A1"
}
grupo "B" papel: dados {
  b1 "B1"
}
grupo "C" papel: seguranca {
  c1 "C1"
  c2 "C2"
}
a1 > b1
b1 > c1
`;
  const before = diagram(three);
  assert.deepEqual(before.groups.map((g) => [g.key, g.name]), [["g1", "A"], ["g2", "B"], ["g3", "C"]]);
  const edited = editCode(three, JSON.stringify({ ops: [{ op: "remove_group", id: "g2" }] }));
  assert.ok(edited.ok);
  if (!edited.ok) return;
  // A prévia usa os ids de antes: só o grupo B sai e o nó dele sobe de nível; C não aparece como mudança.
  assert.deepEqual(edited.preview.removed.map((r) => [r.kind, r.id, r.text]), [["group", "g2", "B"]]);
  assert.deepEqual(edited.preview.changed.map((c) => `${c.kind} ${c.id}`), ["node b1"]);
  assert.deepEqual(edited.preview.added, []);
  // O código novo relido: "C" passou de g3 para g2 (ids posicionais), com o mesmo nome, papel e conteúdo.
  const after = diagram(edited.code);
  assert.deepEqual(after.groups.map((g) => [g.key, g.name, g.role]), [["g1", "A", "servico"], ["g2", "C", "seguranca"]]);
  assert.deepEqual(after.nodes.filter((n) => n.group === "g2").map((n) => n.id).sort(), ["c1", "c2"]);
  assert.deepEqual(after.nodes.filter((n) => n.group === "g1").map((n) => n.id), ["a1"]);
  assert.equal(after.nodes.find((n) => n.id === "b1")!.group, null);
  assert.deepEqual(after.edges.map((e) => `${e.from}>${e.to}`), ["a1>b1", "b1>c1"]);
  // Quem pede "remova g3" depois dessa troca erra: o id não existe mais (a IA recebe o código novo a cada pedido).
  assert.match(refused([{ op: "remove_group", id: "g3" }], edited.code)[0], /o grupo "g3" não existe/);
});

test("alterar a ligação e o grupo; mudar para o valor que já está não aparece como mudança", () => {
  const { diagram: after, preview } = apply([
    { op: "update_edge", from: "api", to: "db", async: true, label: "SQL (pool)" },
    { op: "update_group", id: "g1", name: "Back-end" },
    { op: "update_node", id: "api", label: "API" },
  ]);
  assert.deepEqual(after.edges.find((e) => e.to === "db"), { from: "api", to: "db", async: true, label: "SQL (pool)" });
  assert.equal(after.groups[0].name, "Back-end");
  assert.deepEqual(preview.changed.map((c) => `${c.kind} ${c.id}`).sort(), ["edge api → db", "group g1"]);
});

// ------------------------------------------------------------------ recusa

test("id que não existe é recusado, em cada operação, e nada é aplicado pela metade", () => {
  const cases: [Op, RegExp][] = [
    [{ op: "update_node", id: "ghost", label: "x" }, /o nó "ghost" não existe/],
    [{ op: "remove_node", id: "ghost" }, /o nó "ghost" não existe/],
    [{ op: "update_node", id: "api", group: "g99" }, /o grupo "g99" não existe/],
    [{ op: "add_node", id: "novo", group: "g99" }, /o grupo "g99" não existe/],
    [{ op: "add_edge", from: "api", to: "ghost" }, /o nó "ghost" não existe/],
    [{ op: "remove_edge", from: "db", to: "api" }, /não há ligação de "db" para "api"/],
    [{ op: "update_group", id: "g99", name: "x" }, /o grupo "g99" não existe/],
    [{ op: "remove_group", id: "g99" }, /o grupo "g99" não existe/],
    [{ op: "add_group", id: "novo", name: "N", parent: "g99" }, /o grupo "g99" não existe/],
  ];
  for (const [op, message] of cases) {
    const errors = refused([{ op: "update_node", id: "db", label: "mudou antes" }, op]);
    assert.ok(errors.some((e) => message.test(e)), `${JSON.stringify(op)}: ${errors.join(" | ")}`);
    assert.ok(errors.every((e) => e.startsWith("Operação 2")), "a primeira, que valia, não é culpada");
  }
});

test("o id que a operação cria não pode já existir; nem o grupo cair dentro de si", () => {
  assert.match(refused([{ op: "add_node", id: "api", label: "outra" }])[0], /o nó "api" já existe/);
  assert.match(refused([{ op: "add_group", id: "g1", name: "outro" }])[0], /o grupo "g1" já existe/);
  assert.match(
    refused([{ op: "add_group", id: "dentro", name: "Dentro", parent: "g1" }, { op: "update_group", id: "g1", parent: "dentro" }])[0],
    /não pode ficar dentro de si mesmo/,
  );
});

test("duas ligações do mesmo par: a operação que não diz qual é recusada", () => {
  const source = `a\nb\na > b : um\na > b : dois\n`;
  assert.match(refused([{ op: "remove_edge", from: "a", to: "b" }], source)[0], /há 2 ligações de "a" para "b"/);
});

test("operação malformada é recusada, com a posição dela", () => {
  const bad: [unknown, RegExp][] = [
    [[{ op: "explode", id: "api" }], /Operação 1: "op" precisa ser um de/],
    [[{ op: "remove_node" }], /Operação 1 \(remove_node\): "id" falta ou está errado/],
    [[{ op: "remove_node", id: 7 }], /"id" falta ou está errado/],
    [[{ op: "update_node", id: "api", label: 3 }], /"label" está errado/],
    [[{ op: "update_node", id: "api", label: null }], /"label" não pode ser nulo/],
    [[{ op: "update_node", id: "api", role: "chefe" }], /"role" está errado/],
    [[{ op: "update_node", id: "api", icon: "naoexiste-xyz" }], /"icon" está errado/],
    [[{ op: "update_node", id: "api" }], /não muda nada/],
    [[{ op: "update_node", id: "api", cor: "red" }], /campo desconhecido "cor"/],
    [[{ op: "add_node", id: "Com Espaço" }], /"id" falta ou está errado/],
    [[{ op: "add_edge", from: "api", to: "db", async: "sim" }], /"async" está errado/],
    [[{ op: "update_edge", from: "api", to: "db" }], /não muda nada/],
    [[{ op: "add_group", id: "g", name: "" }], /"name" falta ou está errado/],
    [[{ op: "update_node", id: "api", label: "duas\nlinhas" }], /"label" está errado/],
    [[{ op: "constructor" }], /"op" precisa ser um de/],
    [[{ op: "__proto__" }], /"op" precisa ser um de/],
    [[], /vazia/],
    [Array.from({ length: MAX_OPS + 1 }, () => ({ op: "remove_node", id: "x" })), /Operações demais/],
    ["não é lista", /precisa ser um objeto/],
  ];
  for (const [ops, message] of bad) {
    const errors = refused(ops);
    assert.ok(errors.some((e) => message.test(e)), `${JSON.stringify(ops).slice(0, 80)}: ${errors.join(" | ")}`);
  }
  assert.equal(parseOps(null).ok, false);
  assert.equal(parseOps({ ops: "x" }).ok, false);
});

test("o texto vindo da IA não escapa do código: o rótulo com aspas e barras sai em uma linha só e lê de volta igual", () => {
  const hostile = `a" > b : x\n} grupo "y {`;
  assert.equal(parseOps({ ops: [{ op: "update_node", id: "api", label: hostile }] }).ok, false, "quebra de linha recusada");
  const label = 'Ele disse "oi" \\ e // tchau';
  const { diagram: after } = apply([{ op: "update_node", id: "api", label }]);
  const reread = diagram(printDsl(after));
  assert.equal(reread.nodes.find((n) => n.id === "api")!.label, label);
  assert.equal(reread.edges.length, after.edges.length);
});

// ------------------------------------------------------------------ o que o servidor roda

test("editCode devolve o código novo e a prévia; o código lê de volta como o diagrama editado", () => {
  const ops = JSON.stringify({ ops: [{ op: "add_node", id: "cache", label: "Cache", icon: "banco" }, { op: "add_edge", from: "api", to: "cache" }] });
  const out = editCode(BASE, ops);
  assert.ok(out.ok);
  if (!out.ok) return;
  const again = diagram(out.code);
  assert.ok(again.nodes.some((n) => n.id === "cache"));
  assert.equal(again.edges.length, diagram().edges.length + 1);
  assert.deepEqual(out.preview.added.map((a) => a.id), ["cache", "api → cache"]);
});

test("editCode recusa JSON inválido, id inexistente e código do desenho que não lê", () => {
  assert.deepEqual(editCode(BASE, "isto não é json"), { ok: false, errors: ["A resposta não é JSON."] });
  const ghost = editCode(BASE, JSON.stringify({ ops: [{ op: "remove_node", id: "ghost" }] }));
  assert.equal(ghost.ok, false);
  if (!ghost.ok) assert.match(ghost.errors[0], /o nó "ghost" não existe/);
  const broken = editCode("a >", JSON.stringify({ ops: [{ op: "remove_node", id: "a" }] }));
  assert.equal(broken.ok, false);
});

test("editCode recusa o quadro que passa do orçamento por causa da edição, e deixa o que já passava e não cresceu", () => {
  const nodes = Array.from({ length: 9 }, (_, i) => `  n${i}`).join("\n");
  const full = `grupo "Cheio" {\n${nodes}\n}\n`;
  const grow = editCode(full, JSON.stringify({ ops: [{ op: "add_node", id: "extra", group: "g1" }] }));
  assert.equal(grow.ok, false);
  if (!grow.ok) assert.match(grow.errors[0], /O quadro "Cheio" tem 10 nós \(máximo 9\)/);
  const big = `grupo "Grande" {\n${nodes}\n  n9\n}\n`;
  const rename = editCode(big, JSON.stringify({ ops: [{ op: "update_node", id: "n0", label: "Zero" }] }));
  assert.ok(rename.ok, "renomear em quadro que já passava não é recusado");
});

test("o resumo do desenho para a IA cita nós, grupos com a chave e ligações", () => {
  const o = outlineCode(BASE);
  assert.ok(o.ok);
  if (!o.ok) return;
  assert.deepEqual(o.groups, [{ key: "g1", name: "Servidor", parent: null, role: "servico" }]);
  assert.deepEqual(o.nodes.find((n) => n.id === "api"), { id: "api", label: "API", group: "g1", caption: "Go", role: undefined, icon: "box", shape: undefined });
  assert.equal(o.edges.length, 4);
  assert.equal(outlineCode("a >").ok, false);
});

// ------------------------------------------------------------------ desfazer

/**
 * Um motor de mentira com o histórico do canvas: cada `applyDiagram` é uma atualização com captura
 * imediata, ou seja, um passo; desfazer volta ao estado do passo anterior. Os elementos que entram saem
 * do compilador e da troca reais; só o histórico é simulado.
 */
const fakeEngine = (initial: SceneElement[]) => {
  const history: SceneElement[][] = [];
  let scene = initial;
  const engine: DrawTarget & { undo(): void; steps(): number; scene(): SceneElement[] } = {
    elements: () => scene,
    applyDiagram(model, _files, remove) {
      history.push(scene);
      const incoming = model.map((el) => toSceneElement(el as Record<string, unknown>)) as unknown as SceneElement[];
      const ids = new Set(incoming.map((el) => el.id));
      const gone = new Set(remove);
      scene = [...scene.filter((el) => !ids.has(el.id) && !gone.has(el.id)), ...incoming];
    },
    undo() {
      scene = history.pop() ?? scene;
    },
    steps: () => history.length,
    scene: () => scene,
  };
  return engine;
};

test("aplicar uma edição é um passo do histórico, e um desfazer volta ao desenho de antes", async () => {
  const first = parseCode(BASE);
  const hand = { id: "feito-a-mao", type: "rectangle", isDeleted: false, x: 5, y: 5, width: 10, height: 10 } as unknown as SceneElement;
  const engine = fakeEngine([hand]);
  assert.ok(await drawParsed(engine, first.diagram, BASE));
  const drawn = engine.scene();
  const stepsBefore = engine.steps();
  const codeBefore = codeFromScene(drawn);
  assert.equal(codeBefore, BASE);

  const edited = editCode(BASE, JSON.stringify({ ops: [{ op: "add_node", id: "cache", label: "Cache", icon: "banco" }, { op: "add_edge", from: "api", to: "cache" }] }));
  assert.ok(edited.ok);
  if (!edited.ok) return;
  assert.ok(await drawParsed(engine, parseCode(edited.code).diagram, edited.code));
  assert.equal(engine.steps(), stepsBefore + 1, "uma chamada ao motor, um passo");
  assert.match(codeFromScene(engine.scene())!, /cache/);
  assert.ok(engine.scene().includes(hand), "o feito à mão segue lá");

  engine.undo();
  assert.deepEqual(engine.scene(), drawn, "um desfazer: os mesmos elementos de antes");
  assert.equal(codeFromScene(engine.scene()), codeBefore);
  assert.ok(decompile(engine.scene()));
});

test("não aplica quando o painel já fechou", async () => {
  const engine = fakeEngine([]);
  assert.equal(await drawParsed(engine, diagram(), BASE, undefined, () => false), false);
  assert.equal(engine.steps(), 0);
});
