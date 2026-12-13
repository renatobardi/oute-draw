import assert from "node:assert/strict";
import { test } from "node:test";

import { elementAt, layerUnit } from "./selection.ts";

const box = (id: string, x: number, y: number, w: number, h: number, extra: Record<string, unknown> = {}) => ({
  id, type: "rectangle", x, y, width: w, height: h, frameId: null, containerId: null, isDeleted: false, ...extra,
});

test("ordem: elemento solto move só ele, com o texto preso", () => {
  const els = [box("a", 0, 0, 10, 10), box("t", 2, 2, 4, 4, { type: "text", containerId: "a" }), box("b", 50, 0, 10, 10)];
  assert.deepEqual([...layerUnit(els, ["a"])].sort(), ["a", "t"]);
});

test("ordem: slide selecionado leva o conteúdo dentro dele", () => {
  const els = [
    box("f", 0, 0, 100, 100, { type: "frame" }),
    box("c1", 10, 10, 10, 10, { frameId: "f" }),
    box("c2", 30, 30, 10, 10, { frameId: "f" }),
    box("out", 200, 0, 10, 10),
  ];
  assert.deepEqual([...layerUnit(els, ["f"])].sort(), ["c1", "c2", "f"]);
});

test("ordem: elemento dentro de slide leva o slide inteiro", () => {
  const els = [box("f", 0, 0, 100, 100, { type: "frame" }), box("c1", 10, 10, 10, 10, { frameId: "f" }), box("c2", 30, 30, 10, 10, { frameId: "f" })];
  assert.deepEqual([...layerUnit(els, ["c2"])].sort(), ["c1", "c2", "f"]);
});

test("ordem: elemento apagado não entra", () => {
  const els = [box("a", 0, 0, 10, 10), box("x", 0, 0, 10, 10, { isDeleted: true, frameId: null })];
  assert.deepEqual([...layerUnit(els, ["a", "x"])].sort(), ["a"]);
});

test("ponto: devolve o elemento de cima, e nada no espaço vazio", () => {
  const els = [box("baixo", 0, 0, 100, 100), box("cima", 50, 50, 100, 100)];
  assert.equal(elementAt(els, 60, 60)?.id, "cima");
  assert.equal(elementAt(els, 10, 10)?.id, "baixo");
  assert.equal(elementAt(els, 500, 500), undefined);
});

test("ponto: folga para a borda e coordenadas com largura negativa", () => {
  const els = [box("neg", 100, 100, -50, -50)];
  assert.equal(elementAt(els, 60, 60)?.id, "neg");
  assert.equal(elementAt(els, 104, 104), undefined);
  assert.equal(elementAt(els, 104, 104, 6)?.id, "neg");
});
