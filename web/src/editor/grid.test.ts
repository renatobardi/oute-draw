import assert from "node:assert/strict";
import { test } from "node:test";

import { gridStyle } from "./grid.ts";

const view = (zoom: number, scrollX = 0, scrollY = 0) => ({ scrollX, scrollY, zoom: { value: zoom } });

test("a grade acompanha o zoom e o deslocamento do desenho", () => {
  assert.deepEqual(gridStyle(view(1, 30, -5)), { backgroundSize: "22px 22px", backgroundPosition: "8px -5px" });
  assert.deepEqual(gridStyle(view(2, 30, 0)), { backgroundSize: "44px 44px", backgroundPosition: "16px 0px" });
});

test("com zoom muito afastado o passo dobra em vez de virar mancha", () => {
  assert.equal(gridStyle(view(0.1)).backgroundSize, "17.6px 17.6px");
  assert.equal(gridStyle(view(0.5)).backgroundSize, "22px 22px");
});
