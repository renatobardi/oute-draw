import assert from "node:assert/strict";
import { test } from "node:test";

import { MAX_POINTS, edgePoint, isNextKey, nextAllowed, nodeFrom, nodeOf, splitArrow, splitTarget, takenSides, type FlowItem } from "./flow.ts";

const box = (id: string, x: number, y: number, extra: Partial<FlowItem> = {}): FlowItem => ({ id, type: "rectangle", x, y, width: 100, height: 60, boundElements: null, ...extra });

// A (0,0) -> B (400,0): a seta sai da borda direita de A e chega à esquerda de B, a 30 de altura.
const a = box("a", 0, 0, { boundElements: [{ id: "s", type: "arrow" }] });
const b = box("b", 400, 0, { boundElements: [{ id: "s", type: "arrow" }, { id: "rotulo", type: "text" }] });
const seta: FlowItem = {
  id: "s",
  type: "arrow",
  x: 100,
  y: 30,
  width: 300,
  height: 0,
  points: [[0, 0], [300, 0]],
  startBinding: { elementId: "a", focus: 0, gap: 1 },
  endBinding: { elementId: "b", focus: 0, gap: 1 },
  startArrowhead: "bar",
  endArrowhead: "triangle",
  strokeStyle: "dashed",
  strokeColor: "#ff0000",
  boundElements: [{ id: "rotulo", type: "text" }],
  version: 3,
};
const rotulo: FlowItem = { id: "rotulo", type: "text", x: 240, y: 20, width: 20, height: 20, containerId: "s" };
const scene = [a, b, seta, rotulo];

test("a forma solta no meio da seta a divide; fora dela, não", () => {
  assert.equal(splitTarget(box("n", 200, 0), scene)?.id, "s");
  assert.equal(splitTarget(box("n", 200, 200), scene), null);
  // Roçar a borda da forma não conta: só o miolo.
  assert.equal(splitTarget(box("n", 200, 51), scene), null);
});

test("a seta que já sai ou chega à forma, a solta e a de forma apagada não são divididas", () => {
  assert.equal(splitTarget(a, scene), null);
  assert.equal(splitTarget(box("n", 200, 0), [a, b, { ...seta, startBinding: null }, rotulo]), null);
  assert.equal(splitTarget(box("n", 200, 0), [{ ...a, isDeleted: true }, b, seta, rotulo]), null);
  assert.equal(splitTarget(box("n", 200, 0), [a, b, { ...seta, isDeleted: true }, rotulo]), null);
  assert.equal(splitTarget({ ...box("t", 200, 0), type: "text" }, scene), null);
});

test("com duas setas sob a forma, vale a mais perto do centro", () => {
  const longe = { ...seta, id: "longe", y: 50, startBinding: { elementId: "a" }, endBinding: { elementId: "b" } };
  assert.equal(splitTarget(box("n", 200, 0), [a, b, longe, seta])?.id, "s");
});

test("dividir mantém estilo e pontas nas duas metades e o rótulo fica na seta de A", () => {
  const n = box("n", 200, 100);
  const out = splitArrow(seta, n, [...scene, n], "s2", 10);
  const by = (id: string) => out.elements.find((el) => el.id === id)!;
  const [first, second] = [by("s"), by("s2")];
  assert.deepEqual([first.startBinding?.elementId, first.endBinding?.elementId], ["a", "n"]);
  assert.deepEqual([second.startBinding?.elementId, second.endBinding?.elementId], ["n", "b"]);
  for (const half of [first, second]) {
    assert.equal(half.startArrowhead, "bar");
    assert.equal(half.endArrowhead, "triangle");
    assert.equal(half.strokeStyle, "dashed");
    assert.equal(half.strokeColor, "#ff0000");
  }
  // O rótulo continua preso à seta original, que agora vai de A à forma; a nova começa sem rótulo.
  assert.equal(by("rotulo").containerId, "s");
  assert.deepEqual(first.boundElements, [{ id: "rotulo", type: "text" }]);
  assert.equal(second.boundElements, null);
  assert.deepEqual(by("n").boundElements, [{ id: "s", type: "arrow" }, { id: "s2", type: "arrow" }]);
  assert.deepEqual(by("b").boundElements, [{ id: "s2", type: "arrow" }, { id: "rotulo", type: "text" }]);
  // As pontas novas tocam o contorno da forma (100 x 60 em (200, 100)), do lado de onde a seta vem e para onde vai.
  const end = (a: FlowItem) => [a.x + a.points!.at(-1)![0], a.y + a.points!.at(-1)![1]];
  const onEdge = ([x, y]: number[]) => (x === 200 || x === 300) !== (y === 100 || y === 160) || ((x === 200 || x === 300) && (y === 100 || y === 160));
  assert.ok(onEdge(end(first)) && end(first)[0] >= 200 && end(first)[0] <= 300 && end(first)[1] >= 100 && end(first)[1] <= 160, `fim da primeira ${end(first)}`);
  assert.ok(onEdge([second.x, second.y]) && second.x >= 200 && second.x <= 300 && second.y >= 100 && second.y <= 160, `começo da segunda ${[second.x, second.y]}`);
  assert.deepEqual(end(second), [400, 30]);
  // Largura e altura acompanham os pontos novos, não os da seta original (300 x 0).
  for (const half of [first, second]) {
    const xs = half.points!.map((q) => q[0]), ys = half.points!.map((q) => q[1]);
    assert.equal(half.width, Math.max(...xs) - Math.min(...xs));
    assert.equal(half.height, Math.max(...ys) - Math.min(...ys));
  }
  assert.notEqual(first.width, seta.width);
  // A ordem: a nova seta vem logo depois da original; nada some.
  assert.deepEqual(out.elements.map((el) => el.id), ["a", "b", "s", "s2", "rotulo", "n"]);
});

