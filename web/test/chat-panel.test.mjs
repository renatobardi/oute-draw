// Painel "Conversar com o Draw" (#561): o painel e a conversa rodam de verdade (React, `api.ts`) num DOM de teste (`happy-dom`);
// só o servidor é simulado, na fronteira do `fetch`. O pacote sai do Vite, porque o Node não lê TSX.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { pathToFileURL } from "node:url";

import { Window } from "happy-dom";

const root = new URL("..", import.meta.url).pathname;
const out = mkdtempSync(join(tmpdir(), "chat-panel-"));
const realFetch = globalThis.fetch;
let lib;
let win;
// O `act` do React abre MessageChannels que nunca fecham; sem fechá-los o `node --test` não termina.
const channels = [];
const RealChannel = globalThis.MessageChannel;
globalThis.MessageChannel = class extends RealChannel {
  constructor() {
    super();
    channels.push(this);
  }
};

before(async () => {
  const bundled = spawnSync(process.execPath, [join(root, "test/support/bundle.mjs"), root, "test/support/chat-entry.tsx", out], { encoding: "utf8" });
  assert.equal(bundled.status, 0, bundled.stderr);
  win = new Window({ url: "http://draw.test/" });
  for (const name of ["window", "document", "navigator", "HTMLElement", "HTMLTextAreaElement", "Node", "Event", "KeyboardEvent", "MouseEvent", "MutationObserver", "getComputedStyle", "matchMedia"]) {
    Object.defineProperty(globalThis, name, { value: win[name], configurable: true, writable: true });
  }
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  lib = await import(pathToFileURL(join(out, "entry.js")).href);
  lib.setWorkspace("time-teste");
});

after(async () => {
  globalThis.fetch = realFetch;
  globalThis.MessageChannel = RealChannel;
  for (const c of channels) {
    c.port1.close();
    c.port2.close();
  }
  rmSync(out, { recursive: true, force: true });
  await win?.happyDOM.close();
});

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const status = (extra = {}) => ({ enabled: true, workspaceEnabled: true, creditEnabled: true, balanceMicro: 5_000_000, grantedMicro: 5_000_000, ownKeyAvailable: true, hasOwnKey: false, ownKeyHint: "", visionEnabled: true, ...extra });

/** Monta o painel com um desenho vazio e um servidor que responde `answers`, em ordem. */
const openPanel = async (answers = [], credit = {}) => {
  const sent = [];
  globalThis.fetch = async (path, init = {}) => {
    if (path === "/api/w/time-teste/ai/status") return json(status(credit));
    if (path === "/api/w/time-teste/scenes/cena/chat") {
      sent.push(JSON.parse(init.body));
      const next = answers.shift();
      return next instanceof Response ? next : json(next);
    }
    return new Response("{}", { status: 404 });
  };
  const changes = [];
  const engine = { elements: () => [], appState: () => ({ selectedElementIds: {} }), select: () => {}, applyDiagram: (m) => changes.push(m), patchElements: () => {} };
  const chat = new lib.Conversation({ engine: () => engine, ask: (body) => lib.api.chat("cena", body) });
  const host = document.createElement("div");
  document.body.append(host);
  const heard = [];
  const listen = (e) => heard.push(e.key);
  for (const type of ["keydown", "keyup"]) document.addEventListener(type, listen);
  const reactRoot = lib.createRoot(host);
  await lib.act(async () => reactRoot.render(lib.createElement(lib.ChatPanel, { chat, selection: "", hasDiagram: true })));
  await lib.act(async () => {});
  const field = () => host.querySelector("textarea");
  const button = (text) => [...host.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent).includes(text));
  const press = (el, key, more = {}) =>
    lib.act(async () => {
      for (const type of ["keydown", "keyup"]) el.dispatchEvent(new KeyboardEvent(type, { key, bubbles: true, cancelable: true, ...more }));
    });
  const type = (value) =>
    lib.act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(field(), value);
      field().dispatchEvent(new Event("input", { bubbles: true }));
    });
  const say = async (value) => {
    await type(value);
    await press(field(), "Enter");
    for (let i = 0; i < 8; i++) await lib.act(async () => new Promise((ok) => setTimeout(ok, 0)));
  };
  const unmount = async () => {
    for (const type of ["keydown", "keyup"]) document.removeEventListener(type, listen);
    await lib.act(async () => reactRoot.unmount());
    host.remove();
  };
  return { host, chat, sent, changes, heard, field, button, press, type, say, unmount };
};

