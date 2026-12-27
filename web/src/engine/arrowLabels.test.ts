import assert from "node:assert/strict";
import { test } from "node:test";

import { followArrowLabels } from "./arrowLabels.ts";

const arrow = (over = {}) => ({ id: "seta", type: "arrow", x: 100, y: 100, width: 200, height: 0, version: 1, points: [[0, 0], [200, 0]], ...over });
const label = (over = {}) => ({ id: "rotulo", type: "text", containerId: "seta", x: 180, y: 90, width: 40, height: 20, version: 1, ...over });
const behind = (l: ReturnType<typeof followArrowLabels>, ...els: unknown[]) => [...l.behind(els)];

test("a seta que andou com a forma leva o rótulo para o novo meio", () => {
  const l = followArrowLabels();
  assert.deepEqual(behind(l, arrow(), label()), []);
  assert.deepEqual(behind(l, arrow({ version: 2, y: 240, points: [[0, 0], [200, -140]] }), label()), [["rotulo", { x: 180, y: 160 }]]);
});

test("abrir um desenho com o rótulo fora do lugar não muda o desenho", () => {
  const l = followArrowLabels();
  assert.deepEqual(behind(l, arrow(), label({ y: 300 })), []);
  assert.deepEqual(behind(l, arrow(), label({ y: 300 })), []);
});

test("o rótulo que já andou, como num grupo, fica como está", () => {
  const l = followArrowLabels();
  behind(l, arrow(), label());
  assert.deepEqual(behind(l, arrow({ version: 2, x: 160, y: 160 }), label({ version: 2, x: 240, y: 150 })), []);
});

test("o que outra pessoa mudou não é mudado de novo aqui", () => {
  const l = followArrowLabels();
  behind(l, arrow(), label());
  const moved = arrow({ version: 2, y: 240 });
  l.accept([moved]);
  assert.deepEqual(behind(l, moved, label()), []);
  // Depois, mudada aqui, volta a valer.
  assert.deepEqual(behind(l, arrow({ version: 3, y: 300 }), label()), [["rotulo", { x: 180, y: 290 }]]);
});

test("desfazer que devolve só o rótulo antigo é acertado", () => {
  const l = followArrowLabels();
  behind(l, arrow(), label());
  const moved = arrow({ version: 2, y: 240 });
  behind(l, moved, label());
  assert.deepEqual(behind(l, moved, label({ version: 2, y: 230 })), []);
  assert.deepEqual(behind(l, moved, label({ version: 3, y: 90 })), [["rotulo", { x: 180, y: 230 }]]);
});

test("na curva de quatro pontos e na seta girada, o rótulo acompanha o quanto o meio andou", () => {
  for (const over of [{ roundness: { type: 2 }, points: [[0, 0], [50, 40], [150, 40], [200, 0]] }, { angle: 0.5 }]) {
    const l = followArrowLabels();
    behind(l, arrow(over), label({ x: 183, y: 130 }));
    assert.deepEqual(behind(l, arrow({ ...over, version: 2, x: 110, y: 130 }), label({ x: 183, y: 130 })), [["rotulo", { x: 193, y: 160 }]]);
  }
});

test("texto solto, texto numa forma, rótulo apagado e seta apagada ficam de fora", () => {
  const l = followArrowLabels();
  const rest = [label({ id: "solto", containerId: null }), label({ id: "caixa", containerId: "forma" }), { ...arrow(), id: "forma", type: "rectangle" }];
  behind(l, arrow(), label(), ...rest);
  assert.deepEqual(behind(l, arrow({ version: 2, y: 240, isDeleted: true }), label(), ...rest), []);
  assert.deepEqual(behind(l, arrow({ version: 3, y: 240 }), label({ isDeleted: true }), ...rest), []);
});

// O rótulo de uma seta feita pelo código: a pílula e o texto soltos, sem `containerId`, ligados à seta por `customData.dsl.edge`.
const vertical = (over = {}) => ({ id: "e", type: "arrow", x: 100, y: 0, width: 0, height: 100, version: 1, points: [[0, 0], [0, 100]], ...over });
const part = (kind: "epill" | "elabel", over = {}) => ({ id: kind, type: kind === "epill" ? "rectangle" : "text", x: 124 - 20, y: 40, width: 40, height: 20, version: 1, customData: { dsl: { k: kind, edge: "e" } }, ...over });
const pair = (...over: object[]) => [part("epill", ...over), part("elabel", ...over)];

