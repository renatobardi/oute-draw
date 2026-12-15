import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import {
  createPresenceStore,
  cursorPlacement,
  enginePresence,
  LASER_COLOR,
  PRESENCE_COLORS,
  remotePeople,
  selectionPlacement,
} from "./presence.ts";
import type { EngineCollaborator } from "./types.ts";

const person = (extra: Record<string, unknown> = {}) => ({ id: "a", name: "Ana", ...extra }) as EngineCollaborator;
const view = { scrollX: 10, scrollY: 20, zoom: 2, width: 400, height: 300 };

test("cores: alternam entre as duas do design, na ordem da sala, como nos avatares", () => {
  const people = remotePeople([person(), person({ id: "b" }), person({ id: "c" })]);
  assert.deepEqual(people.map((p) => p.color), [PRESENCE_COLORS[0], PRESENCE_COLORS[1], PRESENCE_COLORS[0]]);
});

test("cores: as variáveis usadas e a do laser são as do tema", () => {
  const theme = readFileSync(new URL("../ui/theme.css", import.meta.url), "utf8");
  assert.ok(theme.includes("--presence-blue: oklch(0.5 0.12 245);"));
  assert.ok(theme.includes("--presence-sakura: oklch(0.52 0.15 0);"));
  assert.ok(theme.includes(`--laser: ${LASER_COLOR};`));
});

test("laser de quem aponta: a regra cobre o vermelho fixo da biblioteca", () => {
  const css = readFileSync(new URL("./engine.css", import.meta.url), "utf8");
  assert.match(css, /\.SVGLayer path\[fill="red"\] \{\s*fill: var\(--laser\);/);
});

test("motor: o cursor comum não leva posição, seleção nem nome", () => {
  const out = enginePresence(person({ pointer: { x: 5, y: 6, tool: "pointer" }, selectedElementIds: { el: true } }));
  assert.deepEqual(out, {
    id: "a",
    button: "up",
    pointer: { x: 0, y: 0, tool: "pointer", laserColor: LASER_COLOR, renderCursor: false },
  });
});

test("motor: o laser leva a posição, com a cor do design e sem o cursor dele", () => {
  const out = enginePresence(person({ pointer: { x: 5, y: 6, tool: "laser" }, button: "down" }));
  assert.equal(out.button, "down");
  assert.deepEqual(out.pointer, { x: 5, y: 6, tool: "laser", laserColor: LASER_COLOR, renderCursor: false });
});

test("motor: quem acabou de entrar já leva a cor do laser", () => {
  assert.equal(enginePresence(person()).pointer.laserColor, LASER_COLOR);
});

test("mensagem hostil: posição que não é número finito é descartada", () => {
  const hostile = [null, "x", 7, [], { x: "1", y: 2 }, { x: NaN, y: 0 }, { x: 0, y: Infinity }, { y: 1 }];
  for (const pointer of hostile) {
    assert.equal(remotePeople([person({ pointer })])[0].pointer, undefined, JSON.stringify(pointer));
    const out = enginePresence(person({ pointer }));
    assert.equal(out.pointer.tool, "pointer");
    assert.equal(out.pointer.x, 0);
    assert.equal(out.pointer.y, 0);
  }
});

test("mensagem hostil: cor, laserColor e renderCursor de quem manda não passam", () => {
  const pointer = { x: 1, y: 2, tool: "laser", laserColor: "red", renderCursor: true, color: "red" };
  const c = person({ pointer, color: { background: "red" }, username: "x" });
  assert.equal(enginePresence(c).pointer.laserColor, LASER_COLOR);
  assert.equal(enginePresence(c).pointer.renderCursor, false);
  assert.deepEqual(Object.keys(enginePresence(c)).sort(), ["button", "id", "pointer"]);
  assert.equal(remotePeople([c])[0].color, PRESENCE_COLORS[0]);
});

test("mensagem hostil: seleção, botão e nome com tipo errado não quebram", () => {
  for (const selectedElementIds of [null, "abc", 3, ["a", "b"], true]) {
    assert.deepEqual(remotePeople([person({ selectedElementIds })])[0].selected, []);
  }
  const [p] = remotePeople([person({ name: { toString: null }, button: "explode" })]);
  assert.equal(p.name, "");
  assert.equal(p.pressed, false);
  const proto = JSON.parse('{"__proto__": true, "constructor": true}');
  assert.deepEqual(remotePeople([person({ selectedElementIds: proto })])[0].selected, ["__proto__", "constructor"]);
});

test("cursor: segue a rolagem e o zoom, e fora da tela para na borda, marcado", () => {
  assert.deepEqual(cursorPlacement({ x: 40, y: 30 }, view), { left: 100, top: 100, outside: false });
  assert.deepEqual(cursorPlacement({ x: -100, y: 1e308 }, view), { left: 0, top: 282, outside: true });
});

test("seleção: contorno com folga, e um anel por fora para cada pessoa a mais", () => {
  const box = { x: 0, y: 0, width: 50, height: 10, angle: 1 };
  assert.deepEqual(selectionPlacement(box, 0, view), { left: 14, top: 34, width: 112, height: 32, angle: 1 });
  assert.deepEqual(selectionPlacement(box, 1, view), { left: 10, top: 30, width: 120, height: 40, angle: 1 });
});

test("guarda: avisa quem assinou até ele sair", () => {
  const store = createPresenceStore();
  let calls = 0;
  const off = store.subscribe(() => calls++);
  store.set([person()]);
  assert.equal(store.get()[0].name, "Ana");
  off();
  store.set([]);
  assert.equal(calls, 1);
  assert.equal(store.get().length, 0);
});
