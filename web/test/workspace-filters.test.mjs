// Busca, filtro e ordem nas telas do workspace (#497). As telas rodam de verdade (React) num DOM de teste
// (`happy-dom`); só o servidor é simulado.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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

const COLLECTIONS = ["Arquitetura", "Produção", "PRODUTO", "Integração", "Vendas", "Marketing", "Jurídico", "Time de Dados"];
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
  await fill(search(), "integracao");
  assert.deepEqual(shownCollections(view.host), ["Integração"]);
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

// ---------------------------------------------------------------- o botão de ordem e filtro

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const toolsButton = (host) => host.querySelector('button[aria-label^="Ordenar e filtrar"], button[aria-label^="Filtrar"]');
const tools = async (host) => {
  if (toolsButton(host).getAttribute("aria-expanded") !== "true") await click(toolsButton(host));
  return host.querySelector(`[role="group"][aria-label="${toolsButton(host).title}"]`);
};
/** O campo do painel pelo rótulo, abrindo o painel se preciso. */
const tool = async (host, label, kind = "select") => {
  const panel = await tools(host);
  return [...panel.querySelectorAll("label")].find((l) => l.firstChild.textContent === label)?.querySelector(kind);
};
const options = (select) => [...select.querySelectorAll("option")].map((o) => o.textContent);
/** A primeira célula de cada linha da primeira tabela. */
const firstCells = (host, pick) => [...(host.querySelector("table")?.querySelectorAll("tbody tr") ?? [])].map(pick);

// ---------------------------------------------------------------- membros

const people = [
  person("eu", "Érica", "owner", { joinedAt: "2026-03-01T00:00:00Z", email: "erica@exemplo.test" }),
  person("bruno", "bruno", "editor", { joinedAt: "2026-01-01T00:00:00Z" }),
  person("ana", "Ana", "viewer", { joinedAt: "2026-02-01T00:00:00Z", email: "ana.souza@exemplo.test" }),
];
const members = async () => {
  globalThis.fetch = async () => json([]);
  const view = await mount(lib.createElement(lib.Members, { me: meWith("owner", people[0]), users: people, onChanged: () => {}, onLeft: () => {} }));
  return { ...view, names: () => firstCells(view.host, (tr) => tr.querySelector("td span span").textContent), search: () => field(view.host, "Buscar por nome ou e-mail") };
};

test("membros: por nome ao abrir; busca por nome e e-mail sem acento; filtro por papel; ordem por entrada", async () => {
  const view = await members();
  assert.deepEqual(view.names(), ["Ana", "bruno", "Érica"]);
  await fill(view.search(), "erica");
  assert.deepEqual(view.names(), ["Érica"]);
  await fill(view.search(), "SOUZA");
  assert.deepEqual(view.names(), ["Ana"]);
  await fill(view.search(), "");

  const role = await tool(view.host, "Papel");
  assert.deepEqual(options(role), ["Todos", "Dono", "Admin", "Editor", "Leitor"]);
  await fill(role, "editor");
  assert.deepEqual(view.names(), ["bruno"]);
  assert.match(toolsButton(view.host).getAttribute("aria-label"), /1 em uso/);
  await fill(await tool(view.host, "Papel"), "");
  const order = await tool(view.host, "Ordenar por");
  assert.deepEqual(options(order), ["Nome de A a Z", "Entrada mais recente"]);
  await fill(order, "joined");
  assert.deepEqual(view.names(), ["Érica", "Ana", "bruno"]);
  await view.unmount();
});

test("membros: sem resultado, o vazio de sempre; limpar a busca e limpar os filtros", async () => {
  const view = await members();
  await fill(view.search(), "zzz");
  assert.ok(view.host.textContent.includes("Nada encontrado"));
  assert.deepEqual(view.names(), []);
  await click(buttonNamed(view.host, "Limpar busca"));
  assert.equal(view.names().length, 3);
  await fill(await tool(view.host, "Papel"), "admin");
  assert.ok(view.host.textContent.includes("Nada encontrado"));
  await click(buttonNamed(view.host, "Limpar filtros"));
  assert.equal(view.names().length, 3);
  await view.unmount();
});

