// O rearme da folha Propriedades (#485, #521): o hook de verdade, com o React e o DOM do happy-dom e o relógio simulado.
import assert from "node:assert/strict";
import { after, before, mock, test } from "node:test";

import { Window } from "happy-dom";
import { act, createElement } from "react";

import { SHEET_ARM_MS, useSheetArm } from "./sheetArm.ts";

let win: Window;
let root: { render(node: unknown): void; unmount(): void };
let armed: boolean;
// O agendador do React abre um MessageChannel; sem fechá-lo o processo não sai.
const channels: MessageChannel[] = [];
const RealChannel = globalThis.MessageChannel;

const Probe = ({ selection }: { selection: string }) => {
  armed = useSheetArm(selection, selection !== "");
  return null;
};
const select = (selection: string) => act(async () => root.render(createElement(Probe, { selection })));
const wait = (ms: number) => act(async () => mock.timers.tick(ms));

before(async () => {
  globalThis.MessageChannel = class extends RealChannel {
    constructor() {
      super();
      channels.push(this);
    }
  };
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  win = new Window();
  for (const name of ["window", "document", "navigator", "HTMLElement", "Node", "Event"] as const) {
    Object.defineProperty(globalThis, name, { value: win[name], configurable: true, writable: true });
  }
  const { createRoot } = await import("react-dom/client");
  root = createRoot(document.createElement("div"));
  mock.timers.enable({ apis: ["setTimeout"] });
});

after(async () => {
  await act(async () => root.unmount());
  mock.timers.reset();
  globalThis.MessageChannel = RealChannel;
  for (const c of channels) {
    c.port1.close();
    c.port2.close();
  }
  await win.happyDOM.close();
});

test("seleção X, vazio, X arma a janela de novo", async () => {
  await select("x");
  assert.equal(armed, true);
  await wait(SHEET_ARM_MS - 1);
  assert.equal(armed, true);
  await wait(1);
  assert.equal(armed, false);
  await select("");
  assert.equal(armed, false);
  await select("x");
  assert.equal(armed, true, "a mesma seleção, depois de esvaziada, arma de novo");
  await wait(SHEET_ARM_MS);
  assert.equal(armed, false);
});

test("trocar de seleção no meio da janela conta o tempo da nova", async () => {
  await select("");
  await select("y");
  await wait(SHEET_ARM_MS - 100);
  await select("z");
  await wait(100);
  assert.equal(armed, true);
  await wait(SHEET_ARM_MS - 100);
  assert.equal(armed, false);
});

test("X, vazio, X dentro da janela: o temporizador antigo não encurta a nova", async () => {
  await select("");
  await select("x");
  await wait(300);
  await select("");
  await wait(100);
  await select("x");
  await wait(SHEET_ARM_MS - 300); // passa da hora em que o primeiro temporizador dispararia
  assert.equal(armed, true);
  await wait(300);
  assert.equal(armed, false);
});
