// #289: a senha de um link novo tem ao menos 8 caracteres, e quem erra a senha muitas vezes passa a esperar.
// Confere, a 1280 e a 390 px, no Chromium: (1) em "Compartilhar", uma senha curta é recusada com a frase na
// janela e nenhum link é criado, e uma de 8 caracteres cria o link; (2) na tela "Desenho protegido", a senha
// errada diz "Senha incorreta" e, depois do limite, "Muitas tentativas"; a senha certa não abre enquanto espera.
// `DRAW_FASE=antes` contra um app da `main` só guarda as capturas de antes.
// Uso: NODE_PATH=… node senha-de-link.mjs   (variáveis: DRAW_URL, DRAW_PR, DRAW_SHOTS, DRAW_FASE)
import { mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT ?? "playwright");
const base = process.env.DRAW_URL ?? "http://127.0.0.1:8099";
const dir = join(process.env.DRAW_SHOTS ?? "docs/design/capturas", `pr-${process.env.DRAW_PR ?? "XXX"}`);
const FASE = process.env.DRAW_FASE ?? "depois";
const depois = FASE === "depois";
mkdirSync(dir, { recursive: true });
const log = (...a) => console.log(...a);
let falhas = 0;
const confere = (ok, texto) => {
  if (!ok) falhas++;
  log(`${ok ? "ok" : "FALHA"} ${texto}`);
};

const b = await chromium.launch();
for (const width of [1280, 390]) {
  const ctx = await b.newContext({ viewport: { width, height: width < 500 ? 844 : 800 } });
  const page = await ctx.newPage();
  const shot = (name) => page.screenshot({ path: join(dir, `${name}-${FASE}-${width}.png`) });
  const post = async (path, data) => (await ctx.request.post(base + path, { data })).json();
  const id = (await post("/api/scenes", { title: "Senha de link" })).id;

  // (1) Compartilhar: senha curta.
  await page.goto(`${base}/scene/${id}`);
  await page.getByRole("button", { name: "Compartilhar", exact: true }).click();
  const janela = page.getByRole("dialog");
  await janela.getByPlaceholder("Sem senha").fill("curta");
  await janela.getByRole("button", { name: "Criar link" }).click();
  await page.waitForTimeout(800);
  const links = async () => (await (await ctx.request.get(`${base}/api/scenes/${id}/shares`)).json()).length;
  const aviso = (await janela.getByRole("alert").allTextContents()).join(" ");
  log(`${width}: senha "curta" -> aviso "${aviso}", links criados: ${await links()}`);
  if (depois) confere(/ao menos 8 caracteres/.test(aviso) && (await links()) === 0, `${width}: senha curta recusada com a frase, sem link`);
  await shot("05-editor-compartilhar-senha-curta");
  if (depois) {
    await janela.getByPlaceholder("Sem senha").fill("12345678");
    await janela.getByRole("button", { name: "Criar link" }).click();
    await page.waitForTimeout(800);
    confere((await links()) === 1 && (await janela.getByRole("alert").count()) === 0, `${width}: senha de 8 caracteres cria o link e o aviso some`);
    await page.keyboard.press("Escape");
    confere((await page.getByRole("dialog").count()) === 0, `${width}: a janela fecha com Esc`);
  }

  // (2) Desenho protegido: tentativas.
  const link = await post(`/api/scenes/${id}/shares`, { mode: "view", password: "s3nha-do-link" });
  await page.goto(`${base}/s/${link.token}`);
  const senha = page.getByLabel("Senha");
  const tenta = async (texto) => {
    await senha.fill(texto);
    await page.getByRole("button", { name: "Abrir desenho" }).click();
    await page.waitForTimeout(500);
    return (await page.getByRole("alert").allTextContents()).join(" ");
  };
  const primeira = await tenta("errada");
  log(`${width}: 1ª senha errada -> "${primeira}"`);
  if (depois && width === 1280) confere(/Senha incorreta/.test(primeira), `${width}: a senha errada diz "Senha incorreta"`);
  if (!depois) await shot("06-link-senha-errada");
  if (depois) {
    let n = 1;
    let frase = primeira;
    while (!/Muitas tentativas/.test(frase) && n < 12) {
      frase = await tenta("errada");
      n++;
    }
    confere(/Muitas tentativas/.test(frase), `${width}: depois de ${n} tentativas a tela diz "${frase}"`);
    const certa = await tenta("s3nha-do-link");
    confere(/Muitas tentativas/.test(certa) && (await senha.count()) === 1, `${width}: a senha certa não abre enquanto espera ("${certa}")`);
    await shot("06-link-muitas-tentativas");
  }
  await ctx.request.delete(`${base}/api/scenes/${id}?permanent=1`).catch(() => undefined);
  await ctx.close();
}
await b.close();
log(falhas ? `${falhas} FALHA(S)` : "todas as conferências ok");
process.exit(falhas ? 1 : 0);
