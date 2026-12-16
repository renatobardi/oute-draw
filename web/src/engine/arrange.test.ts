import assert from "node:assert/strict";
import { test } from "node:test";

import { centeredLabel, fitBoundText } from "./arrange.ts";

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

test("o rótulo da seta continua centrado no mesmo ponto depois de mudar o tamanho", () => {
  // Seta de (565, 130) a (795, 130): o meio é (680, 130).
  const label = { x: 656, y: 120, width: 48, height: 20 };
  for (const size of [{ width: 84, height: 35 }, { width: 108, height: 45 }, { width: 30, height: 12.5 }]) {
    const at = centeredLabel(label, size);
    assert.equal(at.x + size.width / 2, 680);
    assert.equal(at.y + size.height / 2, 130);
  }
});
