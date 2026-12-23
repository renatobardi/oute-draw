import assert from "node:assert/strict";
import { test } from "node:test";

import { MAX_POINTER_SELECTION, pointerSelection } from "./pointer.ts";

/** O teto de um ponteiro no servidor (internal/hub, MaxPointer). */
const SERVER_MAX_POINTER = 16 << 10;

const message = (selected: Record<string, unknown> | undefined) =>
  JSON.stringify({ t: "pointer", pointer: { x: -123456.789, y: 987654.321, tool: "laser" }, button: "down", selectedElementIds: pointerSelection(selected) });

test("a seleção pequena vai inteira", () => {
  assert.deepEqual(pointerSelection({ a: true, b: true }), { a: true, b: true });
  assert.deepEqual(pointerSelection(undefined), {});
  assert.deepEqual(pointerSelection({ a: true, b: false }), { a: true });
});

test("selecionar tudo num desenho grande não passa do teto do servidor", () => {
  const all: Record<string, true> = {};
  // Um id do motor tem 21 caracteres; 50.000 é o máximo de elementos de um desenho.
  for (let i = 0; i < 50_000; i++) all[`el-${String(i).padStart(17, "0")}`] = true;
  const picked = pointerSelection(all);
  assert.equal(Object.keys(picked).length, MAX_POINTER_SELECTION);
  assert.ok(message(all).length < SERVER_MAX_POINTER / 2, `${message(all).length} bytes`);
});

test("entrada hostil: ids enormes ou herdados não entram", () => {
  const hostile = Object.create({ herdado: true }) as Record<string, unknown>;
  hostile["x".repeat(100_000)] = true;
  for (let i = 0; i < 200; i++) hostile["y".repeat(64) + i] = true;
  hostile.bom = true;
  assert.deepEqual(pointerSelection(hostile), { bom: true });
  for (let i = 0; i < 200; i++) hostile["z".repeat(60) + String(i).padStart(4, "0")] = true;
  assert.ok(message(hostile).length < SERVER_MAX_POINTER, `${message(hostile).length} bytes`);
});
