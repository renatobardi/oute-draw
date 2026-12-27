// O aceite no navegador (#298): sem documentos publicados nada muda; com eles, a tela do workspace não monta
// antes do aceite; publicados com o app aberto, o pedido vem por cima e a tela de trás continua montada; e o
// que o servidor manda (o e-mail, a versão) é texto. As telas rodam de verdade; só o servidor é simulado.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, beforeEach, test } from "node:test";
import { pathToFileURL } from "node:url";

import { Window } from "happy-dom";

const root = new URL("..", import.meta.url).pathname;
const out = mkdtempSync(join(tmpdir(), "legal-"));
const realFetch = globalThis.fetch;
const channels = [];
const RealChannel = globalThis.MessageChannel;
globalThis.MessageChannel = class extends RealChannel {
  constructor() {
    super();
    channels.push(this);
  }
};
let lib;
let win;
let screen;

before(async () => {
  const bundled = spawnSync(process.execPath, [join(root, "test/support/bundle.mjs"), root, "test/support/legal-entry.tsx", out], { encoding: "utf8" });
  assert.equal(bundled.status, 0, bundled.stderr);
  win = new Window({ url: "http://draw.test/w/time-teste" });
  for (const name of ["window", "document", "navigator", "HTMLElement", "HTMLDialogElement", "Node", "Event", "KeyboardEvent", "MouseEvent", "MutationObserver", "getComputedStyle", "localStorage"]) {
    Object.defineProperty(globalThis, name, { value: win[name], configurable: true, writable: true });
  }
  lib = await import(pathToFileURL(join(out, "entry.js")).href);
});

after(async () => {
  screen?.unmount();
  globalThis.fetch = realFetch;
  globalThis.MessageChannel = RealChannel;
  for (const c of channels) {
    c.port1.close();
    c.port2.close();
  }
  rmSync(out, { recursive: true, force: true });
  await win?.happyDOM.close();
});

const HOSTILE = '<img src=x onerror="window.pwned=1"><b class="injetado">x</b>@exemplo.test';
let server;
let calls;
let inflight = 0;
beforeEach(() => {
  screen?.unmount();
  document.head.innerHTML = "";
  document.body.innerHTML = "<div id=root></div>";
  server = { version: "2026-12-23", accepted: false };
  calls = [];
  inflight = 0;
  globalThis.fetch = async (path, init) => {
    inflight++;
    try {
      return await answer(path, init);
    } finally {
      inflight--;
    }
  };
});

const answer = async (path, { method = "GET", body } = {}) => {
  {
    calls.push(`${method} ${path}`);
    const json = (b, status = 200) => new Response(JSON.stringify(b), { status, headers: { "Content-Type": "application/json" } });
    if (path === "/api/me") return json({ user: { id: "eu", email: HOSTILE, name: HOSTILE, role: "admin" }, features: {}, workspaces: [], ...(server.version && { legal: { version: server.version, accepted: server.accepted } }) });
    if (path === "/api/legal/accept") {
      if (JSON.parse(body).version !== server.version) return json({ error: "the documents have another version now: read it and accept again" }, 409);
      server.accepted = true;
      return new Response(null, { status: 204 });
    }
    return json({ error: "x", code: "legal_acceptance_required" }, 403);
  }
};

const publish = (version) => (document.head.innerHTML = `<meta name="draw-legal" content="${version}">`);
const mounts = { n: 0 };
const Behind = () => {
  return lib.createElement("p", { ref: (el) => el && mounts.n++ }, "desenho aberto");
};
// Espera a tela assentar: nenhum pedido em curso e o conteúdo igual por três verificações seguidas. Um tempo
// fixo de 40 ms falhava com a máquina carregada: a tela ainda não tinha atualizado quando o teste conferia (#477).
const wait = async () => {
  let last = null;
  let same = 0;
  const limit = Date.now() + 10_000;
  while (same < 3 && Date.now() < limit) {
    await new Promise((r) => setTimeout(r, 20));
    const now = `${inflight}|${document.body.textContent}|${document.querySelector("dialog")?.open}`;
    same = inflight === 0 && now === last ? same + 1 : 0;
    last = now;
  }
};
const show = async (active = true) => {
  mounts.n = 0;
  screen = lib.createRoot(document.getElementById("root"));
  lib.flushSync(() => screen.render(lib.createElement(lib.LegalGate, { active }, lib.createElement(Behind))));
  await wait();
};
const text = () => document.body.textContent;
const button = (name) => [...document.querySelectorAll("button")].find((b) => b.textContent === name);

test("sem documentos publicados: a tela abre direto, sem pedido a mais e sem links", async () => {
  await show();
  assert.match(text(), /desenho aberto/);
  assert.deepEqual(calls, []);
  lib.flushSync(() => screen.render(lib.createElement(lib.LegalLinks)));
  assert.equal(document.querySelectorAll("a").length, 0);
  // Uma marca que não é uma data não vira link nem versão.
  publish("javascript:alert(1)");
  lib.flushSync(() => screen.render(lib.createElement(lib.LegalLinks, { key: "outra" })));
  assert.equal(document.querySelectorAll("a").length, 0);
});

test("com eles, a tela do workspace só monta depois do aceite, e o e-mail hostil é texto", async () => {
  publish("2026-12-23");
  await show();
  assert.equal(mounts.n, 0);
  assert.match(text(), /Termos e privacidade/);
  assert.match(text(), /Versão de 23\/12\/2026/);
  assert.ok(text().includes(HOSTILE));
  assert.equal(document.querySelectorAll("img, .injetado").length, 0);
  assert.equal(window.pwned, undefined);
  button("Li e aceito").click();
  await wait();
  assert.equal(mounts.n, 1);
  assert.doesNotMatch(text(), /Termos e privacidade/);
  assert.deepEqual(calls, ["GET /api/me", "POST /api/legal/accept", "GET /api/me"]);
});

test("quem já aceitou, e a tela que não pede login, não veem o pedido", async () => {
  publish("2026-12-23");
  await show(false);
  assert.match(text(), /desenho aberto/);
  assert.deepEqual(calls, []);
  screen.unmount();
  document.body.innerHTML = "<div id=root></div>";
  server.accepted = true;
  await show();
  assert.doesNotMatch(text(), /Li e aceito/);
  assert.equal(mounts.n, 1);
});

test("publicados com o app aberto: a recusa do servidor traz o pedido por cima, e a tela de trás não desmonta", async () => {
  await show();
  assert.equal(mounts.n, 1);
  await assert.rejects(lib.api.profile(), (e) => e.code === "legal_acceptance_required");
  await wait();
  assert.ok(document.querySelector("dialog")?.open);
  assert.equal(document.querySelector('[aria-label="Fechar"]'), null);
  assert.match(text(), /desenho aberto/);
  win.dispatchEvent(new win.KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
  assert.ok(document.querySelector("dialog")?.open);
  button("Li e aceito").click();
  await wait();
  assert.equal(document.querySelector("dialog"), null);
  assert.equal(mounts.n, 1);
});

test("a versão mudou enquanto a pessoa lia: nada é aceito, e a tela mostra a nova", async () => {
  publish("2026-12-23");
  await show();
  server.version = "2027-03-01";
  button("Li e aceito").click();
  await wait();
  assert.equal(server.accepted, false);
  assert.equal(mounts.n, 0);
  assert.match(text(), /Os documentos mudaram enquanto você lia/);
  assert.match(text(), /Versão de 01\/03\/2027/);
});
