// O login do E2E no CI (#611): o oauth2-proxy real, com a imagem e a configuração lidas do deploy/compose.yaml. Aqui se
// confere o que o CI vai subir, com o próprio `docker compose config` (não precisa do daemon do Docker).
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { loginTarget } from "../lib/harness.mjs";
import { COMPOSE, OVERRIDE, localProxy, render } from "../lib/login.mjs";

const dirs = [];
after(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));
const temp = () => (dirs.push(mkdtempSync(join(tmpdir(), "e2e-login-"))), dirs.at(-1));

const composeText = readFileSync(COMPOSE, "utf8");
const ENV = {
  DRAW_PUBLIC_URL: "http://127.0.0.1:18015", DRAW_PUBLICAR: "127.0.0.1:18015", DRAW_DATABASE_URL: "nao-usado", DRAW_SECRET: "nao-usado", DRAW_PROXY_SECRET: "p".repeat(32), DRAW_COOKIE_NAME: "__Host-oute_draw",
  E2E_LOGIN_PORT: "18015", E2E_APP_PORT: "18010", E2E_GOOGLE_PORT: "18014",
};
/** A pasta de uma instância do proxy, como o ci.sh a monta: o .env, a lista de e-mails e a pasta deploy/. */
const instance = (env = ENV) => {
  const dir = temp();
  mkdirSync(join(dir, "deploy"));
  writeFileSync(join(dir, ".env"), Object.entries(env).map(([k, v]) => `${k}=${v}\n`).join(""));
  writeFileSync(join(dir, "emails.txt"), "ana-e2e@exemplo.test\n");
  return dir;
};

/** O que só muda no CI, porque é do ambiente: o endereço, o app de destino e os três endereços do provedor. */
const CHANGED = {
  OAUTH2_PROXY_HTTP_ADDRESS: "127.0.0.1:18015",
  OAUTH2_PROXY_UPSTREAMS: "http://127.0.0.1:18010",
  // Só este o navegador abre: por `localhost`, para o provedor ser outro site, como o Google é.
  OAUTH2_PROXY_LOGIN_URL: "http://localhost:18014/auth",
  OAUTH2_PROXY_REDEEM_URL: "http://127.0.0.1:18014/token",
  OAUTH2_PROXY_VALIDATE_URL: "http://127.0.0.1:18014/tokeninfo",
};

test("o CI sobe a imagem que o compose.yaml fixa, mesmo com outra versão no ambiente de quem roda", () => {
  const pinned = /image: (quay\.io\/oauth2-proxy\/oauth2-proxy):\$\{OAUTH2_PROXY_TAG:-([^}]+)\}/.exec(composeText);
  process.env.OAUTH2_PROXY_TAG = "v0.0.1";
  try {
    assert.equal(render({ dir: instance(), override: OVERRIDE }).services["oauth2-proxy"].image, `${pinned[1]}:${pinned[2]}`);
  } finally {
    delete process.env.OAUTH2_PROXY_TAG;
  }
});

test("a configuração é a da produção: só mudam o endereço, o app de destino e os três endereços do provedor", () => {
  const dir = instance();
  const production = render({ dir }).services["oauth2-proxy"];
  const ci = render({ dir, override: OVERRIDE }).services["oauth2-proxy"];
  const keys = new Set([...Object.keys(production.environment), ...Object.keys(ci.environment)]);
  const changed = Object.fromEntries([...keys].filter((k) => production.environment[k] !== ci.environment[k]).map((k) => [k, ci.environment[k]]));
  assert.deepEqual(changed, CHANGED);
  // Do resto do serviço, só a rede: o proxy escuta no loopback da máquina, sem publicar porta e sem esperar o app do compose.
  const { environment: _a, ports: _p, depends_on: _d, networks: _n, ...before } = production;
  const { environment: _b, network_mode: mode, ...now } = ci;
  assert.equal(mode, "host");
  assert.deepEqual(now, before);
});

test("para o navegador, o provedor é outro site: um cookie `SameSite=Strict` se perde na volta, como com o Google", () => {
  const env = render({ dir: instance(), override: OVERRIDE }).services["oauth2-proxy"].environment;
  // `127.0.0.1` em duas portas é o mesmo site; `localhost` e `127.0.0.1` são dois.
  assert.notEqual(new URL(env.OAUTH2_PROXY_LOGIN_URL).hostname, new URL(env.OAUTH2_PROXY_REDIRECT_URL).hostname);
});

