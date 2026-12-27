import assert from "node:assert/strict";
import test from "node:test";

import { editsDrawing } from "./panelKeys.ts";

test("Delete, Backspace e as quatro setas editam o desenho e o painel as retém", () => {
  for (const key of ["Delete", "Backspace", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"]) assert.equal(editsDrawing(key), true, key);
});

test("Tab, Esc, Enter, espaço e letras seguem o caminho de sempre", () => {
  for (const key of ["Tab", "Escape", "Enter", " ", "a", "z", "1", "Shift", "Control", "F5", "Home", "PageDown"]) assert.equal(editsDrawing(key), false, key);
});
