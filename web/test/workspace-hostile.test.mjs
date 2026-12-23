// Leitura hostil no cliente (#279): o nome do workspace e o nome de um membro são texto que outra pessoa escreveu.
// Com HTML e com 200 caracteres, o cabeçalho, o seletor e a tela de membros os mostram como texto: nenhum elemento
// nasce deles. As telas rodam de verdade (React) num DOM de teste (`happy-dom`); só o servidor é simulado.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { pathToFileURL } from "node:url";

import { Window } from "happy-dom";

const root = new URL("..", import.meta.url).pathname;
const out = mkdtempSync(join(tmpdir(), "workspace-hostile-"));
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

const HTML = '<img src=x onerror="window.pwned=1"><script>window.pwned=2</script><b class="injetado">oi</b>';
const LONG = "N".repeat(200);

before(async () => {
  const bundled = spawnSync(process.execPath, [join(root, "test/support/bundle.mjs"), root, "test/support/workspace-entry.tsx", out], { encoding: "utf8" });
  assert.equal(bundled.status, 0, bundled.stderr);
  win = new Window({ url: "http://draw.test/w/time-teste/membros" });
  for (const name of ["window", "document", "navigator", "HTMLElement", "HTMLDialogElement", "Node", "Event", "KeyboardEvent", "MouseEvent", "MutationObserver", "getComputedStyle", "localStorage"]) {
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
const person = (id, name, role, extra = {}) => ({ id, email: `${id}@exemplo.test`, name, role, lastSeenAt: new Date().toISOString(), title: "", team: "", avatarKind: "initials", avatarColor: "", avatarVersion: 0, ...extra });

const meWith = (workspaces, slug, user = person("eu", "Eu", "admin")) => {
  const list = lib.readWorkspaces(workspaces);
  return { user, features: { ai: false, email: false }, workspaces: list, workspace: list.find((w) => w.slug === slug) };
};

const mount = async (element) => {
  const host = document.createElement("div");
  document.body.append(host);
  const reactRoot = lib.createRoot(host);
  await lib.act(async () => reactRoot.render(element));
  await lib.act(async () => {});
  return { host, unmount: () => lib.act(async () => reactRoot.unmount()).then(() => host.remove()) };
};

/** Nada do texto hostil virou elemento, e nada rodou. */
const assertInert = (host) => {
  assert.equal(host.querySelectorAll("script, .injetado, img[onerror], [onerror]").length, 0, "o texto hostil virou elemento");
  assert.equal(document.querySelectorAll(".injetado, img[onerror]").length, 0);
  assert.equal(globalThis.pwned, undefined);
  assert.equal(win.pwned, undefined);
};

const WORKSPACES = [
  { id: "1", slug: "time-teste", name: HTML, status: "active", role: "owner" },
  { id: "2", slug: "nome-longo", name: LONG, status: "active", role: "viewer" },
  { id: "3", slug: "../../api", name: "caminho hostil", status: "active", role: "owner" },
  { id: "4", slug: "Maiusculo", name: "slug que o servidor não aceita", status: "active", role: "owner" },
  "lixo",
  null,
];

test("cabeçalho: o nome do workspace com HTML e com 200 caracteres sai como texto, truncado e inteiro no title", async () => {
  for (const name of [HTML, LONG]) {
    const view = await mount(lib.createElement(lib.Trail, { workspace: name, title: "Membros" }));
    const first = view.host.querySelector("nav span");
    assert.equal(first.textContent, name);
    assert.equal(first.getAttribute("title"), name);
    assert.match(first.className, /\btruncate\b/);
    assert.match(first.className, /max-w-/);
    assertInert(view.host);
    await view.unmount();
  }
});

test("seletor: nomes hostis saem como texto; item malformado e slug que o servidor não aceita não entram na lista", async () => {
  const chosen = [];
  const me = meWith(WORKSPACES, "time-teste");
  assert.deepEqual(me.workspaces.map((w) => w.slug), ["time-teste", "nome-longo"]);
  const view = await mount(
    lib.createElement(lib.Sidebar, { me, view: { kind: "members" }, collections: [], counts: {}, canEdit: true, open: true, onView: () => {}, onNewCollection: () => {}, onWorkspace: (slug) => chosen.push(slug), onNewWorkspace: () => chosen.push("+novo") }),
  );
  const trigger = view.host.querySelector('button[aria-haspopup="menu"]');
  assert.ok(trigger, "o seletor está na barra");
  assert.equal(trigger.textContent, HTML);
  assert.match(trigger.querySelector("span").className, /\btruncate\b/);
  assertInert(view.host);

  await lib.act(async () => trigger.click());
  const items = [...view.host.querySelectorAll('[role="menuitem"]')];
  assert.deepEqual(items.map((i) => i.textContent), [HTML, LONG, "Criar workspace"]);
  assert.equal(items[0].getAttribute("aria-current"), "true");
  assert.equal(items[1].getAttribute("aria-current"), null);
  for (const i of items.slice(0, 2)) assert.match(i.querySelector("span").className, /\btruncate\b/);
  assertInert(view.host);

  await lib.act(async () => items[1].click());
  assert.deepEqual(chosen, ["nome-longo"]);
  await view.unmount();
});

test("sem a lista de workspaces (`workspaces` ausente ou vazio), a barra lateral monta sem o seletor e sem quebrar", async () => {
  for (const raw of [undefined, [], [{ slug: "../" }]]) {
    const me = meWith(raw, "time-teste");
    assert.deepEqual(me.workspaces, []);
    const view = await mount(lib.createElement(lib.Sidebar, { me, view: { kind: "all" }, collections: [], counts: {}, canEdit: false, open: true, onView: () => {}, onNewCollection: () => {}, onWorkspace: () => {}, onNewWorkspace: () => {} }));
    assert.equal(view.host.querySelector('button[aria-haspopup="menu"]'), null);
    assert.ok(view.host.textContent.includes("Todos os desenhos"));
    await view.unmount();
  }
});

test("membros: nome, cargo, time e e-mail hostis saem como texto; convite com e-mail hostil também", async () => {
  const asked = [];
  globalThis.fetch = async (path) => {
    asked.push(String(path));
    if (path === "/api/w/time-teste/invites") return json([{ id: "c1", email: HTML, role: "editor", invitedBy: HTML, createdAt: new Date().toISOString(), expiresAt: new Date(Date.now() + 86400_000 * 3).toISOString() }]);
    return json({ error: "not found" }, 404);
  };
  const users = [
    person("eu", "Eu", "owner"),
    person("html", HTML, "editor", { title: HTML, team: HTML }),
    person("longo", LONG, "viewer", { title: LONG, team: LONG, email: `${"e".repeat(190)}@exemplo.test` }),
    person("papel", "Papel estranho", "<b class=injetado>root</b>"),
  ];
  const me = meWith(WORKSPACES, "time-teste", person("eu", "Eu", "admin"));
  const view = await mount(lib.createElement(lib.Members, { me, users, onChanged: () => {}, onLeft: () => {} }));

  const rows = [...view.host.querySelectorAll("table")[0].querySelectorAll("tbody tr")];
  assert.equal(rows.length, 4);
  const nameOf = (row) => row.querySelector("td span span");
  assert.equal(nameOf(rows[1]).textContent, HTML);
  assert.equal(nameOf(rows[2]).textContent, LONG);
  for (const row of rows) assert.match(nameOf(row).className, /\btruncate\b/);
  assert.ok(rows[1].textContent.includes(`${HTML} · ${HTML}`), "cargo e time saem como texto");
  // Papel que o servidor nunca manda: a linha monta, com o seletor de papel, e nada nasce do texto.
  assert.ok(rows[3].querySelector("select"));
  // O dono vê o seletor de papel dos outros e o próprio papel escrito.
  assert.ok(rows[0].textContent.includes("Dono"));
  assert.equal(rows[0].querySelector("select"), null);
  assert.ok(rows[1].querySelector("select"));
  // A tabela tem largura fixa por coluna: um nome de 200 caracteres não a alarga.
  assert.match(view.host.querySelector("table").className, /\btable-fixed\b/);

  const invites = view.host.querySelectorAll("table")[1];
  assert.ok(invites, "a lista de convites carregou");
  assert.equal(invites.querySelector("tbody td").textContent, HTML);
  assert.equal(invites.querySelectorAll("tbody td")[2].textContent, HTML, "quem convidou sai como texto");
  assertInert(view.host);
  assert.deepEqual(asked, ["/api/w/time-teste/invites"]);

  // A pergunta de remover leva o nome hostil no título: também é texto.
  const remove = rows[1].querySelector('button[aria-label^="Remover"]');
  await lib.act(async () => remove.click());
  const dialog = view.host.querySelector("dialog");
  assert.ok(dialog.querySelector("h2").textContent.includes(HTML));
  assertInert(view.host);
  await view.unmount();
});

test("membros: quem só lê não vê convite, troca de papel nem remoção, e a lista de convites nem é pedida", async () => {
  const asked = [];
  globalThis.fetch = async (path) => {
    asked.push(String(path));
    return json([]);
  };
  const users = [person("eu", "Eu", "viewer"), person("html", HTML, "owner")];
  const me = meWith([{ id: "1", slug: "time-teste", name: "Time", status: "active", role: "viewer" }], "time-teste", person("eu", "Eu", "viewer"));
  const view = await mount(lib.createElement(lib.Members, { me, users, onChanged: () => {}, onLeft: () => {} }));
  assert.equal(view.host.querySelector("select"), null);
  assert.equal(view.host.querySelector("form"), null);
  assert.deepEqual([...view.host.querySelectorAll("button")].map((b) => b.textContent), ["Sair do workspace"]);
  assert.deepEqual(asked, []);
  assertInert(view.host);
  await view.unmount();
});
