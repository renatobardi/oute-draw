// O link de compartilhamento no navegador (#291): o que vai no endereço da conexão ao vivo, a prova da senha que
// vence com o desenho aberto e o link cujo endereço o servidor não consegue mais mostrar.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { pathToFileURL } from "node:url";

import { Window } from "happy-dom";

const root = new URL("..", import.meta.url).pathname;
const out = mkdtempSync(join(tmpdir(), "link-"));
const realFetch = globalThis.fetch;
const RealChannel = globalThis.MessageChannel;
const channels = [];
globalThis.MessageChannel = class extends RealChannel {
  constructor() {
    super();
    channels.push(this);
  }
};
let lib;
let win;
let sockets = [];

class FakeSocket {
  static OPEN = 1;
  constructor(url, protocols) {
    this.url = String(url);
    this.protocols = protocols;
    sockets.push(this);
  }
  close() {
    this.onclose?.();
  }
}

before(async () => {
  const bundled = spawnSync(process.execPath, [join(root, "test/support/bundle.mjs"), root, "test/support/link-entry.tsx", out], { encoding: "utf8" });
  assert.equal(bundled.status, 0, bundled.stderr);
  win = new Window({ url: "https://draw.test/s/tok" });
  for (const name of ["window", "document", "navigator", "location", "HTMLElement", "HTMLDialogElement", "Node", "Event", "KeyboardEvent", "MouseEvent", "MutationObserver", "getComputedStyle", "localStorage"]) {
    Object.defineProperty(globalThis, name, { value: win[name], configurable: true, writable: true });
  }
  globalThis.WebSocket = FakeSocket;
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

test("o endereço da conexão ao vivo não leva a prova nem o nome", () => {
  const door = lib.linkDoor("tok", "Ana Souza", "1790000000.prova");
  sockets = [];
  lib.sceneApi(door).openLive();
  assert.equal(sockets[0].url, "wss://draw.test/api/public/s/tok/ws");
  assert.deepEqual(sockets[0].protocols, ["oute-draw", "name.QW5hIFNvdXph", "access.1790000000.prova"]);
  door.renew("1800000000.nova");
  lib.sceneApi(door).openLive();
  assert.equal(sockets[1].url, sockets[0].url);
  assert.ok(sockets[1].protocols.includes("access.1800000000.nova"));
  // O membro não manda nada: quem o identifica é o login.
  lib.sceneApi(lib.memberDoor("d1", "time-teste")).openLive();
  assert.equal(sockets[2].protocols, undefined);
  assert.doesNotMatch(sockets[2].url, /\?/);
});

test("prova vencida: qualquer pedido recusado avisa, e a renovada vai no seguinte pela mesma porta", async () => {
  let asked = 0;
  const door = lib.linkDoor("tok", "Ana", "1.velha", () => asked++);
  const api = lib.sceneApi(door);
  const seen = [];
  globalThis.fetch = async (_url, init) => {
    seen.push(init.headers["X-Share-Access"]);
    return seen.at(-1) === "2.nova" ? json({ version: 2, changed: true }) : json({ error: "Unauthorized" }, 401);
  };
  await assert.rejects(api.save({ elements: [] }), { status: 401 });
  assert.equal(asked, 1);
  door.renew("2.nova");
  await api.save({ elements: [] });
  assert.deepEqual(seen, ["1.velha", "2.nova"]);
  assert.equal(asked, 1);

  // A conexão ao vivo recusada pergunta por um pedido comum; a que chegou a abrir, não.
  door.renew("1.velha");
  sockets = [];
  const collab = new lib.Collab(api, () => {}, () => {});
  sockets[0].onclose();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(asked, 2);
  await new Promise((r) => setTimeout(r, 600));
  sockets[1].onmessage({ data: JSON.stringify({ t: "hello", id: "x", peers: [] }) });
  sockets[1].onclose();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(asked, 2);
  collab.close();

  // Link sem senha: um 401 não abre pergunta nenhuma.
  let open = 0;
  await assert.rejects(lib.sceneApi(lib.linkDoor("tok", "Ana", "", () => open++)).load(), { status: 401 });
  assert.equal(open, 0);
});

test("Compartilhar: o link cujo endereço não abre diz isso, sem endereço errado para copiar, e pode ser revogado", async () => {
  const link = (id, token) => ({ id, token, mode: "view", hasPassword: false, expiresAt: null, createdAt: new Date().toISOString() });
  globalThis.fetch = async (url) => json(String(url).endsWith("/shares") ? [link("a", ""), link("b", "tok-b")] : [{ id: "c", token: "", createdAt: "" }, { id: "d", token: "tok-d", createdAt: "" }]);
  const host = document.createElement("div");
  document.body.append(host);
  const app = lib.createRoot(host);
  await lib.act(async () => app.render(lib.createElement(lib.ShareDialog, { sceneId: "s", title: "Fluxo", canEdit: true, onClose: () => {} })));
  await lib.act(async () => {});
  const text = document.body.textContent;
  assert.equal(text.split("o endereço não pode mais ser mostrado").length - 1, 2);
  assert.match(text, /https:\/\/draw\.test\/s\/tok-b/);
  assert.doesNotMatch(document.body.innerHTML, /\/s\/(["<?]|undefined|\/embed)/);
  const labels = [...document.querySelectorAll("button")].map((b) => b.getAttribute("aria-label") ?? b.textContent);
  assert.equal(labels.filter((l) => l === "Copiar link").length, 1);
  assert.equal(labels.filter((l) => l === "Copiar Markdown").length, 1);
  assert.equal(labels.filter((l) => l === "Revogar").length, 4);
  await lib.act(async () => app.unmount());
});