test("o painel de ordem e filtro: abre no primeiro campo, fecha por Esc, pelo botão, por clique fora e quando o foco sai", async () => {
  const view = await members();
  const button = toolsButton(view.host);
  const open = () => button.getAttribute("aria-expanded") === "true";
  const panel = () => view.host.querySelector('[role="group"][aria-label="Ordenar e filtrar"]');
  assert.equal(panel(), null);
  await click(button);
  assert.ok(open());
  assert.equal(document.activeElement, panel().querySelector("select"), "o foco entra no primeiro campo");
  // Delete e setas no painel não fecham nem mudam a lista.
  for (const k of ["Delete", "ArrowDown", "ArrowUp", "Tab"]) await key(document.activeElement, k);
  assert.ok(open());
  assert.equal(view.names().length, 3);
  await key(document.activeElement, "Escape");
  assert.ok(!open());
  assert.equal(panel(), null);
  assert.equal(document.activeElement, button, "o foco volta ao botão");

  await click(button);
  await click(button);
  assert.ok(!open(), "o próprio botão fecha");

  await click(button);
  await lib.act(async () => void document.body.dispatchEvent(new win.Event("pointerdown", { bubbles: true })));
  assert.ok(!open(), "clique fora fecha");

  await click(button);
  await lib.act(async () => void panel().querySelector("select").dispatchEvent(new win.Event("pointerdown", { bubbles: true })));
  assert.ok(open(), "clique dentro não fecha");
  await lib.act(async () => view.search().focus());
  assert.ok(!open(), "o foco que sai fecha");
  await view.unmount();
});

// ---------------------------------------------------------------- tokens

const apiToken = (id, name, createdAt, lastUsedAt, extra = {}) => ({ id, userEmail: "eu@exemplo.test", name, hint: "abcd", scopes: ["read"], createdAt, lastUsedAt, expiresAt: "2099-01-01T00:00:00Z", revokedAt: null, ...extra });
const TOKENS = [
  apiToken("1", "agente", "2026-12-01T00:00:00Z", null),
  apiToken("2", "Cópia noturna", "2026-10-01T00:00:00Z", "2026-12-20T00:00:00Z"),
  apiToken("3", "Antigo", "2026-01-01T00:00:00Z", "2026-12-28T00:00:00Z", { expiresAt: "2026-06-01T00:00:00Z" }),
  apiToken("4", "Velho revogado", "2026-11-01T00:00:00Z", null, { revokedAt: "2026-11-02T00:00:00Z" }),
];
const tokensScreen = async (list) => {
  globalThis.fetch = async (path) => json(String(path).includes("/tokens/calls") ? [] : list);
  const view = await mount(lib.createElement(lib.Tokens, { me: meWith(), onGuide: () => {} }));
  return { ...view, names: () => firstCells(view.host, (tr) => tr.querySelector("td span span").textContent), search: () => field(view.host, "Buscar token") };
};

test("tokens: busca por nome sem acento; filtro por situação; ordem por criação e por último uso", async () => {
  const view = await tokensScreen(TOKENS);
  assert.deepEqual(view.names(), ["agente", "Cópia noturna", "Antigo", "Velho revogado"]);
  await fill(view.search(), "COPIA");
  assert.deepEqual(view.names(), ["Cópia noturna"]);
  await fill(view.search(), "");
  const state = await tool(view.host, "Situação");
  assert.deepEqual(options(state), ["Todas", "Ativo", "Revogado", "Vencido"]);
  for (const [value, want] of [["ativo", ["agente", "Cópia noturna"]], ["vencido", ["Antigo"]], ["revogado", ["Velho revogado"]]]) {
    await fill(await tool(view.host, "Situação"), value);
    assert.deepEqual(view.names(), want, value);
  }
  await fill(await tool(view.host, "Situação"), "");
  const order = await tool(view.host, "Ordenar por");
  assert.deepEqual(options(order), ["Criação mais recente", "Último uso"]);
  await fill(order, "used");
  assert.deepEqual(view.names(), ["Antigo", "Cópia noturna", "agente", "Velho revogado"]);
  await view.unmount();
});

