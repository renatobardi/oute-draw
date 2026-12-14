import assert from "node:assert/strict";
import { test } from "node:test";

import { centerOffsets, fitBoundText } from "./arrange.ts";

const box = (x: number, y: number, width = 10, height = 10) => ({ x, y, width, height });

test("centraliza cada bloco no meio do conjunto, no eixo pedido", () => {
  const blocks = [[box(0, 0)], [box(90, 40)]];
  assert.deepEqual(centerOffsets(blocks, "x"), [45, -45]);
  assert.deepEqual(centerOffsets(blocks, "y"), [20, -20]);
});

test("um grupo anda junto, pelo centro da caixa dele", () => {
  assert.deepEqual(centerOffsets([[box(0, 0), box(20, 0)], [box(100, 0)]], "x"), [40, -50]);
});

const shape = { type: "rectangle", x: 0, y: 0, width: 100, height: 60 };

test("texto na forma segue o alinhamento", () => {
  const at = (textAlign: "left" | "center" | "right") => fitBoundText(shape, { width: 40, height: 20, textAlign, verticalAlign: "middle" });
  assert.deepEqual(at("left"), { x: 5, y: 20, containerHeight: 60 });
  assert.equal(at("center").x, 30);
  assert.equal(at("right").x, 55);
});

test("texto alinhado ao topo ou à base", () => {
  const at = (verticalAlign: string) => fitBoundText(shape, { width: 40, height: 20, textAlign: "left", verticalAlign }).y;
  assert.equal(at("top"), 5);
  assert.equal(at("bottom"), 35);
});

test("a forma cresce quando o texto não cabe", () => {
  assert.equal(fitBoundText(shape, { width: 40, height: 90, textAlign: "center" }).containerHeight, 100);
  assert.equal(fitBoundText({ ...shape, type: "diamond" }, { width: 20, height: 40, textAlign: "center" }).containerHeight, 100);
});

test("na elipse e no losango o texto fica dentro da área inscrita", () => {
  const diamond = fitBoundText({ ...shape, type: "diamond" }, { width: 10, height: 10, textAlign: "left" });
  assert.equal(diamond.x, 30);
  const ellipse = fitBoundText({ ...shape, type: "ellipse" }, { width: 10, height: 10, textAlign: "left" });
  assert.ok(ellipse.x > 19 && ellipse.x < 20);
});
