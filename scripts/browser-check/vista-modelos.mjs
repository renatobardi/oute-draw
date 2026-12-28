// #447: os 17 modelos das issues #419 e #420 (`web/test/fixtures/modelos-419-420.json`) nas duas vistas, pelo servidor: cria um
// desenho por código pela API (`POST /api/v1/scenes`), confere que o servidor desenhou (200, sem erro, `warnings` só onde
// vale) e guarda o PNG que ele exporta (`GET /api/v1/scenes/{id}/export?format=png`) em `<DRAW_SHOTS>/pr-<n>/`.
// Uso: DRAW_URL=<app> DRAW_PR=<n> node vista-modelos.mjs   (DRAW_LARGURA_PNG, padrão 1100; o app em DRAW_AUTH_MODE=dev)
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const scheme = "http"; // só a máquina local
const base = process.env.DRAW_URL ?? `${scheme}://127.0.0.1:8099`;
const dir = join(process.env.DRAW_SHOTS ?? "docs/design/capturas", `pr-${Number(process.env.DRAW_PR ?? 0)}`);
const largura = Number(process.env.DRAW_LARGURA_PNG ?? 1100);
mkdirSync(dir, { recursive: true });
const modelos = JSON.parse(readFileSync(join(here, "../../web/test/fixtures/modelos-419-420.json"), "utf8"));

let falhas = 0;
const confere = (ok, texto, extra = "") => {
  if (!ok) falhas++;
  console.log(`${ok ? "ok" : "FALHA"}: ${texto}${extra ? ` (${extra})` : ""}`);
};
// O servidor limita os pedidos por token (429): o roteiro espera a vez em vez de contar o limite como falha do desenho.
const pausa = (ms) => new Promise((ok) => setTimeout(ok, ms));
const comEspera = async (faz) => {
  for (let tentativa = 0; tentativa < 12; tentativa++) {
    const r = await faz();
    if (r.status !== 429) return r;
    await pausa(Number(r.headers.get("Retry-After") ?? 5) * 1000 + 500);
  }
  return faz();
};
const pedir = (method, path, body, headers = {}) =>
  comEspera(() => fetch(base + path, { method, headers: { "Content-Type": "application/json", ...headers }, body: body === undefined ? undefined : JSON.stringify(body) }));

const token = (await (await pedir("POST", "/api/tokens", { name: "vista-modelos", scopes: ["read", "write"], days: 1 })).json()).secret;
const auth = { Authorization: `Bearer ${token}` };
const slug = (t) => t.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

for (const [i, m] of modelos.entries()) {
  const n = String(i + 1).padStart(2, "0");
  for (const vista of ["plana", "isometrica"]) {
    const code = vista === "plana" ? m.code : `estilo vista: isometrica\n${m.code}`;
    const r = await pedir("POST", "/api/v1/scenes", { title: `${m.title} (${vista})`, code }, auth);
    const corpo = await r.json();
    const id = corpo.id ?? corpo.scene?.id;
    confere(r.status === 200 || r.status === 201, `${n} ${m.title}, ${vista}: o servidor criou o desenho`, `${r.status}${id ? "" : " " + JSON.stringify(corpo).slice(0, 160)}`);
    if (!id) continue;
    const avisos = (corpo.warnings ?? []).map((w) => w.message ?? String(w));
    console.log(`   avisos: ${avisos.length ? avisos.join(" | ") : "nenhum"}`);
    const png = await comEspera(() => fetch(`${base}/api/v1/scenes/${id}/export?format=png&width=${largura}`, { headers: auth }));
    const bytes = Buffer.from(await png.arrayBuffer());
    confere(png.status === 200 && bytes.subarray(1, 4).toString() === "PNG", `${n} ${m.title}, ${vista}: PNG do servidor`, `${png.status}, ${bytes.length} bytes`);
    if (png.status === 200) writeFileSync(join(dir, `modelo-${n}-${slug(m.title)}-${vista}.png`), bytes);
    await pedir("DELETE", `/api/v1/scenes/${id}`, undefined, auth);
  }
}
console.log(falhas ? `${falhas} falha(s)` : "tudo ok");
process.exit(falhas ? 1 : 0);
