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
  for (const name of ["window", "document", "navigator", "HTMLElement", "HTMLDialogElement", "Node", "Event", "KeyboardEvent", "MouseEvent", "MutationObserver", "getComputedStyle", "localStorage", "location", "history", "sessionStorage"]) {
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

  const all = [...view.host.querySelectorAll("table")[0].querySelectorAll("tbody tr")];
  assert.equal(all.length, 4);
  // A tela ordena por nome (#497): cada linha é achada pelo e-mail, na ordem de `users`.
  const rows = users.map((u) => all.find((tr) => tr.textContent.includes(u.email)));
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
  // Buscar, ordenar e filtrar é de todos; o resto, não.
  assert.deepEqual([...view.host.querySelectorAll("button")].map((b) => b.textContent), ["Ordenar e filtrar", "Sair do workspace"]);
  assert.deepEqual(asked, []);
  assertInert(view.host);
  await view.unmount();
});

test("auditoria: nome, e-mail, alvo, detalhe e ação hostis saem como texto; 'Carregar mais' continua, e o erro tenta de novo", async () => {
  const line = (id, extra) => ({ id, at: new Date().toISOString(), action: "scene.trashed", actor: "Ana", actorEmail: "ana@exemplo.test", targetKind: "scene", targetId: "3f2a1b9c-0000-4000-8000-000000000000", target: "Fluxo", detail: {}, ip: "192.0.2.1", ...extra });
  const first = [
    line("1", { actor: HTML, actorEmail: HTML, target: HTML }),
    line("2", { actor: LONG, target: LONG }),
    line("3", { action: HTML, targetKind: HTML, target: "", ip: HTML }),
    line("4", { action: "member.role_changed", detail: { from: HTML, to: HTML } }),
    line("5", { action: "token.created", detail: { scopes: [HTML, { x: 1 }] } }),
  ];
  const asked = [];
  let broken = false;
  globalThis.fetch = async (path) => {
    asked.push(String(path));
    if (broken) return json({ error: HTML }, 500);
    return path.includes("before=") ? json({ events: [line("6", { target: "da segunda página" })], next: "" }) : json({ events: first, next: "1_a&b" });
  };
  const view = await mount(lib.createElement(lib.Audit));
  const rows = () => [...view.host.querySelectorAll("tbody tr")];
  assert.equal(rows().length, 5);
  const cells = rows()[0].querySelectorAll("td");
  assert.equal(cells[0].textContent, HTML + HTML);
  assert.equal(cells[2].textContent, HTML);
  assert.equal(cells[2].getAttribute("title"), HTML);
  assert.match(rows()[1].querySelector("td span").className, /\btruncate\b/);
  assert.ok(rows()[2].textContent.includes(HTML));
  assert.ok(rows()[3].textContent.includes(`de ${HTML} para ${HTML}`));
  assertInert(view.host);

  const button = (name) => [...view.host.querySelectorAll("button")].find((b) => b.textContent === name);
  broken = true;
  await lib.act(async () => button("Carregar mais").click());
  assert.equal(rows().length, 5, "o que já estava na tela fica");
  assert.ok(view.host.querySelector('[role="alert"]'));
  assertInert(view.host);
  broken = false;
  await lib.act(async () => button("Tentar de novo").click());
  assert.equal(rows().length, 6);
  assert.equal(button("Carregar mais"), undefined);
  assert.equal(view.host.querySelector('[role="alert"]'), null);
  assert.deepEqual(asked, ["/api/w/time-teste/audit", "/api/w/time-teste/audit?before=1_a%26b", "/api/w/time-teste/audit?before=1_a%26b"]);
  await view.unmount();
});

test("auditoria: vazia diz o que aparece ali; só quem administra tem o item na barra", async () => {
  globalThis.fetch = async () => json({ events: [], next: "" });
  const view = await mount(lib.createElement(lib.Audit));
  assert.ok(view.host.textContent.includes("Nada registrado ainda"));
  await view.unmount();
  for (const [role, sees, status] of [["owner", true, "active"], ["admin", true, "active"], ["admin", true, "suspended"], ["editor", false, "active"], ["viewer", false, "active"]]) {
    const me = meWith([{ id: "1", slug: "time-teste", name: "Time", status, role }], "time-teste", person("eu", "Eu", "viewer"));
    const bar = await mount(lib.createElement(lib.Sidebar, { me, view: { kind: "all" }, collections: [], counts: {}, canEdit: false, open: true, onView: () => {}, onNewCollection: () => {}, onWorkspace: () => {}, onNewWorkspace: () => {} }));
    assert.equal(bar.host.textContent.includes("Auditoria"), sees, role);
    await bar.unmount();
  }
});

