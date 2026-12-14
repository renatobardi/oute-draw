import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const editor = readFileSync(new URL("../src/editor/Editor.tsx", import.meta.url), "utf8");

test("menu de contexto: o que mexe na área de transferência roda dentro do clique (Safari)", () => {
  for (const label of ["Copiar", "Colar", "Copiar como PNG", "Copiar como SVG"]) {
    const item = editor.split("\n").find((line) => line.includes(`{ label: "${label}",`));
    assert.ok(item, `item "${label}" não encontrado`);
    assert.match(item, /inGesture: true/, label);
  }
});
