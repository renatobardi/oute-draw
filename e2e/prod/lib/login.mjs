// O oauth2-proxy do E2E no CI (#611): quem monta a configuração é o próprio `docker compose`, a partir do
// deploy/compose.yaml e de e2e/compose.login.yaml (o que é do ambiente). A pasta de uma instância tem o .env, o
// emails.txt e uma pasta deploy/, de onde o compose.yaml os acha como na produção (../.env e ../emails.txt).
// Uso: node login.mjs up <pasta> <projeto>   sobe o container do proxy
//      node login.mjs env <pasta>            escreve o ambiente dele, separado por NUL, para rodar o binário sem Docker
import { spawnSync } from "node:child_process";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const COMPOSE = fileURLToPath(new URL("../../../deploy/compose.yaml", import.meta.url));
export const OVERRIDE = fileURLToPath(new URL("../../compose.login.yaml", import.meta.url));
export const SERVICE = "oauth2-proxy";

/** O ambiente de quem chama não entra na configuração: uma variável solta trocaria, calada, o que o compose.yaml diz. */
const cleanEnv = () => Object.fromEntries(["PATH", "HOME", "DOCKER_HOST", "DOCKER_CONFIG", "XDG_RUNTIME_DIR"].filter((k) => process.env[k]).map((k) => [k, process.env[k]]));

const compose = ({ dir, compose: file = COMPOSE, override, project, everyProfile }, args) => {
  const files = [file, override].filter(Boolean).flatMap((f) => ["-f", f]);
  const flags = [...(project ? ["-p", project] : []), ...(everyProfile ? ["--profile", "*"] : []), ...files, "--project-directory", join(dir, "deploy"), "--env-file", join(dir, ".env")];
  const r = spawnSync("docker", ["compose", ...flags, ...args], { encoding: "utf8", env: cleanEnv() });
  if (r.status !== 0) throw new Error(`docker compose ${args[0]} falhou: ${r.stderr || r.error?.message}`);
  return r.stdout;
};

/** A configuração que o compose monta, como objeto. Sem `override`, é a da produção. */
export const render = (opts) => JSON.parse(compose(opts, ["config", "--format", "json"]));

/** O que o binário do oauth2-proxy precisa para rodar fora do container: o ambiente do serviço, com os caminhos da máquina. */
export const localProxy = (config) => {
  const { command, entrypoint, environment, volumes = [] } = config.services[SERVICE];
  if (command || entrypoint) throw new Error("o compose.yaml passou a usar command ou entrypoint no oauth2-proxy: sem Docker o roteiro não sabe repeti-lo");
  const paths = new Map(volumes.map((v) => [v.target, v.source]));
  // O `config` devolve o $ literal dobrado, para o resultado poder ser lido de novo pelo compose.
  const env = Object.fromEntries(Object.entries(environment).map(([k, v]) => [k, paths.get(v) ?? String(v ?? "").replaceAll("$$", "$")]));
  return { env, args: [] };
};

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const [verb, dir, project] = process.argv.slice(2);
  if (!dir || !(verb === "env" || (verb === "up" && project))) {
    console.error("uso: login.mjs up <pasta> <projeto> | env <pasta>");
    process.exit(2);
  }
  const opts = { dir: resolve(dir), override: OVERRIDE, project };
  try {
    if (verb === "up") compose(opts, ["up", "-d", "--no-deps", "--quiet-pull", SERVICE]);
    else process.stdout.write(Object.entries(localProxy(render(opts)).env).map(([k, v]) => `${k}=${v}\0`).join(""));
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
}
