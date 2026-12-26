import assert from "node:assert/strict";
import test from "node:test";

import {
  aiWorks,
  apiPath,
  appPath,
  bytesLabel,
  currentWorkspace,
  inviteLink,
  inviteToken,
  layoutKey,
  legacyCandidates,
  legacyRole,
  parseRoute,
  pickWorkspace,
  quotaMessage,
  daysLabel,
  readDays,
  readLeaving,
  readWorkspaces,
  setWorkspace,
  slugFromName,
  slugProblem,
  validSlug,
} from "./workspace.ts";

// Slugs que o servidor recusa (`store.ValidSlug`): nenhum pode virar um pedaço de caminho.
const HOSTILE = ["", "a", "ab", "../", "..", "a/../b", "%2f", "a%2fb", "a%2Fb", "Time", "TIME-A", "-abc", "abc-", "a b c", "abc/def", "abc?x=1", "abc#x", "a".repeat(41), "w", "api", "new", "login", "s", "é-assim", "abc\n", " abc", null, undefined, 42, {}, ["abc"]];

test("slug: a mesma regra do servidor, e só texto", () => {
  for (const ok of ["abc", "time-a", "a1b", "0a0", "a".repeat(40), "meu-time-2"]) assert.equal(validSlug(ok), true, ok);
  for (const bad of HOSTILE) assert.equal(validSlug(bad), false, JSON.stringify(bad));
});

test("apiPath: o único ponto que monta /api/w/<slug>/…; slug hostil é erro, nunca caminho", () => {
  assert.equal(apiPath("time-a", "/api/scenes"), "/api/w/time-a/scenes");
  assert.equal(apiPath("time-a", "/api/scenes?trash=1"), "/api/w/time-a/scenes?trash=1");
  assert.equal(apiPath("time-a", "/api/scenes/123/files/abc"), "/api/w/time-a/scenes/123/files/abc");
  for (const bad of HOSTILE) assert.throws(() => apiPath(bad, "/api/scenes"), /workspace inválido/, JSON.stringify(bad));
  // Só caminhos da API: nada de montar um endereço de fora.
  for (const path of ["scenes", "/scenes", "//evil.test/api/x", "https://evil.test/api/x", "/apix"]) assert.throws(() => apiPath("time-a", path), /fora da API/, path);
});

test("o workspace em uso só guarda slug válido", () => {
  setWorkspace("time-a");
  assert.equal(currentWorkspace(), "time-a");
  for (const bad of ["../", "%2f", "Time", ""]) {
    setWorkspace(bad);
    assert.equal(currentWorkspace(), null, bad);
  }
  setWorkspace(null);
  assert.equal(currentWorkspace(), null);
});

test("endereços do app: cada tela do workspace tem o seu, e a leitura devolve a mesma tela", () => {
  const id = "94967682-12c2-4128-a1da-21921c62b606";
  const pages = [
    [{ kind: "all" }, "/w/time-a"],
    [{ kind: "none" }, "/w/time-a/sem-colecao"],
    [{ kind: "trash" }, "/w/time-a/lixeira"],
    [{ kind: "members" }, "/w/time-a/membros"],
    [{ kind: "integrations" }, "/w/time-a/integracoes"],
    [{ kind: "tokens" }, "/w/time-a/tokens"],
    [{ kind: "settings" }, "/w/time-a/configuracoes"],
    [{ kind: "profile" }, "/w/time-a/perfil"],
    [{ kind: "audit" }, "/w/time-a/auditoria"],
    [{ kind: "collection", id }, `/w/time-a/colecao/${id}`],
    [{ kind: "scene", id }, `/w/time-a/scene/${id}`],
  ] as const;
  for (const [page, path] of pages) {
    assert.equal(appPath("time-a", page), path);
    assert.deepEqual(parseRoute(path), { kind: "workspace", slug: "time-a", page });
  }
  assert.deepEqual(parseRoute("/w/time-a/"), { kind: "workspace", slug: "time-a", page: { kind: "all" } });
  assert.throws(() => appPath("../", { kind: "all" }));
  assert.throws(() => appPath("time-a", { kind: "scene", id: "../x" }));
});

