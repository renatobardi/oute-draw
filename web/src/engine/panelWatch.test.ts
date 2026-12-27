// O observador de painéis da camada do fluxo (#417): o que pede a conta dos `+` de novo e o que não pede. Roda no CI (antes só o
// roteiro `scripts/browser-check/custo-observador.mjs`, que dirige um navegador, conferia isso).
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";

import { Window } from "happy-dom";

import { watchPanels } from "./panelWatch.ts";

let win: Window;
let calls: number;
let stop: () => void;
const g = globalThis as Record<string, unknown>;
const saved = ["MutationObserver", "requestAnimationFrame", "cancelAnimationFrame"].map((k) => [k, g[k]] as const);

beforeEach(() => {
  win = new Window();
  g.MutationObserver = win.MutationObserver;
  // Um quadro por tarefa, como no navegador: o teste espera `frame()` para ver o que foi pedido.
  g.requestAnimationFrame = (cb: () => void) => win.setTimeout(cb, 0) as unknown as number;
  g.cancelAnimationFrame = (id: number) => win.clearTimeout(id);
  win.document.body.innerHTML = `<div class="engine-canvas"><canvas id="c"></canvas></div><div data-flow-layer><button id="b"></button></div>`;
  calls = 0;
  stop = watchPanels(win.document.body as unknown as Node, () => calls++);
});

afterEach(() => {
  stop();
  for (const [k, v] of saved) g[k] = v;
});

const frame = () => new Promise((r) => win.setTimeout(r, 20));
const aside = () => {
  const el = win.document.createElement("aside");
  win.document.body.append(el);
  return el;
};

test("painel que entra e sai do documento pede a conta", async () => {
  const el = aside();
  await frame();
  assert.equal(calls, 1);
  el.remove();
  await frame();
  assert.equal(calls, 2);
});

test("painel que só muda de classe, estilo, hidden ou open pede a conta", async () => {
  const el = aside();
  await frame();
  const base = calls;
  for (const change of [() => (el.className = "aberto"), () => el.setAttribute("style", "width: 300px"), () => el.setAttribute("hidden", ""), () => el.setAttribute("open", "")]) {
    change();
    await frame();
  }
  assert.equal(calls, base + 4);
});

test("atributo que não move painel nenhum não pede a conta", async () => {
  const el = aside();
  await frame();
  const base = calls;
  el.setAttribute("aria-label", "Histórico");
  el.setAttribute("data-x", "1");
  await frame();
  assert.equal(calls, base);
});

test("atributo dentro do canvas não pede a conta, mas o que entra ou sai dele pede", async () => {
  const canvas = win.document.getElementById("c")!;
  for (let i = 0; i < 50; i++) canvas.setAttribute("style", `cursor: ${i}`);
  canvas.className = "x";
  await frame();
  assert.equal(calls, 0);
  canvas.parentElement!.append(win.document.createElement("div"));
  await frame();
  assert.equal(calls, 1);
});

test("a camada do fluxo não pede a conta por mudar a si mesma", async () => {
  const button = win.document.getElementById("b")!;
  button.setAttribute("style", "left: 10px");
  button.parentElement!.append(win.document.createElement("button"));
  await frame();
  assert.equal(calls, 0);
});

test("uma rajada de mudanças vira uma conta só por quadro", async () => {
  const el = aside();
  for (let i = 0; i < 200; i++) el.setAttribute("style", `width: ${i}px`);
  await frame();
  assert.equal(calls, 1);
});

test("depois de encerrada a vigia, nada pede a conta, nem o quadro que já estava pedido", async () => {
  aside();
  stop();
  await frame();
  assert.equal(calls, 0);
  aside();
  await frame();
  assert.equal(calls, 0);
});
