// A guarda contra a configuração falsa do E2E chegar à produção (#611). O oauth2-proxy lê a configuração do ambiente,
// da linha de comando e de arquivos: a guarda só aceita o primeiro caminho (sem command, sem entrypoint, e montado só o
// emails.txt), confere o ambiente que o `docker compose` monta de fato e procura os três endereços em todo deploy/.
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SERVICE, render } from "./login.mjs";

/** O endereço de autorização, o da troca do código e o da conferência, em qualquer grafia (ambiente, flag ou arquivo). */
const ADDRESS = /(login|redeem|validate)[-_]?url/i;
const MOUNTED = ["/etc/oauth2-proxy/emails.txt"];
/** O que o compose.yaml exige para montar a configuração; os valores não importam. */
const REQUIRED = ["DRAW_PUBLIC_URL", "DRAW_PUBLICAR", "DRAW_DATABASE_URL", "DRAW_SECRET"];

const rendered = (deploy) => {
  const dir = mkdtempSync(join(tmpdir(), "e2e-guarda-"));
  try {
    mkdirSync(join(dir, "deploy"));
    writeFileSync(join(dir, ".env"), REQUIRED.map((k) => `${k}=1\n`).join(""));
    writeFileSync(join(dir, "emails.txt"), "");
    return render({ dir, compose: join(deploy, "compose.yaml"), everyProfile: true });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

/** Cada motivo por que este deploy/ não pode ir para a produção; vazio quando está certo. */
export const deployOffenses = (deploy) => {
  const offenses = [];
  for (const file of readdirSync(deploy, { recursive: true, withFileTypes: true }).filter((f) => f.isFile())) {
    const path = join(file.parentPath, file.name);
    readFileSync(path, "utf8").split("\n").forEach((line, i) => {
      if (ADDRESS.test(line)) offenses.push(`${file.name}:${i + 1} fala num endereço do provedor de login: ${line.trim()}`);
    });
  }
  const { services } = rendered(deploy);
  // O que o compose montou, e não o texto: um nome escapado no YAML aparece aqui como o processo o recebe.
  for (const [name, service] of Object.entries(services))
    for (const key of [...Object.keys(service.environment ?? {}), ...[service.command ?? [], service.entrypoint ?? []].flat()])
      if (ADDRESS.test(key)) offenses.push(`o serviço ${name} recebe ${key}`);
  const proxy = services[SERVICE];
  if (!proxy) return [...offenses, `o compose.yaml não tem o serviço ${SERVICE}`];
  if (proxy.command) offenses.push(`o ${SERVICE} tem command: a guarda só aceita configuração pelo ambiente`);
  if (proxy.entrypoint) offenses.push(`o ${SERVICE} tem entrypoint`);
  for (const v of proxy.volumes ?? []) if (!MOUNTED.includes(v.target)) offenses.push(`o ${SERVICE} monta ${v.target}, que pode ser um arquivo de configuração`);
  return offenses;
};
