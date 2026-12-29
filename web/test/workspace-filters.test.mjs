// Busca, filtro e ordem nas telas do workspace (#497). As telas rodam de verdade (React) num DOM de teste
// (`happy-dom`); só o servidor é simulado.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { pathToFileURL } from "node:url";

import { Window } from "happy-dom";

const root = new URL("..", import.meta.url).pathname;
const out = mkdtempSync(join(tmpdir(), "workspace-filters-"));
const realFetch = globalThis.fetch;
let lib;
let win;
const channels = [];
const RealChannel = globalThis.MessageChannel;
globalThis.MessageChannel = class extends RealChannel {
  constructor() {
    super();
    channels.push(this);
  }
};

before(async () => {
  const bundled = spawnSync(process.execPath, [join(root, "test/support/bundle.mjs"), root, "test/support/filters-entry.tsx", out], { encoding: "utf8" });
  assert.equal(bundled.status, 0, bundled.stderr);
  win = new Window({ url: "http://draw.test/w/time-teste" });
  for (const name of ["window", "document", "navigator", "HTMLElement", "HTMLDialogElement", "HTMLInputElement", "HTMLSelectElement", "Node", "Event", "KeyboardEvent", "MouseEvent", "PopStateEvent", "MutationObserver", "getComputedStyle", "localStorage", "location", "history", "sessionStorage"]) {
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

const person = (id, name, role, extra = {}) => ({ id, email: `${id}@exemplo.test`, name, role, lastSeenAt: new Date().toISOString(), title: "", team: "", avatarKind: "initials", avatarColor: "", avatarVersion: 0, ...extra });
const meWith = (role = "owner", user = person("eu", "Eu", "admin")) => {
  const workspaces = lib.readWorkspaces([{ id: "1", slug: "time-teste", name: "Time", status: "active", role }]);
  return { user, features: { ai: false, email: false }, workspaces, workspace: workspaces[0], retention: { trashDays: 0, autoVersionDays: 0 } };
};

const mount = async (element) => {
  const host = document.createElement("div");
  document.body.append(host);
  const reactRoot = lib.createRoot(host);
  await lib.act(async () => reactRoot.render(element));
  await lib.act(async () => {});
  return { host, render: (next) => lib.act(async () => reactRoot.render(next)), unmount: () => lib.act(async () => reactRoot.unmount()).then(() => host.remove()) };
};

/** Escreve num campo como a pessoa: o React só percebe pelo setter do protótipo mais o evento. */
const fill = (el, value) =>
  lib.act(async () => {
    const proto = el.tagName === "SELECT" ? win.HTMLSelectElement : win.HTMLInputElement;
    Object.getOwnPropertyDescriptor(proto.prototype, "value").set.call(el, value);
    el.dispatchEvent(new win.Event(el.tagName === "SELECT" ? "change" : "input", { bubbles: true }));
  });
const click = (el) => lib.act(async () => el.click());
const key = (el, k, extra = {}) => lib.act(async () => void el.dispatchEvent(new win.KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...extra })));
const buttonNamed = (inside, name) => [...inside.querySelectorAll("button")].find((b) => b.textContent.trim() === name);
const field = (inside, label) => inside.querySelector(`input[aria-label="${label}"]`);

// ---------------------------------------------------------------- barra lateral

const COLLECTIONS = ["Arquitetura", "Produção", "PRODUTO", "Integrações", "Vendas", "Marketing", "Jurídico", "Time de Dados"];
const collections = (n) => COLLECTIONS.slice(0, n).map((name, i) => ({ id: `c${i}`, name, sceneCount: i }));
const sidebar = (cols) =>
  lib.createElement(lib.Sidebar, { me: meWith(), view: { kind: "all" }, collections: cols, counts: {}, canEdit: true, open: true, onView: () => {}, onNewCollection: () => {}, onWorkspace: () => {}, onNewWorkspace: () => {}, onPlatform: () => {} });
const shownCollections = (host) => [...host.querySelectorAll("button")].map((b) => b.textContent.replace(/\d+$/, "")).filter((name) => COLLECTIONS.includes(name));

test("barra lateral: o campo de buscar coleção aparece a partir de 8 coleções", async () => {
  for (const n of [0, 1, 7]) {
    const view = await mount(sidebar(collections(n)));
    assert.equal(field(view.host, "Buscar coleção"), null, `${n} coleções`);
    assert.equal(shownCollections(view.host).length, n);
    await view.unmount();
  }
  const view = await mount(sidebar(collections(8)));
  assert.ok(field(view.host, "Buscar coleção"));
  assert.equal(shownCollections(view.host).length, 8);
  await view.unmount();
});

test("barra lateral: a busca filtra por nome sem acento nem caixa, e sem resultado oferece limpar", async () => {
  const view = await mount(sidebar(collections(8)));
  const search = () => field(view.host, "Buscar coleção");
  await fill(search(), "produ");
  assert.deepEqual(shownCollections(view.host), ["Produção", "PRODUTO"]);
  await fill(search(), "integracoes");
  assert.deepEqual(shownCollections(view.host), ["Integrações"]);
  await fill(search(), "zzz");
  assert.deepEqual(shownCollections(view.host), []);
  assert.ok(view.host.textContent.includes("Nada encontrado"));
  assert.ok(!view.host.textContent.includes("Nenhuma coleção ainda"));
  await click(buttonNamed(view.host, "Limpar busca"));
  assert.equal(search().value, "");
  assert.equal(shownCollections(view.host).length, 8);
  // As outras entradas da barra não são filtradas.
  await fill(search(), "zzz");
  for (const name of ["Todos os desenhos", "Lixeira", "Membros"]) assert.ok(view.host.textContent.includes(name), name);
  // Esc com texto limpa a busca; o campo fica.
  await key(search(), "Escape");
  assert.equal(search().value, "");
  await view.unmount();
});

test("barra lateral: menos de 8 coleções depois de buscar mostra todas", async () => {
  const view = await mount(sidebar(collections(8)));
  await fill(field(view.host, "Buscar coleção"), "vendas");
  await view.render(sidebar(collections(7)));
  assert.equal(field(view.host, "Buscar coleção"), null);
  assert.equal(shownCollections(view.host).length, 7, "o texto que sobrou não esconde coleção sem campo para apagá-lo");
  await view.unmount();
});
