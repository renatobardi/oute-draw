// O e2e/ci.sh: o plano (quando o roteiro roda) e a lista de puladas (só jornadas que existem).
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const ci = join(here, "../../ci.sh");
const dirs = [];
after(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

/** Um repositório com a base e o head do PR: `files` são os arquivos que o PR muda. */
const pr = (files) => {
  const dir = mkdtempSync(join(tmpdir(), "e2e-plano-"));
  dirs.push(dir);
  const git = (...a) => execFileSync("git", a, { cwd: dir, encoding: "utf8", env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@exemplo.test", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@exemplo.test" } }).trim();
  git("init", "-q", "-b", "main");
  writeFileSync(join(dir, "README.md"), "base\n");
  git("add", ".");
  git("commit", "-qm", "base");
  const base = git("rev-parse", "HEAD");
  for (const f of files) {
    mkdirSync(dirname(join(dir, f)), { recursive: true });
    writeFileSync(join(dir, f), "muda\n");
  }
  git("add", ".");
  git("commit", "-qm", "pr");
  return { dir, base, head: git("rev-parse", "HEAD") };
};

const plano = ({ dir, base, head }, env = {}) => {
  const out = join(dir, "saida-gh");
  writeFileSync(out, "");
  // O ci.sh trabalha na raiz do repositório dele; o plano lê o git de onde roda, então ele roda na pasta do PR de mentira.
  const r = spawnSync("bash", [ci, "plano"], { cwd: dir, encoding: "utf8", env: { PATH: process.env.PATH, BASE_SHA: base, HEAD_SHA: head, GITHUB_OUTPUT: out, ...env } });
  assert.equal(r.status, 0, r.stderr);
  const lines = Object.fromEntries(readFileSync(out, "utf8").trim().split("\n").map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
  return lines;
};

test("PR só de documentação: nada roda, e o motivo diz por quê", () => {
  for (const files of [["docs/teste-e2e-producao.md"], ["docs/design/capturas/pr-9/a.png", "AGENTS.md"], ["CHANGELOG.md"]]) {
    const p = plano(pr(files));
    assert.equal(p.partes, "[]", files.join());
    assert.match(p.motivo, /só de documentação/);
  }
});

test("PR que muda o produto (ou o próprio E2E, ou o workflow) roda nas três partes", () => {
  for (const files of [["web/src/a.ts"], ["internal/server/x.go"], ["e2e/prod/suites/x.mjs"], [".github/workflows/e2e.yml"], ["docs/a.md", "Dockerfile"], ["deploy/compose.yaml"]]) {
    const p = plano(pr(files));
    assert.equal(p.partes, "[1,2,3]", files.join());
    assert.match(p.motivo, /roda em 3 partes/);
  }
});

test("arquivo do produto movido para docs/ conta como mudança do produto", () => {
  const dir = mkdtempSync(join(tmpdir(), "e2e-plano-"));
  dirs.push(dir);
  const env = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@exemplo.test", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@exemplo.test" };
  const git = (...a) => execFileSync("git", a, { cwd: dir, encoding: "utf8", env }).trim();
  git("init", "-q", "-b", "main");
  mkdirSync(join(dir, "web"));
  writeFileSync(join(dir, "web/a.txt"), "conteúdo do produto, longo o bastante para o git ver o renome\n".repeat(5));
  git("add", ".");
  git("commit", "-qm", "base");
  const base = git("rev-parse", "HEAD");
  mkdirSync(join(dir, "docs"));
  git("mv", "web/a.txt", "docs/a.txt");
  git("commit", "-qm", "move");
  assert.equal(plano({ dir, base, head: git("rev-parse", "HEAD") }).partes, "[1,2,3]");
});

test("na dúvida (sem as pontas, ou sem lista) roda", () => {
  const p = pr(["docs/a.md"]);
  assert.equal(plano({ ...p, base: "", head: "" }).partes, "[1,2,3]");
  assert.equal(plano({ ...p, base: "0000000000000000000000000000000000000000" }).partes, "[1,2,3]");
  assert.equal(plano({ ...p, head: p.base }).partes, "[1,2,3]", "diff vazio");
});

