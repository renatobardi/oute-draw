import assert from "node:assert/strict";
import { test } from "node:test";

import { isOutside } from "./backdrop.ts";

const box = { left: 100, right: 300, top: 50, bottom: 250 };

test("o fundo é o que está fora da caixa da janela", () => {
  for (const [x, y] of [[99, 100], [301, 100], [200, 49], [200, 251]]) assert.equal(isOutside(box, x, y), true, `${x},${y}`);
});

test("a borda e o miolo da janela, onde fica a barra de rolagem, não fecham", () => {
  for (const [x, y] of [[100, 50], [300, 250], [298, 120]]) assert.equal(isOutside(box, x, y), false, `${x},${y}`);
});
