import assert from "node:assert/strict";
import { test } from "node:test";

import { MAX_POINTS, bottomOf, edgePoint, hasCodeNode, liftAboveSheet, isNextKey, nextAllowed, nodeFrom, nodeOf, opensNameEditor, splitArrow, splitTarget, takenSides, type FlowItem } from "./flow.ts";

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

test("a seta curva ou de vários pontos vira duas retas de dois pontos: as pontas de A e de B ficam, o desvio do meio se perde (#403)", () => {
  // Curva de três pontos: sai de A, sobe a 80 e chega a B. O ponto do meio (150, -80) não está sob a forma solta.
  const curva: FlowItem = { ...seta, points: [[0, 0], [150, -80], [300, 0]], width: 300, height: 80, roundness: { type: 2 } };
  const n = box("n", 200, -80);
  // O alvo vem do traço inteiro, não só da reta entre as pontas: a forma sobre o ramo da curva a divide, a de baixo dela não.
  assert.equal(splitTarget(n, [a, b, curva, rotulo])?.id, "s");
  assert.equal(splitTarget(box("n", 200, 200), [a, b, curva, rotulo]), null);
  const out = splitArrow(curva, n, [a, b, curva, rotulo, n], "s2", 10);
  const [first, second] = [out.elements.find((e) => e.id === "s")!, out.elements.find((e) => e.id === "s2")!];
  // Cada metade é uma reta: dois pontos, o primeiro na origem da seta.
  assert.equal(first.points!.length, 2);
  assert.equal(second.points!.length, 2);
  assert.deepEqual(first.points![0], [0, 0]);
  assert.deepEqual(second.points![0], [0, 0]);
  // A primeira parte da ponta de A (100, 30) e a segunda termina na de B (400, 30); a curva do meio não sobrevive.
  assert.deepEqual([first.x, first.y], [100, 30]);
  const tip = [second.x + second.points![1][0], second.y + second.points![1][1]];
  assert.ok(Math.abs(tip[0] - 400) < 1e-6 && Math.abs(tip[1] - 30) < 1e-6, `ponta de B ${tip}`);
  const reaches = (half: FlowItem) => half.points!.some(([px, py]) => half.x + px === 250 && half.y + py === -50);
  assert.equal(reaches(first) || reaches(second), false);
  // O estilo de curva (roundness) acompanha as duas metades, e o rótulo continua preso à primeira.
  assert.deepEqual([first.roundness, second.roundness], [{ type: 2 }, { type: 2 }]);
  assert.equal(out.elements.find((e) => e.id === "rotulo")!.containerId, "s");
  // Seta de cinco pontos, a mesma coisa.
  const quebrada: FlowItem = { ...seta, points: [[0, 0], [50, -40], [150, 40], [250, -40], [300, 0]] };
  const dois = splitArrow(quebrada, n, [a, b, quebrada, rotulo, n], "s2", 10);
  assert.deepEqual(dois.elements.filter((e) => e.type === "arrow").map((e) => e.points!.length), [2, 2]);
});

test("o `+` de baixo de um nó com ícone fica abaixo do nome e da legenda, não sobre eles (#485)", () => {
  const dsl = (k: string, id: string) => ({ dsl: { k, id, group: null, order: 0, eff: "servico" } });
  const grupo = { groupIds: ["g-api"] };
  const tile = box("t", 0, 0, { width: 44, height: 44, customData: dsl("node", "api"), ...grupo });
  const nome = { id: "n", type: "text", x: 0, y: 50, width: 44, height: 17, customData: dsl("nlabel", "api"), ...grupo } as FlowItem;
  const legenda = { id: "c", type: "text", x: 0, y: 67, width: 44, height: 14, customData: dsl("ncaption", "api"), ...grupo } as FlowItem;
  const doBanco = { ...nome, id: "n2", y: 200, customData: dsl("nlabel", "banco"), groupIds: ["g-banco"] } as FlowItem;
  const homonimo = { ...nome, id: "n3", y: 300, groupIds: ["g-outro"] } as FlowItem;
  // o `+` de baixo fica a 22 px da borda: sobre o nome ele cobriria o texto, e o segundo clique do duplo clique o acionaria
  assert.equal(bottomOf(tile, [tile, nome]), 67);
  assert.equal(bottomOf(tile, [tile, nome, legenda]), 81);
  assert.equal(bottomOf(tile, [tile, nome, legenda, doBanco, homonimo]), 81, "nome de outro nó não conta");
  assert.equal(bottomOf(tile, [tile, nome, { ...legenda, isDeleted: true }]), 67);
  assert.equal(bottomOf(tile, [tile]), 44, "sem nome fora, a borda da forma");
  assert.equal(bottomOf(box("livre", 0, 0), [box("livre", 0, 0), nome]), 60, "forma feita à mão: a borda dela");
});

