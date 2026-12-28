import assert from "node:assert/strict";
import { test } from "node:test";
import { fitRoom, FIT_GAP, FIT_MIN, type Box } from "./fitRoom.ts";

// 390 × 789: o canvas abaixo do cabeçalho e das abas, como na captura do #194.
const canvas: Box = { left: 0, top: 55, right: 390, bottom: 844 };
const toolbar: Box = { left: 12, top: 67, right: 68, bottom: 790 };
const dock: Box = { left: 12, top: 788, right: 292, bottom: 832 };
const sheet: Box = { left: 0, top: 422, right: 390, bottom: 844 };

const sem = { left: FIT_GAP, top: FIT_GAP, right: FIT_GAP, bottom: FIT_GAP };

test("a barra de ferramentas tira a coluna da esquerda e o dock, a faixa de baixo", () => {
  const r = fitRoom(canvas, [
    { side: "left", rect: toolbar },
    { side: "bottom", rect: dock },
  ]);
  assert.equal(r.left, 68 + FIT_GAP);
  assert.equal(r.bottom, 844 - 788 + FIT_GAP);
  assert.equal(r.top, FIT_GAP);
  assert.equal(r.right, FIT_GAP);
});

test("a folha do painel aberto vence o dock quando cobre mais", () => {
  const r = fitRoom(canvas, [
    { side: "bottom", rect: dock },
    { side: "bottom", rect: sheet },
  ]);
  assert.equal(r.bottom, 844 - 422 + FIT_GAP);
});

test("elemento escondido (caixa vazia) não reserva nada", () => {
  const r = fitRoom(canvas, [{ side: "left", rect: { left: 0, top: 0, right: 0, bottom: 0 } }]);
  assert.deepEqual(r, sem);
});

test("com o canvas quase todo coberto, sobra o mínimo de área útil", () => {
  const r = fitRoom(canvas, [{ side: "bottom", rect: { left: 0, top: 60, right: 390, bottom: 844 } }]);
  assert.equal(r.bottom, 844 - 55 - FIT_GAP - FIT_MIN);
  assert.equal(r.left, FIT_GAP);
});

test("a 768 px, barra e painel de estilo passam de 60% do canvas e são descontados inteiros (#564)", () => {
  const narrow: Box = { left: 0, top: 55, right: 416, bottom: 800 };
  const column: Box = { left: 12, top: 67, right: 328, bottom: 731 };
  const r = fitRoom(narrow, [{ side: "left", rect: column }]);
  assert.equal(r.left, 328 + FIT_GAP);
  assert.equal(narrow.right - r.right - r.left, 56);
});

test("sem cobertura, só a folga das bordas", () => {
  assert.deepEqual(fitRoom(canvas, []), sem);
});

test("o painel em coluna ao lado do canvas (1280 px) não reserva nada", () => {
  const wide: Box = { left: 0, top: 55, right: 920, bottom: 800 };
  const column: Box = { left: 932, top: 67, right: 1268, bottom: 788 };
  assert.deepEqual(fitRoom(wide, [{ side: "bottom", rect: column }]), sem);
});