test("endereço com slug ou id hostil é 'não encontrado', não um workspace", () => {
  for (const path of ["/w", "/w/", "/w/..", "/w/../api", "/w/%2f", "/w/a%2fb/membros", "/w/Time", "/w/TIME-A/scene/1", "/w/ab", "/w/api", "/w/time-a/nada", "/w/time-a/scene", "/w/time-a/scene/a%2Fb", "/w/time-a/scene/..", "/w/time-a/scene/1/2", "/w/time-a/colecao/a.b", "/scene/a%2Fb", "/scene/.."]) {
    assert.deepEqual(parseRoute(path), { kind: "notFound" }, path);
  }
  // "new" é reservado no servidor: nunca é um workspace, é a tela de criar.
  assert.deepEqual(parseRoute("/w/new"), { kind: "newWorkspace" });
});

test("rotas que não são de workspace continuam as mesmas", () => {
  assert.deepEqual(parseRoute("/"), { kind: "root" });
  assert.deepEqual(parseRoute("/login", "?rd=%2Fw%2Ftime-a"), { kind: "login" });
  assert.deepEqual(parseRoute("/s/TOKEN_abc-123"), { kind: "share", token: "TOKEN_abc-123" });
  assert.deepEqual(parseRoute("/convite"), { kind: "invite" });
  assert.deepEqual(parseRoute("/oauth/authorize", "?client_id=x"), { kind: "authorize" });
  assert.deepEqual(parseRoute("/oauth/authorize/x"), { kind: "root" });
  assert.deepEqual(parseRoute("/admin"), { kind: "admin" });
  assert.deepEqual(parseRoute("/w/admin"), { kind: "notFound" });
  assert.deepEqual(parseRoute("/qualquer/coisa"), { kind: "root" });
});

test("rotas antigas: /scene/<id> e /?view= viram 'legacy', com a tela que abriam", () => {
  const id = "94967682-12c2-4128-a1da-21921c62b606";
  assert.deepEqual(parseRoute(`/scene/${id}`), { kind: "legacy", page: { kind: "scene", id } });
  assert.deepEqual(parseRoute("/", "?view=configuracoes"), { kind: "legacy", page: { kind: "settings" } });
  assert.deepEqual(parseRoute("/", "?view=perfil"), { kind: "legacy", page: { kind: "profile" } });
  assert.deepEqual(parseRoute("/", "?view=outra"), { kind: "root" });
});

const ws = (slug: string, role = "editor") => ({ id: `id-${slug}`, slug, name: slug.toUpperCase(), status: "active", role });

test("rotas antigas: o último workspace usado é o primeiro a ser tentado, depois os outros, sem repetir", () => {
  const list = readWorkspaces([ws("alfa"), ws("beta"), ws("gama")]);
  assert.deepEqual(legacyCandidates(list, "beta"), ["beta", "alfa", "gama"]);
  assert.deepEqual(legacyCandidates(list, null), ["alfa", "beta", "gama"]);
  // O último usado que não está mais na lista (a pessoa saiu) não é tentado.
  assert.deepEqual(legacyCandidates(list, "fora"), ["alfa", "beta", "gama"]);
  assert.deepEqual(legacyCandidates([], "beta"), []);
  assert.equal(pickWorkspace(list, "gama")?.slug, "gama");
  assert.equal(pickWorkspace(list, "../")?.slug, "alfa");
  assert.equal(pickWorkspace([], "gama"), null);
});

