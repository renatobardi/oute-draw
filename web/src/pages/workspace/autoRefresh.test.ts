import assert from "node:assert/strict";
import { test } from "node:test";

import { REFRESH_MS, SELECT_MS, TYPING_MS, canRefresh, watch, type Doc, type Win } from "./autoRefresh.ts";

const still = { hidden: false, dialogOpen: false, menuOpen: false, msSinceTyped: Infinity, selectOpen: false, selectFocused: false, msSinceSelect: Infinity };

test("só sai pedido com a aba à vista, sem janela, sem menu e sem digitação", () => {
  assert.equal(canRefresh(still), true);
  assert.equal(canRefresh({ ...still, hidden: true }), false);
  assert.equal(canRefresh({ ...still, dialogOpen: true }), false);
  assert.equal(canRefresh({ ...still, menuOpen: true }), false);
  assert.equal(canRefresh({ ...still, msSinceTyped: TYPING_MS - 1 }), false);
  assert.equal(canRefresh({ ...still, msSinceTyped: TYPING_MS }), true);
});

test("o <select> segura enquanto a lista está aberta ou logo depois do toque, nunca só pelo foco", () => {
  assert.equal(canRefresh({ ...still, selectOpen: true }), false);
  assert.equal(canRefresh({ ...still, selectFocused: true }), true);
  assert.equal(canRefresh({ ...still, selectFocused: true, msSinceSelect: SELECT_MS - 1 }), false);
  assert.equal(canRefresh({ ...still, selectFocused: true, msSinceSelect: SELECT_MS }), true);
  // Tocado e largado: o foco está em outro lugar.
  assert.equal(canRefresh({ ...still, msSinceSelect: 0 }), true);
});

const page = () => {
  const win = new EventTarget() as EventTarget & Win;
  const doc = new EventTarget() as EventTarget & Doc & { found: string[] };
  let every = () => {};
  let clock = 0;
  let calls = 0;
  let finish = () => {};
  win.setInterval = (run, ms) => {
    assert.equal(ms, REFRESH_MS);
    every = run;
    return 1;
  };
  win.clearInterval = () => {
    every = () => {};
  };
  doc.hidden = false;
  doc.activeElement = null;
  doc.found = [];
  doc.querySelector = (selectors) => doc.found.find((s) => selectors.includes(s)) ?? null;
  const stop = watch(
    () => {
      calls++;
      return new Promise<void>((done) => (finish = done));
    },
    win,
    doc,
    () => clock,
  );
  return {
    win,
    doc,
    stop,
    calls: () => calls,
    tick: async () => {
      every();
      finish();
      await Promise.resolve();
    },
    pass: (ms: number) => (clock += ms),
  };
};

test("o ciclo e o foco pedem; aba oculta, janela, menu, lista nativa e digitação seguram", async () => {
  const p = page();
  await p.tick();
  assert.equal(p.calls(), 1);

  p.doc.hidden = true;
  await p.tick();
  p.win.dispatchEvent(new Event("focus"));
  p.doc.hidden = false;
  for (const open of ["dialog[open]", '[role="menu"]', '[aria-expanded="true"]']) {
    p.doc.found = [open];
    await p.tick();
    p.win.dispatchEvent(new Event("focus"));
  }
  p.doc.found = [];
  // Um <select> em foco e recém-tocado segura; passado o prazo, o foco sozinho não.
  for (const name of ["pointerdown", "keydown", "change"]) {
    const used = new Event(name);
    Object.defineProperty(used, "target", { value: { tagName: "SELECT" } });
    p.doc.activeElement = { tagName: "SELECT" };
    p.doc.dispatchEvent(used);
    await p.tick();
    p.win.dispatchEvent(new Event("focus"));
    assert.equal(p.calls(), 1, name);
    p.pass(SELECT_MS);
    p.doc.activeElement = null;
  }
  p.doc.found = ["select:open"];
  await p.tick();
  p.doc.found = [];
  p.doc.dispatchEvent(new Event("input"));
  await p.tick();
  assert.equal(p.calls(), 1);

  p.pass(TYPING_MS);
  p.doc.activeElement = { tagName: "SELECT" };
  await p.tick();
  assert.equal(p.calls(), 2);
});

test("um pedido por vez, a volta da aba pede, e depois de desligar nada sai", async () => {
  const p = page();
  p.win.dispatchEvent(new Event("focus"));
  // A aba que volta dispara os dois avisos: sai um só.
  p.doc.dispatchEvent(new Event("visibilitychange"));
  assert.equal(p.calls(), 1);
  await p.tick();
  await p.tick();
  assert.equal(p.calls(), 2);
  p.stop();
  await p.tick();
  p.win.dispatchEvent(new Event("focus"));
  assert.equal(p.calls(), 2);
});
