import assert from "node:assert/strict";
import { test } from "node:test";

import { arrowReleasedElsewhere, commandKey, formatHint, isMacPlatform } from "./keys.ts";
import { withBoundText } from "./selection.ts";

test("plataforma: Mac e iOS usam Cmd, o resto usa Ctrl", () => {
  assert.equal(isMacPlatform("MacIntel"), true);
  assert.equal(isMacPlatform("iPhone"), true);
  assert.equal(isMacPlatform("Win32"), false);
  assert.equal(isMacPlatform("Linux x86_64"), false);
});

test("duplicar: mod, sem shift nem alt, em qualquer plataforma", () => {
  for (const mac of [true, false]) {
    const k = commandKey("duplicate", mac);
    assert.equal(k.key, "d");
    assert.equal(k.mod, true);
    assert.ok(!k.shift && !k.alt);
  }
});

test("topo e fundo: Cmd+Alt no Mac, Ctrl+Shift no resto", () => {
  const front = commandKey("bringToFront", true);
  assert.deepEqual([front.mod, front.alt, !!front.shift], [true, true, false]);
  const front2 = commandKey("bringToFront", false);
  assert.deepEqual([front2.mod, !!front2.alt, front2.shift], [true, false, true]);
  const back = commandKey("sendToBack", true);
  assert.deepEqual([back.mod, back.alt, !!back.shift], [true, true, false]);
  const back2 = commandKey("sendToBack", false);
  assert.deepEqual([back2.mod, !!back2.alt, back2.shift], [true, false, true]);
});

test("frente e trás são iguais nas duas plataformas", () => {
  for (const cmd of ["bringForward", "sendBackward"] as const) {
    assert.deepEqual(commandKey(cmd, true), commandKey(cmd, false));
  }
});

test("dica: símbolos no Mac, palavras no resto", () => {
  assert.equal(formatHint(commandKey("duplicate", true), true), "⌘D");
  assert.equal(formatHint(commandKey("duplicate", false), false), "Ctrl D");
  assert.equal(formatHint(commandKey("bringToFront", true), true), "⌘⌥]");
  assert.equal(formatHint(commandKey("bringToFront", false), false), "Ctrl Shift ]");
  assert.equal(formatHint(commandKey("delete", false), false), "Del");
});

test("seleção estendida: texto preso entra, texto solto e apagado não", () => {
  const els = [
    { id: "r1" },
    { id: "t1", containerId: "r1" },
    { id: "t2", containerId: "r1", isDeleted: true },
    { id: "t3", containerId: "r9" },
  ];
  assert.deepEqual([...withBoundText(els, ["r1"])].sort(), ["r1", "t1"]);
  assert.deepEqual([...withBoundText(els, ["t3"])].sort(), ["t3"]);
  assert.deepEqual([...withBoundText(els, [])], []);
});

test("atalhos das ações de organizar, alinhar e distribuir", () => {
  const spec = (cmd: Parameters<typeof commandKey>[0]) => {
    const k = commandKey(cmd, false);
    return [k.key, !!k.mod, !!k.shift, !!k.alt];
  };
  assert.deepEqual(spec("group"), ["g", true, false, false]);
  assert.deepEqual(spec("ungroup"), ["G", true, true, false]);
  assert.deepEqual(spec("toggleLock"), ["l", true, true, false]);
  assert.deepEqual(spec("flipHorizontal"), ["H", false, true, false]);
  assert.deepEqual(spec("flipVertical"), ["V", false, true, false]);
  assert.deepEqual(spec("alignLeft"), ["ArrowLeft", true, true, false]);
  assert.deepEqual(spec("alignRight"), ["ArrowRight", true, true, false]);
  assert.deepEqual(spec("alignTop"), ["ArrowUp", true, true, false]);
  assert.deepEqual(spec("alignBottom"), ["ArrowDown", true, true, false]);
  assert.deepEqual(spec("distributeX"), ["h", false, false, true]);
  assert.deepEqual(spec("distributeY"), ["v", false, false, true]);
});

// Sem DOM no Node: o alvo só responde a `closest`, como um elemento que está dentro de `inside`.
const within = (inside: string) => ({ closest: (selectors: string) => (selectors.split(", ").includes(inside) ? {} : null) }) as unknown as EventTarget;

test("a soltura de uma seta não chega ao canvas com janela aberta ou o foco num campo ou painel; as outras teclas chegam", () => {
  assert.equal(arrowReleasedElsewhere("ArrowLeft", within("div"), true), true);
  assert.equal(arrowReleasedElsewhere("ArrowDown", within("textarea"), false), true);
  assert.equal(arrowReleasedElsewhere("ArrowUp", within("aside"), false), true);
  assert.equal(arrowReleasedElsewhere("ArrowLeft", within("div"), false), false);
  assert.equal(arrowReleasedElsewhere("ArrowLeft", null, false), false);
  for (const key of ["Control", " ", "Shift", "Delete"]) assert.equal(arrowReleasedElsewhere(key, within("aside"), true), false, key);
});