test("a pílula e o texto do código andam com a seta e ficam do mesmo lado, à mesma distância do traço", () => {
  const l = followArrowLabels();
  assert.deepEqual(behind(l, vertical(), ...pair()), []);
  // A ponta de cima anda 200 para o lado: o traço fica na diagonal, e o rótulo continua a 24 do traço, no mesmo lado.
  const slanted = vertical({ version: 2, x: 300, points: [[0, 0], [-200, 100]] });
  const moves = new Map(l.behind([slanted, ...pair()]));
  assert.deepEqual([...moves.keys()].sort(), ["elabel", "epill"]);
  const [px, py] = [(moves.get("epill")!.x + 20), (moves.get("epill")!.y + 10)];
  const [dx, dy] = [-200, 100];
  const side = Math.abs((px - 300) * dy - (py - 0) * dx) / Math.hypot(dx, dy);
  assert.ok(Math.abs(side - 24) < 0.01, `a ${side} do traço`);
  assert.deepEqual(moves.get("epill"), moves.get("elabel"));
});

test("a peça do código que também andou (grupo, desfazer) fica como está, e abrir o desenho não muda nada", () => {
  const l = followArrowLabels();
  assert.deepEqual(behind(l, vertical(), ...pair({ y: 300 })), []);
  assert.deepEqual(behind(l, vertical({ version: 2, x: 160 }), ...pair({ version: 2, x: 190, y: 300 })), []);
});

test("rótulo do código de seta apagada, ou que outra pessoa moveu, não é mexido", () => {
  const l = followArrowLabels();
  behind(l, vertical(), ...pair());
  const moved = vertical({ version: 2, x: 300 });
  l.accept([moved]);
  assert.deepEqual(behind(l, moved, ...pair()), []);
  assert.deepEqual(behind(l, vertical({ version: 3, x: 400, isDeleted: true }), ...pair()), []);
});

test("hostil: aresta que não existe, ponto único e medida estranha não derrubam nem criam posição inválida", () => {
  const l = followArrowLabels();
  const odd = (over = {}) => vertical({ points: [[0, 0]], ...over });
  const orphan = part("elabel", { id: "orfa", customData: { dsl: { k: "elabel", edge: "nenhuma" } } });
  behind(l, odd(), orphan, ...pair());
  const out = new Map(l.behind([odd({ version: 2, x: 140 }), orphan, ...pair()]));
  assert.ok(!out.has("orfa"));
  for (const p of out.values()) assert.ok(Number.isFinite(p.x) && Number.isFinite(p.y));
});

test("a seta que só se ajusta por menos de 1 px não leva a pílula, e o que andou aos poucos soma", () => {
  const l = followArrowLabels();
  behind(l, vertical(), ...pair());
  assert.deepEqual(behind(l, vertical({ version: 2, x: 100.7 }), ...pair()), []);
  const out = new Map(l.behind([vertical({ version: 3, x: 102 }), ...pair()]));
  assert.deepEqual(out.get("epill"), { x: 106, y: 40 });
});

test("teto: 20 mil setas com rótulo do código e 20 mil com rótulo preso, todas andando, acertadas em menos de 3 s", () => {
  const n = 20000;
  const build = (version: number, dx: number) => {
    const out: unknown[] = [];
    for (let i = 0; i < n; i++) {
      out.push(vertical({ id: `e${i}`, version, x: 100 + dx }));
      out.push(part("epill", { id: `p${i}`, customData: { dsl: { k: "epill", edge: `e${i}` } } }));
      out.push(part("elabel", { id: `t${i}`, customData: { dsl: { k: "elabel", edge: `e${i}` } } }));
      out.push(arrow({ id: `s${i}`, version, x: 100 + dx }));
      out.push(label({ id: `r${i}`, containerId: `s${i}` }));
    }
    return out;
  };
  const l = followArrowLabels();
  l.behind(build(1, 0));
  const t0 = performance.now();
  const moves = l.behind(build(2, 150));
  const ms = performance.now() - t0;
  assert.equal(moves.size, n * 3);
  assert.ok(ms < 3000, `${ms.toFixed(0)} ms`);
  console.log(`# arrowLabels teto: ${(n * 5).toLocaleString("en")} elementos em ${ms.toFixed(0)} ms`);
});

test("hostil: seta com points vazio ou com NaN ou Infinity não derruba e não leva a pílula a posição inválida", () => {
  for (const bad of [[], [[0, 0], [Number.NaN, 100]], [[0, 0], [0, Number.POSITIVE_INFINITY]]]) {
    const l = followArrowLabels();
    behind(l, vertical(), ...pair());
    const out = new Map(l.behind([vertical({ version: 2, x: 300, points: bad }), ...pair()]));
    assert.equal(out.size, 0);
    // Voltando ao normal, a peça é acertada só com valores finitos.
    const back = new Map(l.behind([vertical({ version: 3, x: 300 }), ...pair()]));
    for (const p of back.values()) assert.ok(Number.isFinite(p.x) && Number.isFinite(p.y));
  }
  const l = followArrowLabels();
  behind(l, vertical(), ...pair());
  assert.equal(new Map(l.behind([vertical({ version: 2, x: Number.NaN }), ...pair()])).size, 0);
});
