// #281 e #295: o diálogo de IA dentro do editor, a 1280 e 390 px, claro e escuro. O provedor é um servidor falso deste roteiro;
// o app é o de verdade. Exercita: gerar, editar (prévia, descartar, aplicar), IA desligada no workspace, sem crédito, teto do dia
// atingido, texto longo e pedido grande demais, como a janela fecha, e Delete, setas e Tab com ela aberta.
// Uso: PLAYWRIGHT=… DRAW_URL=… DRAW_TETO=… DRAW_PSQL="psql …" [BROWSER=webkit] [DRAW_ANTES=…] node ia-no-editor.mjs
//  - DRAW_URL: app local em DRAW_AUTH_MODE=proxy, DRAW_SIGNUP=open e uma OPENROUTER_API_KEY qualquer; DRAW_TETO: outro, no mesmo banco, com
//    DRAW_AI_DAILY_LIMIT_USD=0.000001; DRAW_ANTES: o de antes, igual a DRAW_TETO, só para a captura do teto.
//  - Os binários saem com `DefaultBaseURL` (internal/ai/ai.go) trocado por http://127.0.0.1:47150, onde este roteiro atende.
//  - Capturas só no Chromium, em DRAW_SHOTS.
import { spawnSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";

const pw = createRequire(import.meta.url)(process.env.PLAYWRIGHT ?? "playwright");
const eng = process.env.BROWSER ?? "chromium", dir = process.env.DRAW_SHOTS;
const { DRAW_URL, DRAW_TETO, DRAW_ANTES } = process.env;
if (dir) mkdirSync(dir, { recursive: true });
let falhas = 0, pedidos = 0;
const confere = (ok, t) => { if (!ok) falhas++; console.log(`${ok ? "ok" : "FALHA"}: ${t}`); };

const GERA = '// tipo: fluxo\nestilo direcao: baixo\napi "API" [papel: servico]\nbanco "Banco" [papel: dados]\napi > banco : lê e grava';
const EDITA = JSON.stringify({ ops: [{ op: "add_node", id: "cache", label: "Cache", role: "dados" }, { op: "add_edge", from: "api", to: "cache" }, { op: "update_node", id: "banco", label: "Postgres" }] });
const falso = http.createServer((q, r) => {
  let corpo = "";
  q.on("data", (d) => (corpo += d)).on("end", () => {
    pedidos++;
    const { model, messages } = JSON.parse(corpo), texto = JSON.stringify(messages[0].content).includes("You edit one diagram") ? EDITA : GERA;
    setTimeout(() => { r.setHeader("Content-Type", "application/json"); r.end(JSON.stringify({ id: `r${pedidos}`, model, choices: [{ message: { role: "assistant", content: texto }, finish_reason: "stop" }], usage: { prompt_tokens: 100, completion_tokens: 50, cost: 0.001 } })); }, 700);
  });
}).listen(47150, "127.0.0.1");
const sql = (s) => { const r = spawnSync(`${process.env.DRAW_PSQL} -v ON_ERROR_STOP=1`, { shell: true, encoding: "utf8", input: `SELECT set_config('app.cross_workspace', 'on', false);\n${s}` }); if (r.status) throw new Error(r.stderr); };

const b = await pw[eng].launch();
const T = Date.now().toString(36);
const A = `ana-${T}@exemplo.test`, slug = `ia-${T}`, W = `/api/w/${slug}`;
const api = async (m, p, body) => { const r = await fetch(DRAW_URL + p, { method: m, headers: { "X-Forwarded-Email": A, "Content-Type": "application/json", Accept: "application/json" }, body: body && JSON.stringify(body) }); const t = await r.text(); return t ? JSON.parse(t) : null; };
await api("GET", "/api/me");
await api("POST", "/api/workspaces", { name: "Time de Plataforma", slug });
const saldo = (n) => sql(`UPDATE workspace_ai_balances SET balance_micro = ${n} WHERE workspace_id = (SELECT id FROM workspaces WHERE slug = '${slug}');`);
const vivos = async (id) => (await api("GET", `${W}/scenes/${id}`)).scene.elements.filter((e) => !e.isDeleted);
const marca = (els) => JSON.stringify(els.map((e) => [e.id, e.version, e.x, e.y]).sort());

const abre = async (url, id, w, tema) => {
  const ctx = await b.newContext({ baseURL: url, viewport: { width: w, height: w < 500 ? 844 : 800 }, extraHTTPHeaders: { "X-Forwarded-Email": A } });
  await ctx.addInitScript((t) => localStorage.setItem("oute-draw-theme", t), tema === "escuro" ? "dark" : "light");
  const page = await ctx.newPage();
  page.on("pageerror", (e) => console.log("    erro na página:", e.message.slice(0, 160)));
  await page.goto(`/w/${slug}/scene/${id}`);
  await page.locator("canvas").first().waitFor();
  await page.waitForTimeout(2000);
  const fechar = page.getByRole("button", { name: /^Fechar/ }).first(); // o cartão de início
  if (await fechar.isVisible().catch(() => false)) await fechar.click();
  const dlg = page.locator("dialog[open]");
  return { ctx, page, dlg, // Pelo teclado: a 390 px, com algo selecionado, a folha Propriedades cobre este botão.
    janela: async () => { await page.getByRole("button", { name: "Texto para diagrama (IA)" }).press("Enter"); await dlg.waitFor(); await page.waitForTimeout(500); await dlg.getByRole("tab", { name: "Texto para diagrama" }).click(); await dlg.locator("textarea").focus(); }, erro: async () => { await dlg.getByRole("alert").waitFor({ timeout: 15000 }); return dlg.getByRole("alert").innerText(); }, aviso: () => dlg.locator("p[role=status]").first().innerText() };
};
const enviar = (dlg) => dlg.getByRole("button", { name: /Inserir no desenho|Pedir a edição/ });

for (const w of [1280, 390]) for (const tema of ["claro", "escuro"]) {
  console.log(`== ${eng} ${b.version()} ${w} px, ${tema}`);
  await api("PUT", `${W}/ai/enabled`, { enabled: true });
  const { id } = await api("POST", `${W}/scenes`, { title: "Diálogo de IA" });
  const shot = (page, estado, fase = "") => dir && eng === "chromium" ? page.screenshot({ path: `${dir}/05-editor-ia-${tema}-${estado}${fase}-${w}.png` }) : null;
  const { ctx, page, dlg, janela, erro, aviso } = await abre(DRAW_URL, id, w, tema);

  // Gerar.
  await janela();
  confere(await enviar(dlg).isDisabled(), `sem texto, o botão fica desligado; aviso: ${await aviso()}`);
  const campo = dlg.locator("textarea");
  await campo.fill("á".repeat(3990)); await campo.press("End"); await page.keyboard.type("b".repeat(30));
  confere((await campo.inputValue()).length === 4000, `texto grande demais: o campo para em ${(await campo.inputValue()).length} caracteres`);
  await campo.fill("API que lê e grava num banco");
  await shot(page, "gerar");
  const caixa = await dlg.boundingBox();
  confere(caixa.x >= 0 && caixa.x + caixa.width <= w && (await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)), `a janela cabe na largura (${Math.round(caixa.x)} a ${Math.round(caixa.x + caixa.width)} de ${w})`);
  await enviar(dlg).click();
  await dlg.waitFor({ state: "hidden", timeout: 30000 });
  await page.waitForTimeout(3500);
  const gerado = await vivos(id);
  confere(gerado.some((e) => e.text === "API") && gerado.some((e) => e.text === "Banco"), `gerar: a janela fecha e o desenho ganha ${gerado.length} elementos`);

  // Teclas com a janela aberta e o desenho selecionado; e como ela fecha.
  const painel = page.getByRole("button", { name: "Fechar painel" });
  if (await painel.isVisible().catch(() => false)) await painel.click();
  await page.locator("canvas.interactive").focus().catch(() => {});
  await page.mouse.click(w - 60, 300);
  await page.keyboard.press("ControlOrMeta+a");
  await page.waitForTimeout(500);
  await janela();
  const antes = marca(await vivos(id));
  const teclas = ["Delete", "Backspace", "ArrowLeft", "ArrowDown"];
  for (const k of teclas) await page.keyboard.press(k);
  const focos = [];
  for (let i = 0; i < 9; i++) { await page.keyboard.press("Tab"); focos.push(await page.evaluate(() => (document.activeElement === document.body ? "navegador" : document.activeElement.closest("dialog[open]") ? "dentro" : `FORA: ${document.activeElement.getAttribute("aria-label")}`))); if (focos.at(-1) === "dentro" && i < 3) for (const k of teclas) await page.keyboard.press(k); }
  await page.waitForTimeout(2500);
  confere(antes === marca(await vivos(id)) && (await dlg.count()) === 1 && !focos.some((f) => f.startsWith("FORA")), `Delete, Backspace, setas e Tab com a janela aberta: o desenho não muda; foco: ${[...new Set(focos)]}`);
  await page.keyboard.press("Escape"); await page.waitForTimeout(300);
  const fecha = [`Esc: ${(await dlg.count()) ? "não fecha" : "fecha"}`];
  await janela(); await dlg.getByRole("button", { name: "Cancelar" }).click(); await page.waitForTimeout(300);
  fecha.push(`Cancelar: ${(await dlg.count()) ? "não fecha" : "fecha"}`);
  await janela(); await dlg.getByRole("button", { name: /^Fechar/ }).click(); await page.waitForTimeout(300);
  fecha.push(`Fechar (×): ${(await dlg.count()) ? "não fecha" : "fecha"}`);
  await janela(); await page.mouse.click(4, 4); await page.waitForTimeout(300);
  fecha.push(`clique fora: ${(await dlg.count()) ? "não fecha" : "fecha"}`);
  confere(fecha[0].endsWith(": fecha") && fecha[1].endsWith(": fecha") && fecha[2].endsWith(": fecha") && antes === marca(await vivos(id)), fecha.join("; "));
  if (await dlg.count()) await page.keyboard.press("Escape");

  // Editar.
  await janela();
  await dlg.getByRole("tab", { name: "Editar o desenho" }).click();
  await campo.fill("ponha um cache e chame o banco de Postgres");
  await enviar(dlg).click();
  const previa = dlg.getByRole("region", { name: "Prévia da edição" });
  await previa.waitFor({ timeout: 30000 });
  await shot(page, "previa");
  console.log(`    prévia: ${(await previa.innerText()).replace(/\s*\n\s*/g, " / ").slice(0, 260)}`);
  await dlg.getByRole("button", { name: "Descartar" }).click();
  confere(antes === marca(await vivos(id)), "editar, Descartar: o desenho não muda");
  await enviar(dlg).click(); await previa.waitFor({ timeout: 30000 });
  await dlg.getByRole("button", { name: "Aplicar" }).click();
  await dlg.waitFor({ state: "hidden" }); await page.waitForTimeout(3500);
  const editado = (await vivos(id)).map((e) => e.text);
  confere(editado.includes("Cache") && editado.includes("Postgres"), "editar, Aplicar: entra o Cache, e o Banco vira Postgres");
  if (await painel.isVisible().catch(() => false)) await painel.click();

  // Recusas. As que podem mudar com a janela já aberta passam pelo servidor.
  const recusa = async (nome, prepara, volta, espera) => {
    await janela(); await campo.fill("API que lê e grava num banco");
    const n = pedidos;
    await prepara(); await enviar(dlg).click();
    const t = await erro();
    confere(espera.test(t) && pedidos === n, `${nome}, com a janela já aberta: "${t}"; nada foi ao provedor: ${pedidos === n}`);
    await page.keyboard.press("Escape"); await page.waitForTimeout(300);
    await janela(); await campo.fill("API que lê e grava num banco");
    const a = await aviso(), off = await enviar(dlg).isDisabled();
    confere(off, `${nome}, ao abrir: "${a.split(" O que você escreve")[0]}"; botão desligado: ${off}`);
    await shot(page, nome.replace(/ /g, "-").replace("é", "e"));
    await page.keyboard.press("Escape"); await volta(); await page.waitForTimeout(300);
  };
  await recusa("desligada", () => api("PUT", `${W}/ai/enabled`, { enabled: false }), () => api("PUT", `${W}/ai/enabled`, { enabled: true }), /desligada/);
  await recusa("sem crédito", () => saldo(0), () => saldo(1000000), /crédito/);
  await page.route("**/ai/text-to-diagram", (r) => r.fulfill({ status: 413, contentType: "application/json", body: JSON.stringify({ error: "this diagram is too large to send to the AI", code: "ai_input_too_large" }) }));
  await janela(); await campo.fill("API que lê e grava num banco"); await enviar(dlg).click();
  const grande = await erro();
  confere(/grande demais para a IA/.test(grande), `pedido grande demais (resposta 413 simulada): "${grande}"`);
  await shot(page, "grande-demais");
  await ctx.close();
  for (const [fase, url] of [["-antes", DRAW_ANTES], ["-depois", DRAW_TETO]]) {
    if (!url) continue;
    const t = await abre(url, id, w, tema), n = pedidos;
    await t.janela(); await t.dlg.locator("textarea").fill("API que lê e grava num banco"); await enviar(t.dlg).click();
    const msg = await t.erro();
    if (fase === "-depois") confere(/amanhã/.test(msg) && pedidos === n, `teto do dia atingido: "${msg}"; nada foi ao provedor: ${pedidos === n}`); else console.log(`    antes, teto do dia: "${msg}"`);
    await shot(t.page, "teto-do-dia", fase);
    await t.ctx.close();
  }
}
await b.close(); falso.close();
process.exit(falhas ? 1 : 0);
