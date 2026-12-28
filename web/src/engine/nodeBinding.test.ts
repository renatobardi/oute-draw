import assert from "node:assert/strict";
import { test } from "node:test";

import { heldBindings, restoreBindings, retargetToTiles } from "./nodeBinding.ts";

type Obj = Record<string, unknown>;

const tile = (id: string, type: string, x: number, y: number, bound: string[]): Obj => ({
  id: `dsl-n-${id}`, type, x, y, width: 120, height: 44, version: 1,
  customData: { dsl: { k: "node", id } },
  boundElements: bound.map((b) => ({ id: b, type: "arrow" })),
});
const part = (id: string, k: string, bound: string[], extra: Obj = {}): Obj => ({
  id: `dsl-n-${id}-${k === "nlabel" ? "label" : "caption"}`, type: "text", x: 30, y: 13, width: 60, height: 17, version: 1,
  customData: { dsl: { k, id } },
  boundElements: bound.map((b) => ({ id: b, type: "arrow" })),
  ...extra,
});
const arrow = (id: string, from: string, to: string, extra: Obj = {}): Obj => ({
  id, type: "arrow", x: 60, y: 44, width: 0, height: 64, version: 1, points: [[0, 0], [0, 64]],
  startBinding: { elementId: from, focus: 0, gap: 1 },
  endBinding: { elementId: to, focus: 0, gap: 1 },
  ...extra,
});

const scene = (shape: string) => [
  tile("a", "rectangle", 0, 0, ["e"]), part("a", "nlabel", []),
  tile("b", shape, 0, 108, ["e"]), part("b", "nlabel", []),
];

for (const shape of ["rectangle", "diamond", "ellipse"]) {
  test(`${shape}: a ponta presa ao nome volta para o quadrado e a lista de setas dos dois acompanha`, () => {
    const els = scene(shape);
    els.push(arrow("e", "dsl-n-a-label", "dsl-n-b-label"));
    els[1].boundElements = [{ id: "e", type: "arrow" }];
    els[3].boundElements = [{ id: "e", type: "arrow" }];
    const out = retargetToTiles(els as never)!;
    const by = new Map(out.elements.map((e) => [e.id, e as unknown as Obj]));
    assert.deepEqual(out.tiles.sort(), ["dsl-n-a", "dsl-n-b"]);
    const e = by.get("e")!;
    assert.deepEqual(e.startBinding, { elementId: "dsl-n-a", focus: 0, gap: 1 });
    assert.deepEqual(e.endBinding, { elementId: "dsl-n-b", focus: 0, gap: 1 });
    assert.deepEqual(by.get("dsl-n-a-label")!.boundElements, []);
    assert.deepEqual(by.get("dsl-n-b-label")!.boundElements, []);
    assert.deepEqual(by.get("dsl-n-a")!.boundElements, [{ id: "e", type: "arrow" }]);
    assert.deepEqual(by.get("dsl-n-b")!.boundElements, [{ id: "e", type: "arrow" }]);
    // Versão nova só no que mudou: é o que faz o desenho ser salvo e repassado.
    assert.equal(by.get("e")!.version, 2);
    assert.equal(by.get("dsl-n-b")!.version, 2);
  });
}

test("só uma ponta no nome: a outra e o resto ficam como estão, e a tile não ganha seta duas vezes", () => {
  const els = [...scene("rectangle"), arrow("e", "dsl-n-a", "dsl-n-b-label")];
  els[2].boundElements = [{ id: "e", type: "arrow" }];
  const out = retargetToTiles(els as never)!;
  const by = new Map(out.elements.map((x) => [x.id, x as unknown as Obj]));
  assert.deepEqual(by.get("e")!.startBinding, { elementId: "dsl-n-a", focus: 0, gap: 1 });
  assert.equal((by.get("e")!.endBinding as Obj).elementId, "dsl-n-b");
  assert.equal(by.get("dsl-n-a"), els[0], "o quadrado de origem não muda");
  assert.equal((by.get("dsl-n-b")!.boundElements as unknown[]).length, 1);
  assert.deepEqual(out.tiles, ["dsl-n-b"]);
});