test("tokens: sem resultado, o vazio de sempre; sem token nenhum, não há o que buscar", async () => {
  const view = await tokensScreen(TOKENS);
  await fill(view.search(), "zzz");
  assert.ok(view.host.textContent.includes("Nada encontrado"));
  assert.equal(view.host.querySelector("table"), null);
  await click(buttonNamed(view.host, "Limpar busca"));
  assert.equal(view.names().length, 4);
  await fill(await tool(view.host, "Situação"), "vencido");
  await fill(view.search(), "agente");
  await click(buttonNamed(view.host, "Limpar busca"));
  assert.deepEqual(view.names(), ["Antigo"], "o filtro continua");
  await view.unmount();

  const none = await tokensScreen([]);
  assert.ok(none.host.textContent.includes("Nenhum token ainda"));
  assert.equal(none.search(), null);
  assert.equal(toolsButton(none.host), null);
  await none.unmount();
});

// ---------------------------------------------------------------- auditoria

const line = (id, extra = {}) => ({ id, at: "2026-12-20T12:00:00Z", action: "scene.trashed", actor: "Érica", actorEmail: "erica@exemplo.test", targetKind: "scene", targetId: id, target: `Desenho ${id}`, detail: {}, ip: "192.0.2.1", ...extra });
/** A auditoria com um servidor que guarda cada pedido; `answer` diz o que volta. */
/** Quem tem linhas no registro, como o servidor diz: "Longe" saiu e não está na primeira página. */
const ACTED = [
  { id: "longe", name: "Longe", email: "longe@exemplo.test" },
  { id: "saiu", name: "Saiu", email: "saiu@exemplo.test" },
];
const auditScreen = async (answer = () => ({ events: [line("1")], next: "", people: ACTED }), users = people) => {
  const asked = [];
  globalThis.fetch = async (path) => {
    const url = new URL(String(path), "http://draw.test");
    assert.equal(url.pathname, "/api/w/time-teste/audit");
    asked.push(url.searchParams);
    return json(await answer(url.searchParams));
  };
  const view = await mount(lib.createElement(lib.Audit, { users }));
  return { ...view, asked, last: () => Object.fromEntries(asked.at(-1)), rows: () => firstCells(view.host, (tr) => tr.querySelectorAll("td")[2].textContent) };
};

test("auditoria: não há ordem a escolher, e o botão diz só 'Filtrar'", async () => {
  const view = await auditScreen();
  assert.equal(toolsButton(view.host).getAttribute("aria-label"), "Filtrar");
  assert.equal(toolsButton(view.host).textContent, "Filtrar");
  await click(toolsButton(view.host));
  assert.equal(view.host.querySelector('[role="group"]').getAttribute("aria-label"), "Filtrar");
  await view.unmount();
});

test("auditoria: ação, pessoa e período vão no pedido ao servidor", async () => {
  const view = await auditScreen();
  assert.deepEqual(view.last(), {});
  const action = await tool(view.host, "Ação");
  assert.ok(options(action).includes("Criou um link"));
  await fill(action, "link.created");
  assert.deepEqual(view.last(), { action: "link.created" });
  const who = await tool(view.host, "Pessoa");
  // Os membros e quem tem linhas no registro, mesmo já fora do workspace e longe da primeira página.
  assert.deepEqual(options(who), ["Qualquer pessoa", "Ana (ana.souza@exemplo.test)", "bruno (bruno@exemplo.test)", "Érica (erica@exemplo.test)", "Longe (longe@exemplo.test)", "Saiu (saiu@exemplo.test)"]);
  await fill(who, "saiu");
  assert.deepEqual(view.last(), { action: "link.created", actor: "saiu" });
  await fill(await tool(view.host, "De", "input"), "2026-12-01");
  await fill(await tool(view.host, "Até", "input"), "2026-12-10");
  assert.deepEqual(view.last(), { action: "link.created", actor: "saiu", from: new Date(2026, 11, 1).toISOString(), to: new Date(2026, 11, 11).toISOString() });
  assert.match(toolsButton(view.host).getAttribute("aria-label"), /4 em uso/);
  assert.equal(toolsButton(view.host).getAttribute("aria-expanded"), "true", "escolher não fecha o painel");
  await view.unmount();
});