test("/api/me: `workspaces` ausente, vazio ou com item malformado não quebra nem vira caminho", () => {
  for (const absent of [undefined, null, "x", 3, {}, { length: 2 }]) assert.deepEqual(readWorkspaces(absent), [], JSON.stringify(absent));
  assert.deepEqual(readWorkspaces([]), []);
  const read = readWorkspaces([
    null,
    "time-a",
    42,
    [],
    {},
    { slug: "../", name: "x", role: "owner" },
    { slug: "a%2fb", name: "x", role: "owner" },
    { slug: "Time", name: "x", role: "owner" },
    { slug: "sem-papel", name: "x" },
    { slug: "papel-estranho", name: "x", role: "root" },
    { slug: 7, name: "x", role: "owner" },
    { id: "1", slug: "time-a", name: "Time A", status: "active", role: "owner", aiEnabled: false },
    { id: "9", slug: "time-a", name: "repetido", status: "active", role: "viewer" },
    { slug: "sem-nome", role: "viewer" },
    { id: 5, slug: "nome-estranho", name: { toString: () => "<b>x</b>" }, status: null, role: "admin" },
  ]);
  assert.deepEqual(read, [
    { id: "1", slug: "time-a", name: "Time A", status: "active", role: "owner", aiEnabled: false },
    { id: "", slug: "sem-nome", name: "sem-nome", status: "active", role: "viewer", aiEnabled: true },
    { id: "", slug: "nome-estranho", name: "nome-estranho", status: "active", role: "admin", aiEnabled: true },
  ]);
});

test("/api/me: `deleting` malformado não vira caminho, e uma data que não é data some", () => {
  for (const absent of [undefined, null, "x", 3, {}]) assert.deepEqual(readLeaving(absent), []);
  assert.deepEqual(
    readLeaving([null, "a", { slug: "../x" }, { slug: "keep/../me" }, { slug: "time-a", name: "<b>A</b>", keepUntil: "2026-12-30T10:00:00Z" }, { slug: "time-a" }, { slug: "time-b", name: " ", keepUntil: "logo" }, { slug: "time-c", keepUntil: 5 }]),
    [
      { slug: "time-a", name: "<b>A</b>", keepUntil: "2026-12-30T10:00:00Z" },
      { slug: "time-b", name: "time-b", keepUntil: "" },
      { slug: "time-c", name: "time-c", keepUntil: "" },
    ],
  );
});

test("prazo em dias: só um número de dias vale; o resto é nunca", () => {
  assert.equal(readDays(30), 30);
  for (const bad of [0, -1, 1.5, "30", null, undefined, NaN, Infinity, 1e9, {}]) assert.equal(readDays(bad), 0, String(bad));
  assert.equal(daysLabel(1), "1 dia");
  assert.equal(daysLabel(30), "30 dias");
});

test("/api/me: nome com HTML e com 200 caracteres passa como texto, inteiro", () => {
  const html = '<img src=x onerror="alert(1)"><script>alert(2)</script>';
  const long = "N".repeat(200);
  const read = readWorkspaces([
    { id: "1", slug: "com-html", name: html, status: "active", role: "owner" },
    { id: "2", slug: "longo", name: long, status: "active", role: "viewer" },
  ]);
  assert.equal(read[0].name, html);
  assert.equal(read[1].name, long);
});

test("papel: o dono é 'Dono' na tela nova e admin nas telas de antes", () => {
  assert.equal(legacyRole("owner"), "admin");
  assert.equal(legacyRole("admin"), "admin");
  assert.equal(legacyRole("editor"), "editor");
  assert.equal(legacyRole("viewer"), "viewer");
});

test("endereço sugerido a partir do nome é sempre vazio ou aceito pelo formato do servidor", () => {
  assert.equal(slugFromName("Time de Plataforma"), "time-de-plataforma");
  assert.equal(slugFromName("  Ação & Reação!  "), "acao-reacao");
  assert.equal(slugFromName("<script>alert(1)</script>"), "script-alert-1-script");
  assert.equal(slugFromName("../../etc/passwd"), "etc-passwd");
  assert.equal(slugFromName("日本語"), "");
  const long = slugFromName("palavra ".repeat(30));
  assert.ok(long.length <= 40 && !long.endsWith("-") && !long.startsWith("-"), long);
  for (const name of ["Time de Plataforma", "x".repeat(200), "a - b - c", "ÁÉÍ óú ç"]) assert.match(slugFromName(name), /^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/, name);
});