test("duplo clique no nome de um nó do código abre o editor do nome, e só nele (#485)", () => {
  const dsl = (k: string, id: string) => ({ dsl: { k, id, group: null, order: 0, eff: "servico" } });
  const texto = (k: string, extra: Partial<FlowItem> = {}) => ({ id: "n", type: "text", x: 0, y: 50, width: 44, height: 17, customData: dsl(k, "api"), ...extra }) as FlowItem;
  const open = { readOnly: false, dialogOpen: false, editingGroupId: "dsl-ng-api", editingText: false };
  assert.ok(opensNameEditor({ ...open, selected: [texto("nlabel")] }), "o nome, com o grupo aberto");
  assert.ok(opensNameEditor({ ...open, selected: [texto("ncaption")] }), "a legenda também");
  assert.ok(!opensNameEditor({ ...open, editingGroupId: null, selected: [texto("nlabel")] }), "com o grupo fechado a biblioteca ainda não entrou nele");
  assert.ok(!opensNameEditor({ ...open, editingText: true, selected: [texto("nlabel")] }), "editor já aberto pelo segundo duplo clique");
  assert.ok(!opensNameEditor({ ...open, readOnly: true, selected: [texto("nlabel")] }), "só leitura");
  assert.ok(!opensNameEditor({ ...open, dialogOpen: true, selected: [texto("nlabel")] }), "janela aberta");
  assert.ok(!opensNameEditor({ ...open, selected: [texto("nlabel", { locked: true })] }), "texto travado");
  assert.ok(!opensNameEditor({ ...open, selected: [texto("nlabel", { containerId: "t" })] }), "texto preso a uma forma é da biblioteca");
  assert.ok(!opensNameEditor({ ...open, selected: [texto("elabel")] }), "rótulo de seta não é nome de nó");
  assert.ok(!opensNameEditor({ ...open, selected: [{ ...texto("nlabel"), type: "image" }] }), "o ícone não é texto");
  assert.ok(!opensNameEditor({ ...open, selected: [texto("nlabel"), texto("ncaption", { id: "c" })] }), "mais de um selecionado");
  assert.ok(!opensNameEditor({ ...open, selected: [] }), "nada selecionado");
  assert.ok(!opensNameEditor({ ...open, selected: [{ ...texto("nlabel"), customData: undefined }] }), "texto feito à mão");
});

test("a folha de baixo não cobre o nome: sobe o desenho só o que falta (#485)", () => {
  assert.equal(liftAboveSheet(500, 380), 136, "nome sob a folha: sobe até 16 px acima dela");
  assert.equal(liftAboveSheet(300, 380), 0, "já à mostra");
  assert.equal(liftAboveSheet(364, 380), 0, "no limite da folga");
  assert.equal(liftAboveSheet(364.5, 380), 1, "arredonda para cima");
  assert.equal(liftAboveSheet(500, null), 0, "sem folha (acima de 760 px)");
});

test("a janela sem toque da folha vale só com um nó do código selecionado (#485)", () => {
  const dsl = (k: string) => ({ customData: { dsl: { k, id: "api" } } });
  assert.ok(hasCodeNode([dsl("node")]) && hasCodeNode([dsl("nlabel")]) && hasCodeNode([dsl("ncaption")]));
  assert.ok(!hasCodeNode([dsl("elabel")]), "rótulo de seta");
  assert.ok(!hasCodeNode([{}]), "elemento feito à mão");
  assert.ok(!hasCodeNode([{ customData: { dsl: { k: "node" } } }]), "sem id");
  assert.ok(!hasCodeNode([]));
});