test("legenda e ícone também voltam para o quadrado; texto de seta e texto solto, não", () => {
  const els = [
    ...scene("rectangle"),
    part("a", "ncaption", []),
    { id: "dsl-n-a-icon", type: "image", x: 0, y: 0, width: 24, height: 24, version: 1, customData: { dsl: { k: "icon", id: "a" } } },
    { id: "solto", type: "text", x: 0, y: 300, width: 10, height: 10, version: 1 },
    arrow("e1", "dsl-n-a-caption", "dsl-n-b"),
    arrow("e2", "dsl-n-a-icon", "solto"),
    arrow("e3", "dsl-n-a", "dsl-n-b", { startBinding: { elementId: "dsl-n-a", focus: 0, gap: 1 } }),
  ];
  const out = retargetToTiles(els as never)!;
  const by = new Map(out.elements.map((x) => [x.id, x as unknown as Obj]));
  assert.equal((by.get("e1")!.startBinding as Obj).elementId, "dsl-n-a");
  assert.equal((by.get("e2")!.startBinding as Obj).elementId, "dsl-n-a");
  assert.equal((by.get("e2")!.endBinding as Obj).elementId, "solto");
  assert.equal(by.get("e3"), els[els.length - 1]);
});

test("nada a corrigir devolve null: o nome com texto de seta (containerId) e o desenho sem código não mudam", () => {
  assert.equal(retargetToTiles(scene("diamond") as never), null);
  const label = part("a", "nlabel", [], { containerId: "e" });
  assert.equal(retargetToTiles([tile("a", "rectangle", 0, 0, ["e"]), label, arrow("e", "dsl-n-a-label", "dsl-n-a")] as never), null);
  assert.equal(retargetToTiles([{ id: "r", type: "rectangle", x: 0, y: 0, width: 5, height: 5 }, arrow("e", "r", "r")] as never), null);
});

test("elemento apagado não é alvo: nó apagado deixa a ligação como está", () => {
  const els = [{ ...tile("a", "rectangle", 0, 0, []), isDeleted: true }, part("a", "nlabel", ["e"]), arrow("e", "dsl-n-a-label", "dsl-n-a-label")];
  assert.equal(retargetToTiles(els as never), null);
});

test("seta em cotovelo: o ponto fixo passa a ser a fração do quadrado", () => {
  const els = [
    tile("a", "rectangle", 0, 0, []), part("a", "nlabel", ["e"]),
    arrow("e", "dsl-n-a-label", "dsl-n-a-label", { startBinding: { elementId: "dsl-n-a-label", focus: 0, gap: 1, fixedPoint: [0.5, 1] }, x: 60, y: 44, points: [[0, 0], [0, 64]], endBinding: null }),
  ];
  const out = retargetToTiles(els as never)!;
  const e = out.elements.find((x) => x.id === "e") as unknown as { startBinding: { elementId: string; fixedPoint: number[] } };
  assert.equal(e.startBinding.elementId, "dsl-n-a");
  assert.deepEqual(e.startBinding.fixedPoint, [0.5, 1]);
});

// O tempo vem do limite que o servidor já impõe: 50 000 elementos por desenho (`LIMITS.elements`). O pior caso é o desenho
// cheio, com todas as pontas presas ao nome. O teto tem folga para a máquina do CI e não fica no limite exato.
test("teto de tempo: 50 000 elementos com todas as pontas presas ao nome", () => {
  const nodes = 8_000;
  const els: Obj[] = [];
  for (let i = 0; i < nodes; i++) els.push(tile(`n${i}`, "rectangle", i * 10, 0, []), part(`n${i}`, "nlabel", []));
  for (let i = 0; els.length < 50_000; i++) els.push(arrow(`e${i}`, `dsl-n-n${i % nodes}-label`, `dsl-n-n${(i * 7 + 1) % nodes}-label`));
  assert.equal(els.length, 50_000);
  const started = performance.now();
  const out = retargetToTiles(els as never)!;
  const ms = performance.now() - started;
  assert.equal(out.tiles.length, nodes);
  assert.ok(ms < 3_000, `${ms.toFixed(0)} ms`);
  // O desenho já corrigido: a varredura que roda a cada mudança não acha nada e é mais curta ainda.
  const again = performance.now();
  assert.equal(retargetToTiles(out.elements as never), null);
  assert.ok(performance.now() - again < 1_500, `${(performance.now() - again).toFixed(0)} ms`);
});

