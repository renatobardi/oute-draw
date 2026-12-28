// A ordem do fluxo animado (#385). Os casos são os mesmos do servidor (`internal/render/motion_test.go`).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { arrowPoints, flowOrder, MAX_ARROWS, MAX_POINTS, pulseOrder, tooMuch, type FlowElement, type Order } from "./order.ts";

interface Case {
  name: string;
  elements: FlowElement[];
  steps: Record<string, number>;
  pulses: { from: string; steps: Record<string, number> }[];
}

const cases = JSON.parse(readFileSync(new URL("../../../internal/render/testdata/ordem-do-fluxo.json", import.meta.url), "utf8")) as Case[];
const stepsOf = (o: Order) => Object.fromEntries(o.legs.map((l) => [l.arrow.id, l.step]).sort());
const sorted = (o: Record<string, number>) => Object.fromEntries(Object.entries(o).sort());

for (const c of cases) {
  test(`ordem: ${c.name}`, () => {
    const order = flowOrder(c.elements);
    assert.deepEqual(stepsOf(order), sorted(c.steps));
    assert.equal(order.steps, Math.max(-1, ...Object.values(c.steps)) + 1);
    for (const p of c.pulses) {
      const pulse = pulseOrder(c.elements, p.from);
      assert.deepEqual(stepsOf(pulse), sorted(p.steps), `pulso de ${p.from}`);
      assert.equal(new Set(pulse.legs.map((l) => l.arrow.id)).size, pulse.legs.length, "nenhuma seta corre duas vezes");
    }
  });
}

test("a seta de ponta só no começo, e a de duas pontas no pulso ao contrário, correm da última para a primeira", () => {
  const hand = cases.find((c) => c.name.startsWith("à mão"))!;
  assert.equal(flowOrder(hand.elements).legs.find((l) => l.arrow.id === "ba")!.back, true);
  const both = cases.find((c) => c.name.startsWith("ponta nos dois lados"))!;
  assert.equal(pulseOrder(both.elements, "B").legs.find((l) => l.arrow.id === "ab")!.back, true);
  assert.equal(pulseOrder(both.elements, "A").legs.find((l) => l.arrow.id === "ab")!.back, false);
});

test("elemento apagado não corre nem liga", () => {
  const c = cases[0];
  const gone = c.elements.map((el) => (el.id === "ab" ? { ...el, isDeleted: true } : el));
  assert.equal("ab" in stepsOf(flowOrder(gone)), false);
  assert.deepEqual(stepsOf(pulseOrder(gone, "B")), { bd: 0, de: 1 });
});

test("a conta não muda os elementos", () => {
  const freeze = (v: unknown): unknown => {
    if (typeof v === "object" && v !== null) Object.values(Object.freeze(v)).forEach(freeze);
    return v;
  };
  for (const c of structuredClone(cases)) {
    freeze(c.elements);
    flowOrder(c.elements);
    pulseOrder(c.elements, c.elements[0].id);
  }
});

/** Grafos de pior caso: o caminho mais longo, um ciclo em cada nó, e todas as setas entre poucos nós. */
const graph = (kind: string, arrows: number, points: number): FlowElement[] =>
  Array.from({ length: arrows }, (_, i) => {
    const [from, to] = kind === "ciclos" ? [(i >> 1) + (i % 2), (i >> 1) + 1 - (i % 2)] : kind === "malha" ? [i % 31, (i * 17) % 37] : [i, kind === "ciclo" ? (i + 1) % arrows : i + 1];
    return {
      id: `e${i}`, type: "arrow", x: i, y: 0, width: 9, height: 9, endArrowhead: "triangle",
      startBinding: { elementId: `n${from}` }, endBinding: { elementId: `n${to}` },
      points: Array.from({ length: points }, (_, p) => [p * 7, p * 3]),
    };
  });

test("no maior desenho que anima, a conta cabe num quadro folgado", () => {
  for (const kind of ["corrente", "ciclo", "ciclos", "malha"]) {
    const arrows = graph(kind, MAX_ARROWS, MAX_POINTS / MAX_ARROWS);
    const shapes = Array.from({ length: 30_000 }, (_, i) => ({ id: `n${i}`, type: "rectangle", x: 0, y: 0, width: 9, height: 9, customData: { dsl: { k: "node", id: `no${i}` } } }));
    const scene = [...shapes, ...arrows];
    assert.equal(tooMuch(scene), false);
    const start = performance.now();
    const whole = flowOrder(scene);
    const pulse = pulseOrder(scene, "n0");
    const took = performance.now() - start;
    assert.equal(whole.legs.length, MAX_ARROWS);
    assert.ok(pulse.legs.length > 0 && pulse.legs.length <= MAX_ARROWS);
    // Medido: dezenas de ms. O teto pega uma conta que cresça com o quadrado, não uma máquina lenta.
    assert.ok(took < 1500, `${kind}: ${took.toFixed(0)} ms`);
  }
  assert.equal(tooMuch(graph("corrente", MAX_ARROWS + 1, 2)), true);
  assert.equal(tooMuch(graph("corrente", 2, MAX_POINTS / 2 + 1)), true);
});

test("ponto fora do formato deixa a seta de fora, sem erro", () => {
  const arrow = (points: unknown, extra = {}) => ({ id: "s", type: "arrow", x: 0, y: 0, width: 1, height: 1, points, ...extra }) as FlowElement;
  for (const points of [undefined, null, "x", 7, [], [[0, 0]], [[0, 0], [NaN, 1]], [[0, 0], ["9", 1]], [[0, 0], [Infinity, 1]], [[0, 0], [1e300, 1]], [null, [1]], [[1, 1], [1, 1]]]) {
    assert.equal(arrowPoints(arrow(points)), null, JSON.stringify(points));
  }
  assert.equal(arrowPoints(arrow([[0, 0], [1, 1]], { x: "0" })), null);
  assert.deepEqual(arrowPoints(arrow([[0, 0], [1, 2, 3], null])), [[0, 0], [1, 2]]);
  const odd = [arrow([[0, 0], [1, 1]], { customData: "x", startBinding: 7, endBinding: { elementId: {} } }), arrow([[0, 0], [1, 1]], { customData: { dsl: [] }, startBinding: [] })];
  assert.equal(flowOrder(odd).legs.length, 2);
  assert.equal(pulseOrder(odd, "nada").legs.length, 0);
});
