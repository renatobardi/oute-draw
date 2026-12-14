import assert from "node:assert/strict";
import { test } from "node:test";

import { centerAction, centerKey } from "./center.ts";

test("centralizar repassa para a ação da biblioteca, que recalcula as setas presas", () => {
  for (const [cmd, name] of [["alignCenterX", "alignHorizontallyCentered"], ["alignCenterY", "alignVerticallyCentered"]] as const) {
    const calls: unknown[][] = [];
    const app = { actionManager: { actions: { [name]: { perform: (...args: unknown[]) => (calls.push(args), "feito") } } } };
    assert.equal(centerAction(cmd).perform("elementos", "estado", "ignorado", app), "feito");
    assert.deepEqual(calls, [["elementos", "estado", null, app]]);
  }
});

test("cada ação só responde à própria tecla", () => {
  const x = centerAction("alignCenterX");
  assert.equal(x.keyTest({ key: centerKey("alignCenterX") }), true);
  assert.equal(x.keyTest({ key: centerKey("alignCenterY") }), false);
  assert.equal(x.keyTest({ key: "Enter" }), false);
});