// Quem escreve o desenho pode ser um convidado de edição: o `customData`, as ligações e os pontos chegam como vierem.
test("entrada hostil: dado fora do formato não derruba a varredura nem grava número inválido", () => {
  const junk: unknown[] = [null, 7, "x", [], {}, { dsl: null }, { dsl: "x" }, { dsl: { k: 1, id: {} } }, { dsl: { k: "nlabel" } }, { dsl: { k: "nlabel", id: ["a"] } }];
  const els: Obj[] = junk.map((customData, i) => ({ id: `j${i}`, type: i % 2 ? "text" : "rectangle", x: 0, y: 0, width: 1, height: 1, customData }));
  els.push(
    tile("a", "rectangle", 0, 0, []), part("a", "nlabel", ["h"]),
    { id: "h", type: "arrow", x: Number.NaN, y: 0, points: "ab", startBinding: { elementId: "dsl-n-a-label", fixedPoint: [0, 0] }, endBinding: { elementId: { toString: () => "dsl-n-a-label" } } },
    { id: "h2", type: "arrow", points: { length: Infinity }, startBinding: "dsl-n-a-label", endBinding: { elementId: null } },
    { id: "h3", type: "arrow", x: 0, y: 0, points: [["a"], null], startBinding: { elementId: "dsl-n-a-label", fixedPoint: [9, 9] }, endBinding: null },
  );
  const out = retargetToTiles(els as never)!;
  for (const id of ["h", "h3"]) {
    const a = out.elements.find((e) => e.id === id) as unknown as { startBinding: { elementId: string; fixedPoint: number[] } };
    assert.equal(a.startBinding.elementId, "dsl-n-a");
    assert.ok(a.startBinding.fixedPoint.every((v) => Number.isFinite(v) && v >= 0 && v <= 1), JSON.stringify(a.startBinding.fixedPoint));
  }
  assert.equal(retargetToTiles(els.slice(0, junk.length) as never), null);
});

test("conexão do código presa ao rótulo de uma conexão (#439): volta para o nó que o código diz; a feita à mão fica onde está", () => {
  const label = (k: string, bound: string[]): Obj => ({ id: `r-${k}`, type: k === "epill" ? "rectangle" : "text", x: 50, y: 60, width: 60, height: 20, version: 1, customData: { dsl: { k, edge: "e" } }, boundElements: bound.map((id) => ({ id, type: "arrow" })) });
  const code = { customData: { dsl: { k: "edge", i: 0, from: "a", to: "b" } } };
  for (const k of ["epill", "elabel"]) {
    const els = [...scene("rectangle"), label(k, ["e"]), arrow("e", "dsl-n-a", `r-${k}`, code)];
    const by = new Map(retargetToTiles(els as never)!.elements.map((x) => [x.id, x as unknown as Obj]));
    assert.equal((by.get("e")!.endBinding as Obj).elementId, "dsl-n-b");
    assert.equal((by.get("e")!.startBinding as Obj).elementId, "dsl-n-a");
    assert.deepEqual(by.get(`r-${k}`)!.boundElements, []);
    const back = [...scene("rectangle"), label(k, ["e"]), arrow("e", `r-${k}`, "dsl-n-b", code)];
    assert.equal((retargetToTiles(back as never)!.elements.find((x) => x.id === "e") as unknown as { startBinding: Obj }).startBinding.elementId, "dsl-n-a");
    assert.equal(retargetToTiles([...scene("rectangle"), label(k, ["e"]), arrow("e", "dsl-n-a", `r-${k}`)] as never), null);
  }
  // O nó que o código dizia já não existe: nada a corrigir.
  assert.equal(retargetToTiles([label("epill", ["e"]), arrow("e", "x", "r-epill", code)] as never), null);
});

test("setas do teclado (#538): o que a biblioteca solta ou troca volta, nas setas e nos quadrados", () => {
  const before = [...scene("rectangle"), arrow("e", "dsl-n-a", "dsl-n-b")];
  const all = { "dsl-n-a": true, "dsl-n-b": true, e: true } as const;
  const held = heldBindings(before as never, all);
  assert.deepEqual(held.map((h) => [h.arrow, h.end, h.binding.elementId]), [["e", "startBinding", "dsl-n-a"], ["e", "endBinding", "dsl-n-b"]]);
  // Depois do soltar da tecla: o início solto e o fim preso ao nome.
  const after = [
    { ...before[0], boundElements: [] },
    before[1],
    { ...before[2], boundElements: [] },
    { ...before[3], boundElements: [{ id: "e", type: "arrow" }] },
    { ...before[4], startBinding: null, endBinding: { elementId: "dsl-n-b-label", focus: 0.3, gap: 4 } },
  ];
  const by = new Map(restoreBindings(after as never, held)!.map((x) => [x.id, x as unknown as Obj]));
  assert.deepEqual(by.get("e")!.startBinding, { elementId: "dsl-n-a", focus: 0, gap: 1 });
  assert.deepEqual(by.get("e")!.endBinding, { elementId: "dsl-n-b", focus: 0, gap: 1 });
  assert.deepEqual(by.get("dsl-n-a")!.boundElements, [{ id: "e", type: "arrow" }]);
  assert.deepEqual(by.get("dsl-n-b")!.boundElements, [{ id: "e", type: "arrow" }]);
  assert.deepEqual(by.get("dsl-n-b-label")!.boundElements, []);
  assert.equal(by.get("e")!.version, 2);
  assert.equal(by.get("dsl-n-a-label"), after[1], "o que não muda é o mesmo objeto");
});