test("o que a IA escreve aparece como texto: nem HTML, nem link, nem formatação", async () => {
  const say = '<img src=x onerror="alert(1)"><a href="http://mau.test">clique</a> [aqui](javascript:alert(1)) http://mau.test **negrito** <script>alert(2)</script>';
  const ui = await openPanel([{ say }]);
  await ui.say("oi");
  const log = ui.host.querySelector('[role="log"]');
  assert.ok(log.textContent.includes(say), "o texto está lá, como veio");
  assert.equal(log.querySelectorAll("img, a, script, strong, b, iframe").length, 0);
  await ui.unmount();
});

test("Enter envia, Shift+Enter e a composição não; o que a fala leva é o código, a seleção e as falas de antes", async () => {
  const ui = await openPanel([{ say: "Olá." }, { say: "Oi de novo." }]);
  await ui.type("oi");
  await ui.press(ui.field(), "Enter", { shiftKey: true });
  await ui.press(ui.field(), "Enter", { isComposing: true });
  assert.equal(ui.sent.length, 0);
  await ui.say("oi");
  await ui.say("e agora?");
  assert.deepEqual(ui.sent[1], { message: "e agora?", dsl: "", selection: { nodes: [], groups: [], edges: [], loose: 0 }, turns: [{ who: "person", text: "oi" }, { who: "draw", text: "Olá." }] });
  assert.equal(ui.field().value, "");
  assert.equal(ui.changes.length, 0);
  await ui.unmount();
});

test("nenhuma tecla do painel chega ao documento, onde o canvas escuta: no campo ou num botão", async () => {
  const ui = await openPanel();
  for (const el of [ui.field(), ui.button("Ponha um cache")]) for (const key of ["Delete", "Backspace", "Escape", "Tab", "ArrowLeft", "ArrowDown", "a"]) await ui.press(el, key);
  assert.deepEqual(ui.heard, []);
  await ui.unmount();
});

test("com a IA desligada no workspace o painel diz o que fazer, e não se escreve nele", async () => {
  const ui = await openPanel([], { workspaceEnabled: false });
  assert.match(ui.host.textContent, /A IA está desligada neste workspace\. Quem administra pode ligá-la nas Configurações\./);
  assert.ok(ui.host.querySelector('a[href="/?view=configuracoes"]'));
  assert.ok(ui.field().disabled && ui.button("Enviar").disabled);
  assert.equal(ui.button("Ponha um cache"), undefined);
  await ui.unmount();
});

test("limite, crédito e desligar no meio da conversa: uma frase em português, e a fala volta ao campo", async () => {
  const no = (status, body) => json(body, status);
  const ui = await openPanel([
    no(429, { error: "too many AI requests in a short time" }),
    no(402, { error: "AI credit is used up: add your own API key in Settings", code: "credit_exhausted" }),
    no(403, { error: "the AI is turned off in this workspace" }),
    no(503, { error: "the AI of this server reached its spending limit for today: try again tomorrow, or add your own API key in Settings", code: "ai_daily_limit" }),
    no(422, { error: "x", code: "invalid_edit", problems: ["A edição com IA ainda não vale para a raia: mude o código no painel."] }),
  ]);
  for (const want of [/Muitas falas em pouco tempo/, /O crédito de IA do workspace acabou/, /A IA está desligada neste workspace/, /limite de gasto de hoje/, /ainda não vale para a raia: mude o código no painel/]) {
    await ui.say("põe um cache");
    const last = [...ui.host.querySelectorAll("[data-who]")].at(-1).textContent;
    assert.match(last, want);
    assert.doesNotMatch(last, /\bAI\b|too many|spending/);
    assert.equal(ui.field().value, "põe um cache");
  }
  assert.equal(ui.changes.length, 0);
  await ui.unmount();
});

test("fechar o painel guarda as falas enquanto o desenho está aberto; a conversa não vai para o armazenamento do navegador", async () => {
  const ui = await openPanel([{ say: "Olá." }]);
  await ui.say("minha fala");
  await ui.unmount();
  assert.deepEqual(ui.chat.get().entries.map((e) => e.text), ["minha fala", "Olá."]);
  for (const s of [win.localStorage, win.sessionStorage]) assert.doesNotMatch(JSON.stringify(Object.entries(s)), /minha fala|Olá/);
});
