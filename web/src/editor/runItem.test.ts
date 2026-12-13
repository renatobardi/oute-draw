import assert from "node:assert/strict";
import { test } from "node:test";

import { runItem } from "./runItem.ts";

const run = (inGesture?: boolean) => {
  const done: string[] = [];
  const queued: (() => void)[] = [];
  runItem({ inGesture, onSelect: () => done.push("feito") }, (f) => queued.push(f));
  return { done, queued };
};

test("item comum roda depois que o menu sai da tela", () => {
  const { done, queued } = run();
  assert.equal(done.length, 0);
  queued.forEach((f) => f());
  assert.equal(done.length, 1);
});

test("item de área de transferência roda dentro do clique", () => {
  const { done, queued } = run(true);
  assert.equal(done.length, 1);
  assert.equal(queued.length, 0);
});