test("auditoria: 'Carregar mais' e a atualização sozinha pedem com o mesmo filtro", async () => {
  const view = await auditScreen((q) => (q.get("before") ? { events: [line("3")], next: "" } : { events: [line("1")], next: "1_a" }));
  await fill(await tool(view.host, "Ação"), "scene.trashed");
  await click(toolsButton(view.host));
  await click(buttonNamed(view.host, "Carregar mais"));
  assert.deepEqual(view.last(), { action: "scene.trashed", before: "1_a" });
  assert.deepEqual(view.rows(), ["Desenho 1", "Desenho 3"]);
  await view.unmount();

  const fresh = await auditScreen();
  await fill(await tool(fresh.host, "Ação"), "link.created");
  await click(toolsButton(fresh.host));
  await lib.act(async () => document.activeElement?.blur());
  const before = fresh.asked.length;
  await lib.act(async () => void win.dispatchEvent(new win.Event("focus")));
  await lib.act(async () => {});
  assert.equal(fresh.asked.length, before + 1, "a janela que volta pede de novo");
  assert.deepEqual(fresh.last(), { action: "link.created" });
  await fresh.unmount();
});

test("auditoria: filtro sem resultado diz 'Nada encontrado' e limpa; a resposta do filtro antigo não aparece", async () => {
  let release;
  const held = new Promise((r) => (release = r));
  const view = await auditScreen(async (q) => {
    if (q.get("action") === "link.created") {
      await held;
      return { events: [line("velha")], next: "" };
    }
    if (q.get("action") === "token.created") return { events: [], next: "" };
    return { events: [line("1")], next: "" };
  });
  await fill(await tool(view.host, "Ação"), "link.created");
  await fill(await tool(view.host, "Ação"), "token.created");
  await lib.act(async () => release());
  await lib.act(async () => new Promise((r) => setTimeout(r, 10)));
  assert.ok(view.host.textContent.includes("Nada encontrado"));
  assert.ok(!view.host.textContent.includes("Nada registrado ainda"));
  assert.ok(!view.host.textContent.includes("Desenho velha"));
  await click(buttonNamed(view.host, "Limpar filtros"));
  assert.deepEqual(view.last(), {});
  assert.deepEqual(view.rows(), ["Desenho 1"]);
  await view.unmount();
});

test("auditoria: num navegador sem `URLSearchParams.size` o filtro e 'Carregar mais' continuam indo no pedido", async () => {
  // Safari e iOS 16.4 e Chrome 111, que a build atende, não têm `size`.
  const size = Object.getOwnPropertyDescriptor(URLSearchParams.prototype, "size");
  delete URLSearchParams.prototype.size;
  try {
    assert.equal(new URLSearchParams("a=1").size, undefined);
    const view = await auditScreen((q) => (q.get("before") ? { events: [line("3")], next: "" } : { events: [line("1")], next: "1_a" }));
    await click(buttonNamed(view.host, "Carregar mais"));
    assert.deepEqual(view.last(), { before: "1_a" });
    await fill(await tool(view.host, "Ação"), "link.created");
    assert.deepEqual(view.last(), { action: "link.created" });
    assert.match(toolsButton(view.host).getAttribute("aria-label"), /1 em uso/);
    await click(buttonNamed(view.host, "Carregar mais"));
    assert.deepEqual(view.last(), { action: "link.created", before: "1_a" });
    await view.unmount();
  } finally {
    Object.defineProperty(URLSearchParams.prototype, "size", size);
  }
});

// ---------------------------------------------------------------- desenhos

const EU = "11111111-1111-4111-8111-111111111111";
const BIA = "22222222-2222-4222-8222-222222222222";
const ARQ = "33333333-3333-4333-8333-333333333333";
const scene = (id, title) => ({ id, title, collectionId: null, styleId: null, ownerName: "Bia", version: 1, hasThumbnail: false, createdAt: "2026-12-01T00:00:00Z", updatedAt: "2026-12-20T00:00:00Z", deletedAt: null });
const FROM = "http://draw.test/w/time-teste";

