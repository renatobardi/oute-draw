import assert from "node:assert/strict";
import { test } from "node:test";

import { guardCanvas, wrapTab } from "./keys.ts";

const items = ["cancelar", "excluir", "fechar"];

test("Tab no último controle volta ao primeiro; Shift+Tab no primeiro vai ao último (#476)", () => {
  assert.deepEqual(wrapTab(items, "fechar", false), { to: "cancelar" });
  assert.deepEqual(wrapTab(items, "cancelar", true), { to: "fechar" });
});

test("no meio da janela o navegador anda sozinho", () => {
  assert.equal(wrapTab(items, "excluir", false), null);
  assert.equal(wrapTab(items, "excluir", true), null);
  assert.equal(wrapTab(items, "cancelar", false), null);
  assert.equal(wrapTab(items, "fechar", true), null);
});

test("foco na própria janela ou fora dela entra pela ponta certa", () => {
  assert.deepEqual(wrapTab(items, null, false), { to: "cancelar" });
  assert.deepEqual(wrapTab(items, null, true), { to: "fechar" });
  assert.deepEqual(wrapTab(items, "body", false), { to: "cancelar" });
  assert.deepEqual(wrapTab(items, "body", true), { to: "fechar" });
});

test("um só controle: Tab e Shift+Tab ficam nele; nenhum: a janela guarda o foco", () => {
  assert.deepEqual(wrapTab(["x"], "x", false), { to: "x" });
  assert.deepEqual(wrapTab(["x"], "x", true), { to: "x" });
  assert.deepEqual(wrapTab([], null, false), { to: "dialog" });
});

test("o que não é janela segura apertar e soltar o que mudaria o desenho, e deixa passar o resto (#555, #573)", () => {
  const root = new EventTarget();
  const reached: string[] = [];
  const stop = guardCanvas(root as unknown as Window);
  // O Node não tem a fase de captura em árvore: basta ver se o evento foi parado.
  const fire = (type: string, key: string) => {
    const e = Object.assign(new Event(type), { key, ctrlKey: false, metaKey: false });
    let stopped = false;
    e.stopPropagation = () => void (stopped = true);
    root.dispatchEvent(e);
    if (!stopped) reached.push(`${type} ${key}`);
  };
  for (const type of ["keydown", "keyup"]) for (const key of ["ArrowLeft", "Delete", "Backspace", "Escape", "Control"]) fire(type, key);
  stop();
  assert.deepEqual(reached, ["keydown Escape", "keydown Control", "keyup Escape", "keyup Control"]);
});