test("o rascunho roda igual, e E2E_PARTES muda quantas partes", () => {
  assert.equal(plano(pr(["web/a.ts"]), { RASCUNHO: "true" }).partes, "[1,2,3]");
  assert.equal(plano(pr(["web/a.ts"]), { E2E_PARTES: "2" }).partes, "[1,2]");
  const r = spawnSync("bash", [ci, "plano"], { encoding: "utf8", env: { PATH: process.env.PATH, E2E_PARTES: "0", GITHUB_OUTPUT: "/dev/null" } });
  assert.equal(r.status, 2);
});

test("a lista de puladas só tem jornada que existe, com motivo", () => {
  const listed = JSON.parse(execFileSync("node", ["run.mjs", "--listar"], { cwd: join(here, ".."), encoding: "utf8" })).jornadas;
  const skippable = JSON.parse(readFileSync(join(here, "../ci-puladas.json"), "utf8"));
  assert.ok(listed.length >= 77, `o roteiro lista só ${listed.length} jornadas`);
  for (const s of skippable) {
    assert.ok(listed.some((j) => j.suite === s.suite && j.name === s.name), `a pulada "${s.suite} · ${s.name}" não existe no roteiro`);
    assert.ok(s.motivo?.length > 20, `a pulada "${s.name}" não diz o motivo`);
  }
});

test("o Postgres só conta como pronto depois do segundo \"ready to accept connections\" (o provisório da imagem não vale)", () => {
  const bin = mkdtempSync(join(tmpdir(), "e2e-docker-"));
  dirs.push(bin);
  writeFileSync(join(bin, "docker"), '#!/bin/bash\ncase "$1" in\n  logs) printf "%b" "$FAKE_LOGS" ;;\n  exec) exit 0 ;;\nesac\n', { mode: 0o755 });
  const ready = (logs) => spawnSync("bash", ["-c", `source <(sed '/^case "\${1:-}" in/,$d' "${ci}"); pg_pronto x`], { encoding: "utf8", env: { PATH: `${bin}:${process.env.PATH}`, FAKE_LOGS: logs } }).status;
  const line = "LOG:  database system is ready to accept connections\n";
  assert.notEqual(ready(""), 0);
  assert.notEqual(ready(line), 0, "só o servidor provisório estava pronto");
  assert.equal(ready(line + line), 0);
});

test("o app que não sobe deixa o app.log na pasta do artefato", () => {
  const dir = mkdtempSync(join(tmpdir(), "e2e-semapp-"));
  dirs.push(dir);
  // Um docker de mentira: o container "sobe" e nunca responde; o log dele diz por quê.
  writeFileSync(join(dir, "docker"), "#!/bin/bash\ncase \"$1\" in\n  logs) echo 'fatal: banco recusou' ;;\n  *) exit 0 ;;\nesac\n", { mode: 0o755 });
  const saida = join(dir, "saida");
  const env = { PATH: `${dir}:${process.env.PATH}`, IMAGEM: "oute-draw:teste", E2E_BANCO_URL: "postgres://x@127.0.0.1:1/x", E2E_SEM_INSTALAR: "1", E2E_ESPERA_APP: "1", E2E_SEM_TESTES: "1", SAIDA: saida };
  const r = spawnSync("bash", [ci, "parte", "1", "1"], { encoding: "utf8", timeout: 120000, env });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /o app não subiu/);
  assert.match(readFileSync(join(saida, "app.log"), "utf8"), /banco recusou/);
});

test("o app do CI sobe com um segredo do proxy novo, e um app que aceita identidade sem a prova derruba a parte", () => {
  const dir = mkdtempSync(join(tmpdir(), "e2e-semprova-"));
  dirs.push(dir);
  // Um app de mentira: saudável, e acredita em qualquer X-Forwarded-Email. Guarda o segredo que recebeu.
  writeFileSync(join(dir, "app"), `#!/usr/bin/env node
const [host, port] = process.env.DRAW_LISTEN.split(":");
require("node:fs").writeFileSync(${JSON.stringify(join(dir, "segredo"))}, process.env.DRAW_PROXY_SECRET ?? "");
require("node:http").createServer((req, res) => res.end("ok")).listen(Number(port), host);
`, { mode: 0o755 });
  const env = { PATH: process.env.PATH, HOME: dir, E2E_BINARIO: join(dir, "app"), E2E_PROXY_BINARIO: "/bin/false", E2E_BANCO_URL: "postgres://x@127.0.0.1:1/x", E2E_SEM_INSTALAR: "1", E2E_ESPERA_APP: "10", E2E_SEM_TESTES: "1", SAIDA: join(dir, "saida") };
  const r = spawnSync("bash", [ci, "parte", "1", "1"], { encoding: "utf8", timeout: 120000, env });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /o app aceitou uma identidade sem a prova do proxy/);
  assert.match(readFileSync(join(dir, "segredo"), "utf8"), /^[0-9a-f]{64}$/);
});

