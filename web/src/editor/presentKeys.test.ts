import assert from "node:assert/strict";
import { test } from "node:test";

import { presentKey } from "./presentKeys.ts";

// Sem DOM no Node: o alvo só responde a `closest`, como um elemento que está dentro de `inside`.
const within = (inside: string) => ({ closest: (selectors: string) => (selectors.split(", ").includes(inside) ? {} : null) }) as unknown as EventTarget;

test("Enter e Espaço num botão são do botão e não passam o slide", () => {
  for (const key of ["Enter", " "]) for (const control of ["button", "a[href]", "[role=button]"]) assert.equal(presentKey(key, within(control)), "press", `${key} em ${control}`);
});

test("fora de um botão, Enter, Espaço e as setas passam os slides", () => {
  for (const key of ["Enter", " ", "ArrowRight", "ArrowDown", "PageDown"]) assert.equal(presentKey(key, within("body")), "next", key);
  for (const key of ["ArrowLeft", "ArrowUp", "PageUp", "Backspace"]) assert.equal(presentKey(key, null), "prev", key);
  assert.equal(presentKey("a", null), null);
});

test("com o foco num botão, as setas continuam passando e Esc sai", () => {
  assert.equal(presentKey("ArrowRight", within("button")), "next");
  assert.equal(presentKey("ArrowLeft", within("button")), "prev");
  assert.equal(presentKey("Escape", within("button")), "exit");
});