test("sem Docker, o binário recebe o mesmo ambiente, com o $ literal e a lista de e-mails no lugar certo", () => {
  const dir = instance();
  const { env, args } = localProxy(render({ dir, override: OVERRIDE }));
  assert.deepEqual(args, []);
  assert.equal(env.OAUTH2_PROXY_AUTHENTICATED_EMAILS_FILE, join(dir, "emails.txt"));
  assert.equal(env.OAUTH2_PROXY_BASIC_AUTH_PASSWORD, ENV.DRAW_PROXY_SECRET);
  assert.equal(env.OAUTH2_PROXY_COOKIE_NAME, "__Host-oute_draw");
  const routes = /OAUTH2_PROXY_SKIP_AUTH_ROUTES: "(.*)"$/m.exec(composeText)[1].replaceAll("$$", "$").replaceAll("\\\\", "\\");
  assert.equal(env.OAUTH2_PROXY_SKIP_AUTH_ROUTES, routes);
});

test("um defeito posto no compose.yaml chega ao proxy do CI", () => {
  const broken = join(temp(), "compose.yaml");
  writeFileSync(broken, composeText.replace("/oauth2/callback", "/oauth2/voltar"));
  const env = render({ dir: instance(), compose: broken, override: OVERRIDE }).services["oauth2-proxy"].environment;
  assert.equal(env.OAUTH2_PROXY_REDIRECT_URL, "http://127.0.0.1:18015/oauth2/voltar");
});

test("um compose.yaml que passa a mandar o proxy por linha de comando não roda calado sem Docker", () => {
  for (const extra of [{ command: ["--x"] }, { entrypoint: ["/y"] }]) {
    const config = { services: { "oauth2-proxy": { command: null, entrypoint: null, environment: {}, ...extra } } };
    assert.throws(() => localProxy(config), /command|entrypoint/);
  }
});

test("o ci.sh recebe o ambiente separado por NUL, e a falha do compose aparece", () => {
  const login = fileURLToPath(new URL("../lib/login.mjs", import.meta.url));
  const dir = instance();
  const ok = spawnSync("node", [login, "env", dir], { encoding: "utf8" });
  assert.equal(ok.status, 0, ok.stderr);
  assert.ok(ok.stdout.split("\0").includes("OAUTH2_PROXY_UPSTREAMS=http://127.0.0.1:18010"));
  const { E2E_APP_PORT: _, ...incomplete } = ENV;
  const bad = spawnSync("node", [login, "env", instance(incomplete)], { encoding: "utf8" });
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /E2E_APP_PORT/);
  assert.equal(spawnSync("node", [login], { encoding: "utf8" }).status, 2);
});

test("“Entrar com Google” roda no CI, contra o provedor falso, e contra a produção continua conferindo o Google", () => {
  const skippable = JSON.parse(readFileSync(new URL("../ci-puladas.json", import.meta.url), "utf8"));
  assert.deepEqual(skippable.filter((s) => s.name.includes("Entrar com Google")), [], "a jornada continua na lista de puladas");

  // Contra a produção, nada do ambiente troca o destino: é o Google.
  const production = loginTarget({ local: false, identity: "", base: "https://draw.oute.pro", loginUrl: "http://127.0.0.1:1", googleUrl: "http://127.0.0.1:2" });
  assert.equal(production.base, "https://draw.oute.pro");
  assert.ok(production.provider(new URL("https://accounts.google.com/o/oauth2/auth")));
  for (const other of ["http://127.0.0.1:2/auth", "https://accounts.google.com.evil.test/auth"]) assert.ok(!production.provider(new URL(other)), other);

  // No CI, o endereço do proxy de verdade e o Google de mentira.
  const ci = loginTarget({ local: true, identity: "ana@exemplo.test", base: "http://127.0.0.1:9", loginUrl: "http://127.0.0.1:1", googleUrl: "http://127.0.0.1:2" });
  assert.equal(ci.base, "http://127.0.0.1:1");
  assert.ok(ci.provider(new URL("http://127.0.0.1:2/auth?x=1")));
  assert.ok(!ci.provider(new URL("https://accounts.google.com/o/oauth2/auth")), "no CI nada sai para o Google");

  // Sem o proxy de login a jornada falha no CI (não pula calada); no app local em modo dev não há o que conferir.
  assert.throws(() => loginTarget({ local: true, identity: "ana@exemplo.test", base: "http://127.0.0.1:9", loginUrl: "", googleUrl: "" }), /e2e\/ci\.sh/);
  assert.equal(loginTarget({ local: true, identity: "", base: "http://127.0.0.1:9", loginUrl: "", googleUrl: "" }), null);
});