test("administração da plataforma: nome, endereço, dono e plano hostis saem como texto; cada pedido vai ao lugar certo", async () => {
  const row = (id, extra) => ({ id, slug: "time-teste", name: "Time", status: "active", plan: "free", createdAt: new Date().toISOString(), suspendedAt: null, deletingAt: null, ownerName: "Ana", ownerEmail: "ana@exemplo.test", owners: 1, members: 2, scenes: 3, fileBytes: 2048, maxMembers: 10, maxScenes: 200, maxFileBytes: 1048576, lastSeenAt: null, first: false, ...extra });
  const rows = [row("1", { name: HTML, slug: HTML, ownerName: HTML, ownerEmail: HTML, plan: HTML, status: HTML }), row("2", { name: LONG, ownerName: LONG, first: true })];
  const asked = [];
  let admin = true;
  globalThis.fetch = async (path, init) => {
    asked.push([init?.method ?? "GET", String(path), init?.body]);
    if (path === "/api/me") return json({ user: person("eu", "Eu", "viewer"), features: {}, workspaces: [], platformAdmin: admin });
    return init?.method === "POST" ? new Response(null, { status: 204 }) : json({ workspaces: rows, next: "" });
  };
  let view = await mount(lib.createElement(lib.Admin));
  for (let i = 0; i < 40 && !view.host.querySelector("tbody tr"); i++) await lib.act(async () => new Promise((r) => setTimeout(r, 25)));
  const cells = [...view.host.querySelectorAll("tbody tr")][0].querySelectorAll("td");
  assert.equal(cells[0].querySelector("span").textContent, HTML);
  assert.equal(cells[0].querySelector("span").getAttribute("title"), HTML);
  assert.equal(cells[2].textContent, HTML + HTML);
  assertInert(view.host);
  const click = (el) => lib.act(async () => el.click());
  const named = (name) => [...document.querySelectorAll("button")].find((b) => b.textContent.trim() === name);
  // O workspace inicial não oferece a exclusão.
  const menus = view.host.querySelectorAll('button[aria-haspopup="menu"]');
  await click(menus[1]);
  assert.ok(named("Suspender…"));
  assert.equal(named("Marcar para exclusão…"), undefined);
  await click(menus[1]);
  await click(menus[0]);
  await click(named("Suspender…"));
  assertInert(document.body);
  await click(named("Suspender"));
  assert.deepEqual(asked.at(-1), ["POST", "/api/admin/workspaces/1/suspend", JSON.stringify({ reason: "", confirm: "" })]);
  assert.ok(view.host.textContent.includes("foi suspenso"));
  assertInert(view.host);
  await view.unmount();

  // Quem não administra vê a página de um endereço que não existe, e nada é pedido.
  admin = false;
  asked.length = 0;
  view = await mount(lib.createElement(lib.Admin));
  assert.ok(view.host.textContent.includes("Endereço não encontrado"));
  assert.deepEqual(asked.map((a) => a[1]), ["/api/me"]);
  await view.unmount();
});

test("convite: nome do workspace, de quem convidou e papel hostis saem como texto; o token só vai no corpo", async () => {
  const token = "t".repeat(32);
  const asked = [];
  let preview = { workspace: HTML, invitedBy: LONG, role: HTML };
  globalThis.fetch = async (path, init) => {
    asked.push([path, init?.body ?? ""]);
    if (path === "/api/me") return json({ user: person("eu", "Eu", "viewer"), features: {}, workspaces: [] });
    if (path === "/api/invites/preview") return preview ? json(preview) : json({ error: "not found" }, 404);
    return json({}, 500);
  };
  win.location.hash = `#${token}`;
  let view = await mount(lib.createElement(lib.InvitePage));
  await lib.act(async () => {});
  assert.deepEqual([...view.host.querySelectorAll("dd")].map((d) => d.textContent), [HTML, LONG, HTML]);
  assertInert(view.host);
  assert.equal(win.location.hash, "");
  assert.deepEqual(asked.filter(([p]) => p !== "/api/me"), [["/api/invites/preview", JSON.stringify({ token })]]);
  assert.ok(asked.every(([p]) => !p.includes(token)));
  await view.unmount();

  // Um convite que não é desta pessoa: não há o que aceitar, e o token não fica guardado.
  preview = null;
  win.location.hash = `#${token}`;
  view = await mount(lib.createElement(lib.InvitePage));
  await lib.act(async () => {});
  assert.match(view.host.textContent, /Convite inválido, vencido ou de outro e-mail/);
  // O aviso do "#" que chega atrasado, com o endereço já limpo, não muda a resposta.
  await lib.act(async () => void win.dispatchEvent(new win.Event("hashchange")));
  assert.match(view.host.textContent, /Convite inválido, vencido ou de outro e-mail/);
  assert.deepEqual([...view.host.querySelectorAll("button")].map((b) => b.textContent), ["Ir para os meus desenhos"]);
  await view.unmount();
  view = await mount(lib.createElement(lib.InvitePage));
  await lib.act(async () => {});
  assert.match(view.host.textContent, /Convite não encontrado/);
  await view.unmount();
});