/** A tela de desenhos num endereço; `answer` diz que desenhos o servidor devolve para cada pedido. */
const drawings = async (address, answer = () => [scene("44444444-4444-4444-8444-444444444444", "Fluxo")]) => {
  win.happyDOM.setURL(FROM + address);
  const asked = [];
  const me = meWith("owner", person(EU, "Eu", "admin"));
  globalThis.fetch = async (path) => {
    const url = new URL(String(path), FROM);
    if (url.pathname === "/api/w/time-teste/scenes") {
      const q = Object.fromEntries(url.searchParams);
      asked.push(q);
      if (q.collection && q.collection !== "none" && !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(q.collection)) return json({ error: "sort, owner or collection is not on the list" }, 400);
      return json(answer(q));
    }
    if (url.pathname === "/api/w/time-teste/users") return json([person(EU, "Eu", "owner"), person(BIA, "Bia", "editor")]);
    if (url.pathname === "/api/w/time-teste/collections") return json([{ id: ARQ, name: "Arquitetura", sceneCount: 1 }]);
    return json([]);
  };
  const view = await mount(lib.createElement(lib.Screen, { me }));
  const settle = () => lib.act(async () => new Promise((r) => setTimeout(r, 20)));
  await settle();
  return {
    ...view,
    asked,
    settle,
    /** Se o servidor já recebeu um pedido com exatamente estes parâmetros. */
    wanted: (q) => asked.some((a) => JSON.stringify(Object.entries(a).sort()) === JSON.stringify(Object.entries(q).sort())),
    subtitle: () => view.host.querySelector("h1 + p").textContent,
    choose: async (label, value) => {
      await fill(await tool(view.host, label), value);
      await settle();
    },
  };
};

test("desenhos: a ordem e o filtro do endereço vão ao servidor, e a linha do título diz a ordem", async () => {
  const view = await drawings(`?sort=name&owner=${BIA}&collection=none`);
  assert.ok(view.wanted({ sort: "name", owner: BIA, collection: "none" }), JSON.stringify(view.asked));
  assert.equal(view.subtitle(), "1 desenho · ordenados por nome de A a Z");
  assert.equal((await tool(view.host, "Ordenar por")).value, "name");
  assert.equal((await tool(view.host, "Criado por")).value, BIA);
  assert.equal((await tool(view.host, "Coleção")).value, "none");
  assert.match(toolsButton(view.host).getAttribute("aria-label"), /3 em uso/);
  // Os contadores da barra lateral continuam sendo da lista inteira.
  assert.ok(view.wanted({}) && view.wanted({ trash: "1" }));
  await view.unmount();
});

test("desenhos: escolher no painel muda o endereço, e voltar desfaz", async () => {
  const view = await drawings("");
  assert.equal(view.subtitle(), "1 desenho · ordenados por edição recente");
  assert.deepEqual(options(await tool(view.host, "Ordenar por")), ["Edição recente", "Nome de A a Z", "Nome de Z a A", "Criação mais recente", "Criação mais antiga"]);
  assert.deepEqual(options(await tool(view.host, "Criado por")), ["Qualquer pessoa", "Bia", "Eu"]);
  assert.deepEqual(options(await tool(view.host, "Coleção")), ["Todas", "Sem coleção", "Arquitetura"]);
  await view.choose("Ordenar por", "created-asc");
  assert.equal(win.location.search, "?sort=created-asc");
  assert.ok(view.wanted({ sort: "created-asc" }));
  assert.equal(view.subtitle(), "1 desenho · ordenados por criação mais antiga");
  await view.choose("Criado por", BIA);
  await view.choose("Coleção", ARQ);
  assert.equal(win.location.search, `?sort=created-asc&owner=${BIA}&collection=${ARQ}`);
  assert.ok(view.wanted({ sort: "created-asc", owner: BIA, collection: ARQ }));
  await lib.act(async () => {
    win.happyDOM.setURL(`${FROM}?sort=created-asc`);
    win.dispatchEvent(new win.PopStateEvent("popstate"));
  });
  await view.settle();
  assert.equal((await tool(view.host, "Criado por")).value, "");
  await view.unmount();
});

