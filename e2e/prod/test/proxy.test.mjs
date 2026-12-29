// O proxy de login do E2E faz o papel do oauth2-proxy da produção: o que ele deixa passar sem login é a lista do compose.yaml.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import http from "node:http";
import { after, before, test } from "node:test";
import { IDENTITY_COOKIE } from "../lib/harness.mjs";
import { identityOf, isFree, skipRoutes, start, upstreamHeaders } from "../lib/proxy.mjs";

const compose = readFileSync(new URL("../../../deploy/compose.yaml", import.meta.url), "utf8");
const routes = skipRoutes(compose);

test("as rotas livres saem do compose.yaml, com método e sem o que é de dentro do app", () => {
  assert.ok(routes.length >= 15, `só ${routes.length} rotas lidas`);
  for (const [m, p] of [["GET", "/"], ["GET", "/login"], ["GET", "/privacidade"], ["GET", "/s/abc_DEF-123"], ["GET", "/api/public/s/abc/info"], ["POST", "/api/public/csp-report"], ["POST", "/api/v1/scenes"], ["POST", "/mcp"], ["GET", "/assets/x.js"]]) assert.ok(isFree(routes, m, p), `${m} ${p} devia ser livre`);
  for (const [m, p] of [["GET", "/api/me"], ["GET", "/w/e2e-x"], ["POST", "/api/workspaces"], ["POST", "/api/public/csp-report/x"], ["POST", "/login"], ["GET", "/api/w/x/scenes"], ["GET", "/s/abc/extra"]]) assert.ok(!isFree(routes, m, p), `${m} ${p} não devia ser livre`);
});

test("sem a linha das rotas livres, o proxy não sobe", () => {
  assert.throws(() => skipRoutes("services: {}"), /OAUTH2_PROXY_SKIP_AUTH_ROUTES/);
});

test("a identidade vem só do cookie, e um e-mail que não é e-mail vale como sem login", () => {
  assert.equal(identityOf(`a=b; ${IDENTITY_COOKIE}=${encodeURIComponent("Ana-E2E@Exemplo.test")}; c=d`), "ana-e2e@exemplo.test");
  for (const v of ["", "a=b", `${IDENTITY_COOKIE}=`, `${IDENTITY_COOKIE}=sem-arroba`, `${IDENTITY_COOKIE}=%E0`, `${IDENTITY_COOKIE}=${encodeURIComponent("a@b.test\r\nX-Evil: 1")}`]) assert.equal(identityOf(v), "", v);
});

test("o que o cliente manda de identidade é descartado, o cookie do proxy não segue e o Host fica", () => {
  const h = upstreamHeaders({ host: "127.0.0.1:18011", "x-forwarded-email": "outro@x.test", "x-forwarded-user": "outro", "x-forwarded-groups": "admin", cookie: `${IDENTITY_COOKIE}=a%40b.test; sessao=1`, authorization: "Bearer t", connection: "keep-alive" }, "ana@exemplo.test");
  assert.equal(h["x-forwarded-email"], "ana@exemplo.test");
  assert.equal(h["x-forwarded-preferred-username"], "ana");
  assert.equal(h["x-forwarded-user"], undefined);
  assert.equal(h["x-forwarded-groups"], undefined);
  assert.equal(h.cookie, "sessao=1");
  assert.equal(h.host, "127.0.0.1:18011");
  assert.equal(h.authorization, "Bearer t");
  assert.equal(h.connection, undefined);
  assert.equal(upstreamHeaders({ cookie: `${IDENTITY_COOKIE}=a%40b.test` }, "").cookie, undefined);
  assert.equal(upstreamHeaders({ "x-forwarded-email": "outro@x.test" }, "")["x-forwarded-email"], undefined, "sem login, o e-mail do cliente não passa");
});

// O app de mentira devolve o que recebeu, para ver o que o proxy fez passar.
let app, proxy, appPort, proxyPort;
const get = (path, headers = {}) =>
  new Promise((ok, fail) => {
    http.get({ host: "127.0.0.1", port: proxyPort, path, headers }, (r) => {
      let body = "";
      r.on("data", (d) => (body += d)).on("end", () => ok({ status: r.statusCode, headers: r.headers, body }));
    }).on("error", fail);
  });
before(async () => {
  app = http.createServer((req, res) => res.end(JSON.stringify({ email: req.headers["x-forwarded-email"] ?? null, host: req.headers.host, cookie: req.headers.cookie ?? null })));
  await new Promise((ok) => app.listen(0, "127.0.0.1", ok));
  appPort = app.address().port;
  proxy = await start({ port: 0, upstream: appPort, routes });
  proxyPort = proxy.address().port;
});
after(() => {
  app.close();
  proxy.close();
  app.closeAllConnections();
  proxy.closeAllConnections();
});

test("com o cookie entra com o e-mail dele; sem o cookie, só a rota livre passa, e sem identidade", async () => {
  const cookie = `${IDENTITY_COOKIE}=${encodeURIComponent("ana-e2e@exemplo.test")}`;
  const member = JSON.parse((await get("/api/me", { cookie, "x-forwarded-email": "falso@x.test" })).body);
  assert.equal(member.email, "ana-e2e@exemplo.test");
  assert.equal(member.cookie, null);
  assert.equal(member.host, `127.0.0.1:${proxyPort}`);
  const free = JSON.parse((await get("/s/abc", { cookie, "x-forwarded-email": "falso@x.test" })).body);
  assert.equal(free.email, null, "numa rota livre o proxy da produção não põe identidade");
  const home = await get("/");
  assert.equal(home.status, 200);
  assert.equal(JSON.parse(home.body).email, null);
});

test("sem login, a página vai ao login e a chamada de API leva 401; o Google não existe", async () => {
  const page = await get("/w/e2e-x", { accept: "text/html" });
  assert.equal(page.status, 302);
  assert.match(page.headers.location, /^\/oauth2\/start\?rd=%2Fw%2Fe2e-x$/);
  const api = await get("/api/me", { accept: "application/json" });
  assert.equal(api.status, 401);
  assert.equal((await get("/oauth2/start")).status, 501);
  assert.equal((await get("/ping")).status, 200);
});