test("configurações: só um dono, com o workspace ativo, vê o nome para mudar; nome hostil sai como texto", async () => {
  globalThis.fetch = async () => json({ error: "x" }, 500);
  for (const [role, status, want] of [["owner", "active", 1], ["admin", "active", 0], ["editor", "active", 0], ["owner", "suspended", 0]]) {
    const me = { ...meWith([{ id: "1", slug: "time-teste", name: HTML, status, role }], "time-teste", person("eu", "Eu", "viewer")), leaving: [] };
    const view = await mount(lib.createElement(lib.Settings, { me, onLeft: () => {}, onAccount: () => {} }));
    const inputs = view.host.querySelectorAll('input[aria-describedby="rename-help"]');
    assert.equal(inputs.length, want, `${role}, ${status}`);
    if (want) assert.equal(inputs[0].value, HTML);
    assertInert(view.host);
    await view.unmount();
  }
});

test("estilos do time (#462): nome com HTML e nome longo saem como texto e quebram linha, na lista, no título e na janela de exclusão", async () => {
  const mk = (id, name, extra = {}) => ({ id, name, default: false, style: { ...lib.OUTE_STYLE, name }, scenes: 1, updatedAt: new Date().toISOString(), ...extra });
  const WORD = "W".repeat(60); // sem espaço: o limite do servidor para o nome
  const PHRASE = "Cliente com nome razoavelmente longo de um produto";
  const entries = [mk("p", "Padrão do Draw", { default: true, scenes: 0 }), mk("h", HTML), mk("w", WORD), mk("f", PHRASE)];
  const asked = [];
  globalThis.fetch = async (path, init) => {
    asked.push([init?.method ?? "GET", String(path)]);
    if (path === "/api/w/time-teste/team-styles") return json({ styles: entries, default: lib.OUTE_STYLE, max: 20 });
    if (path === "/api/w/time-teste/team-style") return json({ style: lib.OUTE_STYLE, default: lib.OUTE_STYLE, presets: { rules: "", examples: [], references: [] } });
    return json({ error: "not found" }, 404);
  };
  const me = meWith(WORKSPACES, "time-teste", person("eu", "Eu", "admin"));
  const view = await mount(lib.createElement(lib.TeamStyle, { me }));
  for (let i = 0; i < 40 && !view.host.querySelector('ul[aria-label="Estilos do time"]'); i++) await lib.act(async () => new Promise((r) => setTimeout(r, 25)));
  const rows = [...view.host.querySelectorAll('ul[aria-label="Estilos do time"] button')];
  assert.equal(rows.length, 4);
  // O Button não quebra linha (`whitespace-nowrap`): o nome precisa pedir quebra e aceitar quebra no meio da palavra,
  // senão um nome de 50 caracteres alarga a página inteira em 390 px (medido no navegador: 967 px de rolagem).
  for (const [i, name] of [[1, HTML], [2, WORD], [3, PHRASE]]) {
    const span = rows[i].querySelector("span.font-medium");
    assert.equal(span.textContent, name);
    assert.match(span.className, /\bwhitespace-normal\b/, name);
    assert.ok(span.className.includes("[overflow-wrap:anywhere]"), name);
  }
  assertInert(view.host);

  await lib.act(async () => rows[2].click());
  const edit = [...view.host.querySelectorAll("h2")].find((h) => h.textContent.startsWith("Editar:"));
  assert.equal(edit.textContent, `Editar: ${WORD}`);
  assert.ok(edit.className.includes("[overflow-wrap:anywhere]"));

  const remove = [...view.host.querySelectorAll("button")].find((b) => b.textContent.trim() === "Excluir estilo");
  await lib.act(async () => remove.click());
  const title = view.host.querySelector("dialog h2");
  assert.ok(title.textContent.includes(WORD));
  assert.ok(title.className.includes("[overflow-wrap:anywhere]"), "o título da janela quebra a palavra comprida");
  assert.ok(view.host.querySelector("dialog p").className.includes("[overflow-wrap:anywhere]"));
  assertInert(view.host);
  assert.deepEqual(asked.filter(([m]) => m !== "GET"), [], "abrir a pergunta não pede nada ao servidor");
  await view.unmount();
});

