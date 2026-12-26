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