test("o contorno de elipse e losango: a ponta toca a forma, não o centro", () => {
  const ellipse = { ...box("e", 0, 0), type: "ellipse" };
  const diamond = { ...box("d", 0, 0), type: "diamond" };
  const [ex] = edgePoint(ellipse, [-100, 30]);
  assert.ok(Math.abs(ex) < 1e-9, `elipse ${ex}`);
  assert.deepEqual(edgePoint(diamond, [-100, 30]), [0, 30]);
  assert.deepEqual(edgePoint(box("r", 0, 0), [-100, 30]), [0, 30]);
});

test("a seta de cotovelo também é dividida, com a ponta presa no lado da forma que olha para a outra ponta", () => {
  const cotovelo = { ...seta, elbowed: true };
  assert.equal(splitTarget(box("n", 200, 0), [a, b, cotovelo, rotulo])?.id, "s");
  const out = splitArrow(cotovelo, box("n", 200, 0), [a, b, cotovelo, rotulo, box("n", 200, 0)], "s2", 10);
  const [first, second] = [out.elements.find((e) => e.id === "s")!, out.elements.find((e) => e.id === "s2")!];
  assert.deepEqual((first.endBinding as { fixedPoint: number[] }).fixedPoint, [-0.0428, 0.5001]);
  assert.deepEqual((second.startBinding as { fixedPoint: number[] }).fixedPoint, [1.0428, 0.5001]);
  assert.deepEqual(out.rebind, ["n"]);
  assert.deepEqual(splitArrow(seta, box("n", 200, 100), [a, b, seta, box("n", 200, 100)], "s2", 10).rebind, []);
});

test("não muda o que recebe", () => {
  const before = JSON.stringify(scene);
  splitArrow(seta, box("n", 200, 100), scene, "s2", 10);
  assert.equal(JSON.stringify(scene), before);
});

test("o atalho é Ctrl/Cmd + seta, sem Shift nem Alt", () => {
  const key = (k: string, over = {}) => ({ key: k, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, ...over });
  assert.ok(isNextKey(key("ArrowRight", { ctrlKey: true }), false));
  assert.ok(isNextKey(key("ArrowLeft", { metaKey: true }), true));
  assert.ok(!isNextKey(key("ArrowRight", { metaKey: true }), false));
  assert.ok(!isNextKey(key("ArrowRight", { ctrlKey: true, shiftKey: true }), false));
  assert.ok(!isNextKey(key("ArrowRight", { ctrlKey: true, altKey: true }), false));
  assert.ok(!isNextKey(key("a", { ctrlKey: true }), false));
});

test("quem só lê, uma janela aberta, nada ou muita coisa selecionada: o atalho não vale", () => {
  const ok = { readOnly: false, dialogOpen: false, selected: [a] };
  assert.ok(nextAllowed(ok));
  assert.ok(!nextAllowed({ ...ok, readOnly: true }));
  assert.ok(!nextAllowed({ ...ok, dialogOpen: true }));
  assert.ok(!nextAllowed({ ...ok, selected: [] }));
  assert.ok(!nextAllowed({ ...ok, selected: [a, b] }));
  assert.ok(!nextAllowed({ ...ok, selected: [seta] }));
});