test("desenhos: o filtro por coleção é só de Todos; a ordem vale também na coleção e na lixeira", async () => {
  for (const [address, extra] of [["/sem-colecao", { collection: "none" }], [`/colecao/${ARQ}`, { collection: ARQ }], ["/lixeira", { trash: "1" }]]) {
    const view = await drawings(address);
    assert.equal(await tool(view.host, "Coleção"), undefined, address);
    await view.choose("Ordenar por", "name-desc");
    assert.equal(win.location.pathname + win.location.search, `/w/time-teste${address}?sort=name-desc`);
    assert.ok(view.wanted({ ...extra, sort: "name-desc" }), JSON.stringify(view.asked));
    await view.unmount();
  }
});

test("desenhos: filtro sem resultado diz 'Nada encontrado'; limpar os filtros mantém a ordem; busca tem o próprio limpar", async () => {
  const view = await drawings(`?sort=name&owner=${BIA}`, (q) => (q.owner || q.q ? [] : [scene("44444444-4444-4444-8444-444444444444", "Fluxo")]));
  assert.ok(view.host.textContent.includes("Nada encontrado"));
  assert.ok(!view.host.textContent.includes("Nenhum desenho aqui ainda"));
  await click(buttonNamed(view.host, "Limpar filtros"));
  await view.settle();
  assert.equal(win.location.search, "?sort=name");
  assert.ok(view.host.textContent.includes("Fluxo"));
  await fill(field(view.host, "Buscar desenhos"), "zzz");
  await lib.act(async () => new Promise((r) => setTimeout(r, 300)));
  assert.ok(view.wanted({ sort: "name", q: "zzz" }));
  assert.ok(view.host.textContent.includes("Nada encontrado"));
  await click(buttonNamed(view.host, "Limpar busca"));
  await view.settle();
  assert.ok(view.host.textContent.includes("Fluxo"));
  await view.unmount();
});

test("desenhos: quem já saiu do workspace continua legível no filtro do endereço", async () => {
  const gone = "55555555-5555-4555-8555-555555555555";
  const view = await drawings(`?owner=${gone}`);
  const who = await tool(view.host, "Criado por");
  assert.equal(who.value, gone);
  assert.ok(options(who).includes("Pessoa fora do workspace"));
  await view.unmount();
});

test("desenhos: abrir um desenho guarda a tela com a ordem e o filtro, para voltar a ela", async () => {
  const view = await drawings(`?sort=created&owner=${BIA}`);
  await click(view.host.querySelector('a[aria-label="Abrir Fluxo"]'));
  assert.equal(win.location.pathname, "/w/time-teste/scene/44444444-4444-4444-8444-444444444444");
  assert.deepEqual(win.history.state.from, { kind: "all", choice: { sort: "created", owner: BIA } });
  await view.unmount();
});

test("desenhos: endereço de coleção com um id que o servidor recusa abre vazio, sem erro e sem o pedido", async () => {
  for (const id of ["abc", "ABCDEF00-1111-4222-8333-444444444444", "a_b-1", "a".repeat(64)]) {
    const view = await drawings(`/colecao/${id}`, () => []);
    const text = view.host.textContent;
    assert.ok(text.includes("Nenhum desenho aqui ainda"), `${id}: ${text.slice(0, 200)}`);
    assert.ok(!text.includes("Não foi possível carregar") && !text.includes("O pedido não foi aceito"), id);
    assert.ok(view.asked.every((q) => !q.collection), `${id}: ${JSON.stringify(view.asked)}`);
    // A atualização sozinha também não pergunta.
    const before = view.asked.length;
    await lib.act(async () => void win.dispatchEvent(new win.Event("focus")));
    await view.settle();
    assert.ok(view.asked.slice(before).every((q) => !q.collection), `${id}: ${JSON.stringify(view.asked.slice(before))}`);
    await view.unmount();
  }
});

