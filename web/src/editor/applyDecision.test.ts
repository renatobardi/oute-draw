import assert from "node:assert/strict";
import { test } from "node:test";
import { applyStep, stepTreated } from "./applyDecision.ts";

test("aplicação em curso: o código não é lido e fica na fila (tratou = false)", () => {
  const step = applyStep({ running: true, canEdit: true, hasErrors: false });
  assert.equal(step, "busy");
  assert.equal(stepTreated(step), false);
});

test("a aplicação em curso vale mesmo para quem não edita", () => {
  assert.equal(applyStep({ running: true, canEdit: false, hasErrors: false }), "busy");
});

test("quem não edita: nada a tratar, conta como tratado (tratou = true)", () => {
  const step = applyStep({ running: false, canEdit: false, hasErrors: false });
  assert.equal(step, "readonly");
  assert.equal(stepTreated(step), true);
});

test("código com erros: os erros são mostrados e o código conta como tratado", () => {
  const step = applyStep({ running: false, canEdit: true, hasErrors: true });
  assert.equal(step, "errors");
  assert.equal(stepTreated(step), true);
});

test("código válido de quem edita segue para o desenho", () => {
  assert.equal(applyStep({ running: false, canEdit: true, hasErrors: false }), "draw");
  assert.equal(stepTreated("draw"), true);
});