test("o motivo de um endereço não servir é dito em português", () => {
  assert.equal(slugProblem("time-a"), "");
  assert.match(slugProblem("ab"), /ao menos 3/);
  assert.match(slugProblem("a".repeat(41)), /até 40/);
  assert.match(slugProblem("admin"), /reservado/);
  assert.match(slugProblem("Time A"), /minúsculas/);
  assert.match(slugProblem("-abc"), /hífen/);
});

test("convite: o token vem do que está depois do '#', e só o que tem cara de token", () => {
  const token = "Zm9vYmFyYmF6cXV4MTIzNDU2Nzg5MF8t";
  assert.equal(inviteToken(`#${token}`), token);
  assert.equal(inviteToken(token), token);
  for (const bad of ["", "#", "#curto", `#${token}&x=1`, `#${token}/..`, `#token=${token}`, `#${"a".repeat(129)}`, "#<script>alert(1)</script>", `# ${token}`, `#${token}%2f`]) {
    assert.equal(inviteToken(bad), null, bad);
  }
});

test("convite: o link sem endereço público ganha a origem da página; o completo fica como veio", () => {
  assert.equal(inviteLink("/convite#abc", "https://draw.test"), "https://draw.test/convite#abc");
  assert.equal(inviteLink("https://draw.exemplo/convite#abc", "https://draw.test"), "https://draw.exemplo/convite#abc");
  assert.equal(inviteLink("//evil.test/convite#abc", "https://draw.test"), "//evil.test/convite#abc");
});

test("cota (402): cada limite tem a sua frase, e nome desconhecido cai na frase geral", () => {
  const seen = new Set<string>();
  for (const quota of ["members", "invites", "scenes", "collections", "file_bytes", "scene_file_bytes", "named_versions", "links", "embeds"]) {
    const text = quotaMessage(quota);
    assert.match(text, /limite/, quota);
    assert.doesNotMatch(text, /limite do plano\. Veja o uso/, quota);
    seen.add(text);
  }
  // "members" e "invites" são o mesmo limite (pessoas); os outros têm frase própria.
  assert.equal(seen.size, 8);
  assert.match(quotaMessage("scenes"), /desenhos/);
  assert.match(quotaMessage("file_bytes"), /imagens/);
  assert.match(quotaMessage("members"), /pessoas/);
  for (const odd of ["constructor", "toString", "__proto__", "", undefined, null, 3, "<b>x</b>"]) assert.match(quotaMessage(odd), /atingiu um limite do plano/, String(odd));
});

test("bytes em texto", () => {
  assert.equal(bytesLabel(0), "0 B");
  assert.equal(bytesLabel(1000), "1000 B");
  assert.equal(bytesLabel(1536), "1,5 KB");
  assert.equal(bytesLabel(50 * 1024 * 1024), "50 MB");
  assert.equal(bytesLabel(-1), "—");
});

test("o que fica no navegador é separado por workspace", () => {
  assert.notEqual(layoutKey("time-a"), layoutKey("time-b"));
  assert.match(layoutKey("time-a"), /time-a$/);
});

test("a IA só serve configurada no servidor e ligada no workspace aberto", () => {
  const me = (ai: boolean, aiEnabled?: boolean) => ({ features: { ai }, workspace: aiEnabled === undefined ? undefined : { aiEnabled } });
  assert.equal(aiWorks(me(true, true)), true);
  assert.equal(aiWorks(me(true, false)), false);
  assert.equal(aiWorks(me(false, true)), false);
  assert.equal(aiWorks(me(true)), true);
  for (const nobody of [null, undefined]) assert.equal(aiWorks(nobody), false);
});