test("sem Docker, o ci.sh pede também o binário do proxy de login", () => {
  const r = spawnSync("bash", [ci, "parte", "1", "1"], { encoding: "utf8", env: { PATH: process.env.PATH, E2E_BINARIO: "/bin/false", SAIDA: "/nao-usada" } });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /E2E_PROXY_BINARIO/);
});

/** Um app de mentira que se comporta como o de verdade diante de uma identidade sem a prova do proxy. */
const guardingApp = (dir) =>
  writeFileSync(join(dir, "app"), `#!/usr/bin/env node
const [host, port] = process.env.DRAW_LISTEN.split(":");
require("node:http").createServer((req, res) => res.writeHead(req.url === "/api/me" ? 401 : 200).end("ok")).listen(Number(port), host);
`, { mode: 0o755 });

test("o proxy de login que não sobe derruba a parte e deixa o log na pasta do artefato", () => {
  const dir = mkdtempSync(join(tmpdir(), "e2e-semlogin-"));
  dirs.push(dir);
  guardingApp(dir);
  writeFileSync(join(dir, "proxy"), "#!/bin/bash\necho \"fatal: porta ocupada em $OAUTH2_PROXY_HTTP_ADDRESS\"\nexit 1\n", { mode: 0o755 });
  const saida = join(dir, "saida");
  const env = { PATH: process.env.PATH, HOME: dir, E2E_BINARIO: join(dir, "app"), E2E_PROXY_BINARIO: join(dir, "proxy"), E2E_BANCO_URL: "postgres://x@127.0.0.1:1/x", E2E_SEM_INSTALAR: "1", E2E_ESPERA_APP: "10", E2E_ESPERA_LOGIN: "1", E2E_SEM_TESTES: "1", SAIDA: saida };
  const r = spawnSync("bash", [ci, "parte", "1", "1"], { encoding: "utf8", timeout: 120000, env });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /o proxy de login \(fechado\) não subiu/);
  assert.match(readFileSync(join(saida, "login-fechado.log"), "utf8"), /porta ocupada em 127\.0\.0\.1:18015/);
});

test("o Google de mentira que não sobe derruba a parte antes do roteiro", async () => {
  const dir = mkdtempSync(join(tmpdir(), "e2e-semgoogle-"));
  dirs.push(dir);
  guardingApp(dir);
  // A porta dele já tem dono, que não responde como ele. A parte 1 usa a 18014.
  const busy = http.createServer((req, res) => res.writeHead(404).end());
  await new Promise((ok) => busy.listen(18014, "127.0.0.1", ok));
  try {
    const env = { PATH: process.env.PATH, HOME: dir, E2E_BINARIO: join(dir, "app"), E2E_PROXY_BINARIO: "/bin/false", E2E_BANCO_URL: "postgres://x@127.0.0.1:1/x", E2E_SEM_INSTALAR: "1", E2E_ESPERA_APP: "10", E2E_SEM_TESTES: "1", SAIDA: join(dir, "saida") };
    // Sem spawnSync: o dono da porta precisa responder enquanto o ci.sh espera.
    const child = spawn("bash", [ci, "parte", "1", "1"], { env, timeout: 120000 });
    let stderr = "";
    child.stderr.on("data", (d) => (stderr += d));
    const status = await new Promise((ok) => child.on("close", ok));
    assert.equal(status, 1);
    assert.match(stderr, /o Google de mentira não subiu/);
  } finally {
    busy.close();
    busy.closeAllConnections();
  }
});

test("ci.sh sem argumento diz o uso e sai com 2", () => {
  const r = spawnSync("bash", [ci], { encoding: "utf8" });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /uso: ci\.sh/);
});
