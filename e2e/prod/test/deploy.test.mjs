// A configuração falsa do E2E não chega à produção (#611): deploy/ não define os três endereços do provedor, por
// nenhum caminho que o oauth2-proxy leia, e o Google de mentira não entra na imagem.
import assert from "node:assert/strict";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { deployOffenses } from "../lib/deploy-guard.mjs";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const dirs = [];
after(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

const compose = readFileSync(join(root, "deploy/compose.yaml"), "utf8");
/** Uma cópia de deploy/ com um defeito. */
const deployWith = (files) => {
  const dir = mkdtempSync(join(tmpdir(), "e2e-deploy-"));
  dirs.push(dir);
  cpSync(join(root, "deploy"), dir, { recursive: true });
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
  return dir;
};
const inProxy = (yaml) => compose.replace("      OAUTH2_PROXY_PROVIDER: google\n", `      OAUTH2_PROXY_PROVIDER: google\n${yaml}`);
const inService = (yaml) => compose.replace("    mem_limit: 192m\n", `    mem_limit: 192m\n${yaml}`);

test("o deploy/ do repositório não define nenhum dos três endereços", () => {
  assert.deepEqual(deployOffenses(join(root, "deploy")), []);
});

test("cada um dos três endereços reprova, em cada forma de defini-lo", () => {
  for (const what of ["login", "redeem", "validate"]) {
    const env = `OAUTH2_PROXY_${what.toUpperCase()}_URL`;
    const forms = {
      "variável no compose": { "compose.yaml": inProxy(`      ${env}: http://127.0.0.1:1/x\n`) },
      "nome escapado no YAML": { "compose.yaml": inProxy(`      "OAUTH2_PROXY_${what.toUpperCase()}\\x5FURL": http://127.0.0.1:1/x\n`) },
      "linha de comando": { "compose.yaml": inService(`    command: ["--${what}-url=http://127.0.0.1:1/x"]\n`) },
      "em outro serviço": { "compose.yaml": compose.replace("      DRAW_AUTH_MODE: proxy\n", `      DRAW_AUTH_MODE: proxy\n      ${env}: http://127.0.0.1:1/x\n`) },
      "exemplo do .env": { "env.example": `${env}=http://127.0.0.1:1/x\n` },
      "arquivo de configuração": { "oauth2-proxy.cfg": `${what}_url = "http://127.0.0.1:1/x"\n` },
      "configuração alpha": { "alpha.yaml": `providers:\n- ${what}URL: http://127.0.0.1:1/x\n` },
    };
    for (const [how, files] of Object.entries(forms)) assert.notDeepEqual(deployOffenses(deployWith(files)), [], `${env}: ${how} passou`);
  }
});

test("com o nome escapado no YAML, reprova também na linha de comando de outro serviço e num serviço de perfil inativo", () => {
  const other = (yaml) => compose.replace("services:\n", `services:\n  outro:\n    image: busybox\n${yaml}`);
  for (const what of ["login", "redeem", "validate"]) {
    const forms = {
      command: `    command: ["--${what}\\x2Durl=http://127.0.0.1:1/x"]\n`,
      entrypoint: `    entrypoint: ["/x", "--${what}\\x2Durl=http://127.0.0.1:1/x"]\n`,
      "perfil inativo": `    profiles: ["desligado"]\n    environment:\n      "OAUTH2_PROXY_${what.toUpperCase()}\\x5FURL": http://127.0.0.1:1/x\n`,
    };
    for (const [how, yaml] of Object.entries(forms)) {
      const text = other(yaml);
      assert.notEqual(text, compose, `o defeito "${how}" não entrou no compose`);
      assert.notDeepEqual(deployOffenses(deployWith({ "compose.yaml": text })), [], `${what}: ${how} passou`);
    }
  }
});

test("o proxy só se configura pelo ambiente: linha de comando, entrypoint ou outro arquivo montado reprovam", () => {
  const forms = {
    command: inService('    command: ["--config=/etc/x.cfg"]\n'),
    entrypoint: inService('    entrypoint: ["/x"]\n'),
    volume: compose.replace("      - ../emails.txt:/etc/oauth2-proxy/emails.txt:ro\n", "      - ../emails.txt:/etc/oauth2-proxy/emails.txt:ro\n      - ../proxy.cfg:/etc/x.cfg:ro\n"),
    "sem o serviço": compose.replace("  oauth2-proxy:\n", "  outro-proxy:\n"),
  };
  for (const [how, text] of Object.entries(forms)) {
    assert.notEqual(text, compose, `o defeito "${how}" não entrou no compose`);
    assert.notDeepEqual(deployOffenses(deployWith({ "compose.yaml": text })), [], how);
  }
});

test("o Google de mentira não entra na imagem: e2e/ fica fora do contexto do build, e nada o traz de volta", () => {
  const lines = readFileSync(join(root, ".dockerignore"), "utf8").split("\n").map((l) => l.trim());
  assert.ok(lines.includes("e2e"), ".dockerignore não tira e2e/ do contexto");
  assert.deepEqual(lines.filter((l) => l.startsWith("!")), [], "uma exceção do .dockerignore pode trazer e2e/ de volta");
  const copies = readFileSync(join(root, "Dockerfile"), "utf8").split("\n").filter((l) => /^(COPY|ADD)\b/.test(l));
  assert.deepEqual(copies.filter((l) => /\be2e\b/.test(l)), []);
});