test("setas do teclado (#538): só se repõe o que andou junto, e nada quando o alvo não mudou", () => {
  const els = [...scene("rectangle"), arrow("e", "dsl-n-a", "dsl-n-b")];
  // Só a seta selecionada: levada para longe, ela se solta como antes. Só o nó: a seta não está no gesto.
  assert.deepEqual(heldBindings(els as never, { e: true }), []);
  assert.deepEqual(heldBindings(els as never, { "dsl-n-a": true, "dsl-n-b": true }), []);
  assert.deepEqual(heldBindings(els as never, { e: true, "dsl-n-b": true }).map((h) => h.end), ["endBinding"]);
  const held = heldBindings(els as never, { e: true, "dsl-n-a": true, "dsl-n-b": true });
  assert.equal(restoreBindings(els as never, held), null);
  // A seta ou o alvo apagado no meio do caminho: nada volta.
  const gone = els.map((x) => ({ ...x, isDeleted: true }));
  assert.equal(restoreBindings(gone as never, held), null);
  assert.equal(restoreBindings(els.slice(0, 4) as never, held), null);
});

test("setas do teclado (#538): teto de tempo com 20 mil setas num nó só, todas soltas pelo gesto", () => {
  const ids = Array.from({ length: 20_000 }, (_, i) => `e${i}`);
  const els = [tile("a", "rectangle", 0, 0, ids), tile("b", "rectangle", 0, 108, ids), ...ids.map((id) => arrow(id, "dsl-n-a", "dsl-n-b"))];
  const selected = Object.fromEntries(els.map((x) => [x.id as string, true]));
  const loose = els.map((x) => (x.type === "arrow" ? { ...x, startBinding: null, endBinding: null } : { ...x, boundElements: [] }));
  const t0 = performance.now();
  const out = restoreBindings(loose as never, heldBindings(els as never, selected))!;
  const ms = performance.now() - t0;
  console.log(`restoreBindings, 20 mil setas: ${ms.toFixed(0)} ms`);
  assert.equal(out[0].boundElements!.length, ids.length);
  assert.ok(ms < 2000, `${ms} ms`);
});

test("setas do teclado (#538): entrada hostil nas ligações não derruba a reposição", () => {
  const all = { "dsl-n-a": true, "dsl-n-b": true, e: true } as const;
  const good = [...scene("rectangle"), arrow("e", "dsl-n-a", "dsl-n-b")];
  const held = heldBindings(good as never, all);
  const loose = { ...good[4], startBinding: null, endBinding: null };
  for (const junk of [null, undefined, 7, "x", {}, [null, 1, "x", {}, { id: 3 }, { type: "arrow" }]]) {
    const els = [{ ...good[0], boundElements: junk }, good[1], { ...good[2], boundElements: junk }, good[3], loose];
    const out = restoreBindings(els as never, held)!;
    assert.deepEqual(out[0].boundElements, [{ id: "e", type: "arrow" }]);
    assert.deepEqual(out[2].boundElements, [{ id: "e", type: "arrow" }]);
  }
  // Ligação fora do formato, no desenho ou guardada, e ligação para elemento que não existe.
  for (const binding of [null, 7, "x", {}, { elementId: null }, { elementId: { toString: 1 } }, { elementId: "nada" }]) {
    const bad = [...scene("rectangle"), { ...good[4], startBinding: binding, endBinding: binding }];
    assert.deepEqual(heldBindings(bad as never, all), []);
    assert.equal(restoreBindings(good as never, [{ arrow: "e", end: "startBinding", binding: binding as never }]), null);
    const by = restoreBindings(bad as never, held)!;
    assert.equal((by[4].startBinding as { elementId: string }).elementId, "dsl-n-a");
    assert.equal((by[4].endBinding as { elementId: string }).elementId, "dsl-n-b");
  }
});