test("nó novo de um nó do código entra no código com id novo, no mesmo grupo e papel", () => {
  const dsl = (id: string, order: number) => ({ dsl: { k: "node", id, group: "rede", order, eff: "servico", declared: "dados", icon: "x", doc: { source: "..." } } });
  const code = [box("t1", 0, 0, { customData: dsl("api", 0) }), box("t2", 0, 0, { customData: dsl("no_2", 1) })];
  const made = nodeFrom(code[0], code)!;
  assert.deepEqual(made.dsl, { k: "node", id: "no_3", group: "rede", order: 2, eff: "servico", declared: "dados" });
  // Sem ícone nem documento: esses ficam com o nó original.
  assert.ok(!("icon" in (made.dsl as object)) && !("doc" in (made.dsl as object)));
  assert.equal(nodeFrom(box("livre", 0, 0), code), undefined);
});

test("o `+` some do lado onde já chega ou sai uma seta", () => {
  assert.deepEqual(takenSides(a, scene), ["right"]);
  assert.deepEqual(takenSides(b, scene), ["left"]);
  assert.deepEqual(takenSides(box("solta", 0, 300), scene), []);
  assert.deepEqual(takenSides(a, [a, b, { ...seta, isDeleted: true }]), []);
});

test("o nó do código se seleciona com as partes dele e ainda é um nó; outra mistura, não", () => {
  const dsl = (k: string, id: string) => ({ dsl: { k, id, group: null, order: 0, eff: "servico" } });
  const tile = box("t", 0, 0, { customData: dsl("node", "api") });
  const nome = { id: "n", type: "text", x: 0, y: 0, width: 10, height: 10, customData: dsl("nlabel", "api") } as FlowItem;
  const icone = { id: "i", type: "image", x: 0, y: 0, width: 10, height: 10, customData: dsl("icon", "api") } as FlowItem;
  const outro = { ...nome, id: "o", customData: dsl("nlabel", "banco") } as FlowItem;
  assert.equal(nodeOf([tile, nome, icone])?.id, "t");
  assert.equal(nodeOf([tile])?.id, "t");
  assert.equal(nodeOf([tile, outro]), null);
  assert.equal(nodeOf([tile, box("livre", 0, 0)]), null);
  assert.equal(nodeOf([nome, icone]), null);
  assert.equal(nodeOf([a, b]), null);
  assert.ok(nextAllowed({ readOnly: false, dialogOpen: false, selected: [tile, nome] }));
  assert.ok(!nextAllowed({ readOnly: true, dialogOpen: false, selected: [tile, nome] }));
});

test("teto de tempo: o maior desenho que o servidor aceita e a seta de pior caso não travam o arrasto", () => {
  // `docs/limites.md`: 16 MiB de `content` são cerca de 24.000 elementos. O pior caso para a divisão é o desenho cheio de setas presas
  // e uma seta com milhões de pontos (a seta hostil de quem edita). `splitTarget` roda a cada passo do arrasto.
  const nodes = Array.from({ length: 12_000 }, (_, i) => box(`n${i}`, (i % 100) * 200, Math.floor(i / 100) * 120));
  const arrows: FlowItem[] = nodes.slice(1).map((n, i) => ({ ...seta, id: `a${i}`, x: nodes[i].x + 100, y: nodes[i].y + 30, startBinding: { elementId: nodes[i].id }, endBinding: { elementId: n.id } }));
  const hostil: FlowItem = { ...seta, id: "hostil", startBinding: { elementId: "n0" }, endBinding: { elementId: "n1" }, points: Array.from({ length: 1_500_000 }, (_, i) => [i % 1000, Math.floor(i / 1000)] as [number, number]) };
  const big = [...nodes, ...arrows, hostil];
  const moved = box("solta", 5_000, 5_000);
  const start = performance.now();
  for (let i = 0; i < 5; i++) splitTarget(moved, big);
  const each = (performance.now() - start) / 5;
  // O teto é o quadro de 16 ms do arrasto com folga larga para a máquina do CI.
  assert.ok(each < 250, `cada passo levou ${each.toFixed(0)} ms`);
  // A seta de milhões de pontos não é alvo; uma de até o limite de pontos, no meio do caminho, é.
  assert.equal(splitTarget(box("alvo", 0, 0), [box("n0", 0, 0), box("n1", 400, 0), { ...hostil, x: 0, y: 30 }]), null);
  const longa = { ...hostil, id: "longa", x: 0, y: 30, points: Array.from({ length: MAX_POINTS }, (_, i) => [i * 2, 0] as [number, number]) };
  assert.equal(splitTarget(box("alvo", 100, 0), [box("n0", -200, 0), box("n1", 400, 0), longa])?.id, "longa");
  console.log(`  splitTarget: ${each.toFixed(0)} ms por passo com ${big.length} elementos e uma seta de 1.500.000 pontos`);
});
