// O "Google de mentira" do E2E (#611): a página que autoriza e a troca do código pelo token, só em loopback.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { start } from "../lib/google.mjs";

const CLIENT = { clientId: "cliente-e2e", clientSecret: "segredo-do-teste" };
const CALLBACK = "http://127.0.0.1:18015/oauth2/callback";
let server, base;

before(async () => {
  server = await start({ port: 0, ...CLIENT, redirectUris: [CALLBACK] });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

const authUrl = (over = {}) => `${base}/auth?${new URLSearchParams({ client_id: CLIENT.clientId, redirect_uri: CALLBACK, response_type: "code", scope: "profile email", state: "nonce:/w/x", ...over })}`;
const form = (path, fields) => fetch(`${base}${path}`, { method: "POST", redirect: "manual", body: new URLSearchParams(fields) });

/** A pessoa escolhe quem é na página e continua: o código que volta ao proxy. */
const authorize = async (fields) => {
  const r = await form("/auth", { redirect_uri: CALLBACK, scope: "profile email", state: "nonce:/w/x", ...fields });
  assert.equal(r.status, 302);
  return new URL(r.headers.get("location"));
};
const exchange = (code, over = {}) => form("/token", { client_id: CLIENT.clientId, client_secret: CLIENT.clientSecret, redirect_uri: CALLBACK, grant_type: "authorization_code", code, ...over });
const claims = (idToken) => JSON.parse(Buffer.from(idToken.split(".")[1], "base64url").toString("utf8"));

test("só escuta em 127.0.0.1", () => {
  assert.equal(server.address().address, "127.0.0.1");
});

test("a página pede quem entra, sem senha, e devolve o state do proxy sem deixar ele virar HTML", async () => {
  const r = await fetch(authUrl({ state: '"><script>alert(1)</script>' }));
  assert.equal(r.status, 200);
  const html = await r.text();
  assert.match(html, /name="email"/);
  assert.match(html, /name="verificado"/);
  assert.match(html, /Continuar/);
  assert.doesNotMatch(html, /type="password"/);
  // O state volta inteiro dentro do atributo, com cada caractere especial escrito como entidade.
  assert.ok(html.includes('name="state" value="&#34;&#62;&#60;script&#62;alert(1)&#60;/script&#62;">'), "o state não voltou escapado");
  assert.doesNotMatch(html, /<script/i);
});

test("cliente desconhecido, ou volta para fora do loopback, é recusado", async () => {
  for (const over of [{ client_id: "outro" }, { redirect_uri: "https://draw.oute.pro/oauth2/callback" }, { redirect_uri: "http://127.0.0.1.evil.test/x" }, { redirect_uri: "nada" }])
    assert.equal((await fetch(authUrl(over))).status, 400, JSON.stringify(over));
  const r = await form("/auth", { redirect_uri: "https://evil.test/x", state: "s", email: "a@exemplo.test" });
  assert.equal(r.status, 400, "a escolha da conta não redireciona para fora");
});

test("quem a pessoa escolheu vai no id_token, com o e-mail verificado só se ela marcou", async () => {
  for (const [marked, verified] of [["1", true], [undefined, false]]) {
    const back = await authorize({ email: "Ana-E2E@Exemplo.test", ...(marked ? { verificado: marked } : {}) });
    assert.equal(back.origin + back.pathname, CALLBACK);
    assert.equal(back.searchParams.get("state"), "nonce:/w/x");
    const r = await exchange(back.searchParams.get("code"));
    assert.equal(r.status, 200);
    const token = await r.json();
    assert.equal(claims(token.id_token).email, "ana-e2e@exemplo.test");
    assert.equal(claims(token.id_token).email_verified, verified);
    assert.ok(claims(token.id_token).sub);
    assert.ok(token.access_token && token.expires_in > 0);
    assert.equal((await fetch(`${base}/tokeninfo?access_token=${token.access_token}`)).status, 200);
  }
});

test("nem registrando ele devolve alguém para fora desta máquina", async () => {
  for (const uri of ["https://draw.oute.pro/oauth2/callback", "http://127.0.0.1.evil.test/oauth2/callback", "http://localhost.evil.test/x"]) {
    const outcome = await start({ port: 0, ...CLIENT, redirectUris: [CALLBACK, uri] }).then((s) => (s.close(), "subiu"), () => "recusou");
    assert.equal(outcome, "recusou", uri);
  }
});

test("como o Google, só volta para o endereço registrado, e não para qualquer um desta máquina", async () => {
  for (const redirect_uri of ["http://127.0.0.1:18015/oauth2/voltar", "http://127.0.0.1:18015/oauth2/callback/", "http://127.0.0.1:1/oauth2/callback", `${CALLBACK}?x=1`]) {
    assert.equal((await fetch(authUrl({ redirect_uri }))).status, 400, redirect_uri);
    assert.equal((await form("/auth", { redirect_uri, scope: "profile email", state: "s", email: "a@exemplo.test" })).status, 400, redirect_uri);
  }
});

test("como o Google, o e-mail só vai no id_token se o proxy pediu o escopo `email`", async () => {
  assert.match(await (await fetch(authUrl({ scope: "openid profile" }))).text(), /name="scope" value="openid profile"/);
  for (const [scope, has] of [["profile email", true], ["openid email", true], ["openid", false], ["openid profile", false], ["emails", false]]) {
    const back = await authorize({ scope, email: "a@exemplo.test", verificado: "1" });
    const token = await (await exchange(back.searchParams.get("code"))).json();
    assert.equal("email" in claims(token.id_token), has, scope);
    assert.equal("email_verified" in claims(token.id_token), has, scope);
  }
});

test("o código vale uma vez, e só com o segredo, o cliente e a volta certos", async () => {
  const code = async () => (await authorize({ email: "a@exemplo.test", verificado: "1" })).searchParams.get("code");
  const c = await code();
  assert.equal((await exchange(c)).status, 200);
  assert.equal((await exchange(c)).status, 400, "o código foi usado duas vezes");
  assert.equal((await exchange(await code(), { client_secret: "errado" })).status, 401);
  assert.equal((await exchange(await code(), { client_id: "outro" })).status, 401);
  assert.equal((await exchange(await code(), { redirect_uri: "http://127.0.0.1:1/outra" })).status, 400);
  assert.equal((await exchange("inventado")).status, 400);
  assert.equal((await fetch(`${base}/tokeninfo?access_token=inventado`)).status, 400);
});