test("busca só com espaços não é busca: o vazio oferece limpar os filtros, nos desenhos e nos membros", async () => {
  const view = await drawings(`?owner=${BIA}`, (q) => (q.owner ? [] : [scene("44444444-4444-4444-8444-444444444444", "Fluxo")]));
  await fill(field(view.host, "Buscar desenhos"), "   ");
  await lib.act(async () => new Promise((r) => setTimeout(r, 300)));
  assert.ok(view.host.textContent.includes("Nenhum desenho passa por esses filtros."), view.host.textContent.slice(-200));
  assert.ok(!view.host.textContent.includes("“"));
  assert.equal(buttonNamed(view.host, "Limpar busca"), undefined);
  await click(buttonNamed(view.host, "Limpar filtros"));
  await view.settle();
  assert.equal(win.location.search, "");
  await view.unmount();

  // Sem filtro nenhum, espaços deixam o vazio de sempre.
  const bare = await drawings("", () => []);
  await fill(field(bare.host, "Buscar desenhos"), "  ");
  await lib.act(async () => new Promise((r) => setTimeout(r, 300)));
  assert.ok(bare.host.textContent.includes("Nenhum desenho aqui ainda"));
  await bare.unmount();

  const team = await members();
  await fill(team.search(), "  ");
  await fill(await tool(team.host, "Papel"), "admin");
  assert.ok(team.host.textContent.includes("Nada encontrado"));
  assert.equal(buttonNamed(team.host, "Limpar busca"), undefined);
  await click(buttonNamed(team.host, "Limpar filtros"));
  assert.equal(team.names().length, people.length);
  await team.unmount();
});

// ---------------------------------------------------------------- a regra inteira: o servidor aceita o que as telas pedem

// Endereço ou valor que a tela aceita não pode virar um pedido que o servidor sempre recusa (#497). O que varia:
//   - a tela: Todos, Sem coleção, coleção, Lixeira e Auditoria;
//   - de onde vem o valor: o endereço, um campo do painel, a busca digitada;
//   - o valor: cada um da lista, fora da lista, id que não é do servidor, busca com sinais do LIKE e com
//     caractere nulo, data nos extremos do campo e do ano, data pela metade ou que não existe, período ao contrário;
//   - o fuso de quem olha, de UTC-12 a UTC+14 (fusos sem horário de verão: o arquivo não muda com o calendário).
// Cada pedido de lista que as telas fazem aqui fica em `test/support/list-requests.txt`, e
// `internal/server/list_requests_test.go` manda cada linha ao servidor de verdade, que não pode recusar nenhuma.
// Este lado só garante que o arquivo é o que as telas pedem hoje.
const REQUESTS = join(root, "test/support/list-requests.txt");
const walked = new Set();
const keep = (list, asked) => {
  for (const q of asked) walked.add(`${list}?${new URLSearchParams(q)}`.replace(/\?$/, ""));
};
const UPPER = "ABCDEF00-1111-4222-8333-444444444444";
const NOWHERE = "55555555-5555-4555-8555-555555555555";
const OFF_IDS = ["abc", UPPER, "a_b-1", "a".repeat(64)];
const SORTS = ["updated", "name", "name-desc", "created", "created-asc"];

test("a regra inteira, desenhos: o que o endereço, o painel e a busca pedem", async () => {
  const choices = [
    "",
    ...SORTS.map((s) => `?sort=${s}`),
    "?sort=NAME",
    "?sort=x%27",
    `?owner=${BIA}`,
    "?owner=none",
    ...OFF_IDS.map((id) => `?owner=${id}`),
    `?collection=${ARQ}`,
    "?collection=none",
    ...OFF_IDS.map((id) => `?collection=${id}`),
    `?sort=name-desc&owner=${BIA}&collection=${ARQ}`,
    `?sort=created-asc&owner=${NOWHERE}&collection=${NOWHERE}`,
    "?sort=&owner=&collection=",
    `?sort=zzz&owner=${UPPER}&collection=abc`,
  ];
  const few = ["", "?sort=name", `?owner=${BIA}`, `?collection=${ARQ}`, `?sort=created&owner=${NOWHERE}&collection=none`, `?sort=zzz&owner=${UPPER}&collection=abc`];
  const screens = ["", "/sem-colecao", "/lixeira", `/colecao/${ARQ}`, `/colecao/${NOWHERE}`, ...OFF_IDS.map((id) => `/colecao/${id}`)];
  let addresses = 0;
  for (const screen of screens)
    for (const choice of screen ? few : choices) {
      const view = await drawings(screen + choice, () => []);
      keep("scenes", view.asked);
      addresses++;
      await view.unmount();
    }
  assert.equal(addresses, 24 + 8 * 6);

  // O painel, opção por opção, e a busca digitada.
  const view = await drawings("");
  for (const [label, values] of [
    ["Ordenar por", [...SORTS.slice(1), SORTS[0]]],
    ["Criado por", [BIA, EU, ""]],
    ["Coleção", ["none", ARQ, ""]],
  ])
    for (const value of values) await view.choose(label, value);
  // O caractere nulo não se digita, mas um roteiro o escreve no campo; o Postgres não o guarda em texto.
  for (const text of ["fluxo", "  ", "100%_\\", "“ação” & <b>'", "ç".repeat(300), "a\0b", "\0"]) {
    await fill(field(view.host, "Buscar desenhos"), text);
    await lib.act(async () => new Promise((r) => setTimeout(r, 300)));
  }
  keep("scenes", view.asked);
  await view.unmount();
});

