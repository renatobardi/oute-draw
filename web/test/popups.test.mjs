// Menu principal e balão de comentário não são janela: o desenho fica à vista, mas não pode mudar
// pelo teclado nem pela área de transferência enquanto um deles está aberto (#107).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { guardCanvas } from "../src/ui/keys.ts";

const fakeRoot = () => {
  const listeners = new Map();
  return {
    addEventListener: (type, fn, capture) => listeners.set(`${type}:${capture}`, fn),
    removeEventListener: (type, fn, capture) => listeners.get(`${type}:${capture}`) === fn && listeners.delete(`${type}:${capture}`),
    listeners,
    /** Diz se o evento foi barrado antes de chegar ao documento, onde o canvas escuta. */
    stops(type, { key, ctrlKey = false, metaKey = false, target = { tagName: "BODY" } } = {}) {
      let stopped = false;
      listeners.get(`${type}:true`)?.({ type, key, ctrlKey, metaKey, target, stopPropagation: () => (stopped = true) });
      return stopped;
    },
  };
};

const CHANGING = ["Delete", "Backspace", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"];

test("barra Delete, Backspace, setas, recorte e colagem, com o foco fora de um campo", () => {
  const root = fakeRoot();
  guardCanvas(root);
  for (const tagName of ["BODY", "BUTTON", "DIV", "CANVAS"]) {
    for (const key of CHANGING) assert.ok(root.stops("keydown", { key, target: { tagName } }), `${key} em ${tagName}`);
    assert.ok(root.stops("cut", { target: { tagName } }), `cut em ${tagName}`);
    assert.ok(root.stops("paste", { target: { tagName } }), `paste em ${tagName}`);
  }
});

test("barra o atalho de recorte, com Ctrl ou Cmd, também com Caps Lock", () => {
  const root = fakeRoot();
  guardCanvas(root);
  for (const key of ["x", "X"]) {
    assert.ok(root.stops("keydown", { key, ctrlKey: true }), `Ctrl+${key}`);
    assert.ok(root.stops("keydown", { key, metaKey: true }), `Cmd+${key}`);
  }
  assert.equal(root.stops("keydown", { key: "x" }), false);
  assert.equal(root.stops("keydown", { key: "s", ctrlKey: true }), false);
});

test("Esc, Enter, Tab e letras passam: fecham o menu e seguem como atalho", () => {
  const root = fakeRoot();
  guardCanvas(root);
  for (const key of ["Escape", "Enter", "Tab", " ", "v", "s"]) assert.equal(root.stops("keydown", { key }), false, key);
});

test("o que se digita num campo continua do campo", () => {
  const root = fakeRoot();
  guardCanvas(root);
  const fields = [{ tagName: "INPUT" }, { tagName: "TEXTAREA" }, { tagName: "SELECT" }, { tagName: "DIV", isContentEditable: true }];
  for (const target of fields) {
    for (const key of CHANGING) assert.equal(root.stops("keydown", { key, target }), false, `${key} em ${target.tagName}`);
    assert.equal(root.stops("cut", { target }), false);
    assert.equal(root.stops("paste", { target }), false);
  }
});

test("fechado o menu ou o balão, o teclado volta ao canvas", () => {
  const root = fakeRoot();
  guardCanvas(root)();
  assert.equal(root.listeners.size, 0);
  assert.equal(root.stops("keydown", { key: "Delete" }), false);
});

const source = (path) => readFileSync(new URL(`../src/${path}`, import.meta.url), "utf8");

test("o menu principal e o balão de comentário ligam o bloqueio enquanto abertos", () => {
  assert.match(source("editor/Chrome.tsx"), /if \(!open\) return;[\s\S]*?const unguard = guardCanvas\(window\);[\s\S]*?unguard\(\);/);
  assert.match(source("editor/Comments.tsx"), /const balloon = p\.placing \|\| !!draft \|\| !!open;\s*useEffect\(\(\) => \{\s*if \(balloon\) return guardCanvas\(window\);\s*\}, \[balloon\]\);/);
});