test("estilos do time (#462): estilo excluído por outra pessoa (404) diz isso e a lista é relida, ao salvar, tornar padrão e excluir", async () => {
  const mk = (id, name, extra = {}) => ({ id, name, default: false, style: { ...lib.OUTE_STYLE, name }, scenes: 0, updatedAt: new Date().toISOString(), ...extra });
  const GONE = "Este estilo não existe mais: outra pessoa o excluiu. A lista foi atualizada.";
  const me = meWith(WORKSPACES, "time-teste", person("eu", "Eu", "admin"));
  const press = async (view, label, inside = view.host) => {
    const b = [...inside.querySelectorAll("button")].find((x) => x.textContent.trim() === label);
    assert.ok(b, `botão ${label}`);
    await lib.act(async () => b.click());
    await lib.act(async () => new Promise((r) => setTimeout(r, 30)));
  };
  for (const [label, confirm, method, suffix] of [["Salvar estilo", false, "PUT", ""], ["Tornar padrão", false, "PUT", "/default"], ["Excluir estilo", true, "DELETE", ""]]) {
    let gone = false;
    const asked = [];
    globalThis.fetch = async (path, init) => {
      asked.push([init?.method ?? "GET", String(path)]);
      if (path === "/api/w/time-teste/team-styles") return json({ styles: gone ? [mk("p", "Padrão do Draw", { default: true })] : [mk("p", "Padrão do Draw", { default: true }), mk("b", "Cliente Beta")], default: lib.OUTE_STYLE, max: 20 });
      if (path === "/api/w/time-teste/team-style") return json({ style: lib.OUTE_STYLE, default: lib.OUTE_STYLE, presets: { rules: "", examples: [], references: [] } });
      if (String(path).startsWith("/api/w/time-teste/team-styles/b")) {
        gone = true; // outra pessoa excluiu entre a leitura da lista e este pedido
        return json({ error: "not found" }, 404);
      }
      return json({ error: "not found" }, 404);
    };
    const view = await mount(lib.createElement(lib.TeamStyle, { me }));
    for (let i = 0; i < 40 && !view.host.querySelector('ul[aria-label="Estilos do time"]'); i++) await lib.act(async () => new Promise((r) => setTimeout(r, 25)));
    const rows = () => [...view.host.querySelectorAll('ul[aria-label="Estilos do time"] button')];
    assert.equal(rows().length, 2, label);
    await lib.act(async () => rows()[1].click());
    await press(view, label);
    if (confirm) await press(view, "Excluir estilo", view.host.querySelector("dialog"));
    const alert = view.host.querySelector('[role="alert"]');
    assert.ok(alert, `${label}: o aviso aparece`);
    assert.equal(alert.textContent, GONE, label);
    assert.equal(rows().length, 1, `${label}: a lista foi relida e já não tem o estilo`);
    assert.ok(rows()[0].textContent.includes("Padrão do Draw"));
    assert.ok(asked.some(([m, p]) => m === method && p === `/api/w/time-teste/team-styles/b${suffix}`), `${label}: o pedido foi feito`);
    assert.equal(asked.filter(([m, p]) => m === "GET" && p === "/api/w/time-teste/team-styles").length, 2, `${label}: a lista foi pedida de novo`);
    assertInert(view.host);
    await view.unmount();
  }
});

test("estilos do time (#462): no painel Estilo do diagrama do editor, o nome com HTML e o de 60 caracteres saem como texto, e escolher um estilo hostil entrega a entrada inteira", async () => {
  const mk = (id, name, extra = {}) => ({ id, name, default: false, style: { ...lib.OUTE_STYLE, name }, scenes: 1, updatedAt: new Date().toISOString(), ...extra });
  const WORD = "W".repeat(60);
  const entries = [mk("p", "Padrão do Draw", { default: true }), mk("h", HTML), mk("w", WORD)];
  const picked = [];
  const view = await mount(lib.createElement(lib.DiagramStylePanel, { style: lib.OUTE_STYLE, waiting: false, teamStyles: entries, styleId: null, onPick: (e) => picked.push(e), onChange: () => undefined }));
  const group = view.host.querySelector('[role="radiogroup"][aria-label="Estilo do time"]');
  const radios = [...group.querySelectorAll('[role="radio"]')];
  assert.deepEqual(radios.map((r) => r.textContent), ["Padrão do Draw", HTML, WORD], "cada nome é texto, sem elemento novo");
  assertInert(view.host);
  await lib.act(async () => radios[1].click());
  assert.equal(picked.length, 1);
  assert.equal(picked[0].id, "h", "a escolha leva o estilo certo, não o texto do nome");
  assertInert(view.host);
  await view.unmount();
});