// Fusos de deslocamento fixo: "Etc/GMT+12" é UTC-12 e "Etc/GMT-14" é UTC+14.
const ZONES = ["Etc/GMT+12", "Etc/GMT+3", "UTC", "Etc/GMT-1", "Etc/GMT-9", "Etc/GMT-14"];
const DAYS = ["01-01", "01-02", "02-28", "02-29", "06-30", "12-30", "12-31"];
const DATES = [
  ...[2000, 2026, 9999].flatMap((year) => DAYS.map((day) => `${year}-${day}`)),
  "2001-01-01",
  "9998-12-31",
  // Abaixo do `min` do campo, pela metade, ou que não existe.
  "1999-12-31",
  "0002-12-05",
  "0202-12-05",
  "2026-02-30",
  "2026-13-01",
  "10000-01-01",
  "275760-09-13",
];
const WHO = [person(EU, "Érica", "owner"), person(BIA, "Bia", "editor")];
const LEFT = [{ id: NOWHERE, name: "Saiu", email: "saiu@exemplo.test" }];

test("a regra inteira, auditoria: cada ação, cada pessoa e cada data, em cada fuso", async () => {
  const zone = process.env.TZ;
  try {
    for (const tz of ZONES) {
      process.env.TZ = tz;
      const view = await auditScreen(() => ({ events: [line("1")], next: "", people: LEFT }), WHO);
      const values = async (label) => [...(await tool(view.host, label)).querySelectorAll("option")].map((o) => o.value);
      const set = async (label, value) => fill(await tool(view.host, label, label === "De" || label === "Até" ? "input" : "select"), value);
      if (tz === ZONES[0]) {
        const actions = await values("Ação");
        const who = await values("Pessoa");
        assert.ok(actions.length > 30 && who.length === 4, `${actions.length} ações e ${who.length} pessoas`);
        for (const action of [...actions, ""]) await set("Ação", action);
        for (const id of [...who, ""]) await set("Pessoa", id);
      }
      for (const date of DATES)
        for (const label of ["De", "Até"]) {
          await set(label, date);
          await set(label, "");
        }
      // O período ao contrário, e depois tudo junto, nos dois extremos do campo.
      await set("De", "2026-12-10");
      await set("Até", "2026-12-01");
      await set("Ação", "link.created");
      await set("Pessoa", NOWHERE);
      await set("De", "2000-01-01");
      await set("Até", "9999-12-31");
      keep("audit", view.asked);
      await view.unmount();
    }
  } finally {
    if (zone === undefined) delete process.env.TZ;
    else process.env.TZ = zone;
  }
});

test("a regra inteira: os pedidos das telas são os que o teste do servidor lê", () => {
  const now = [...walked].sort().join("\n") + "\n";
  if (process.env.DRAW_WRITE_REQUESTS) writeFileSync(REQUESTS, now);
  assert.equal(now, readFileSync(REQUESTS, "utf8"), "as telas mudaram o que pedem: rode com DRAW_WRITE_REQUESTS=1 e faça o commit de web/test/support/list-requests.txt");
});
