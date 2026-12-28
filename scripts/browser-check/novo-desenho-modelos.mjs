// #414 (PR do catálogo sem linha compartilhada): "Novo desenho" e o cartão do canvas vazio leem do catálogo gerado.
//  1. as capturas de "Novo desenho" (os modelos do catálogo e as miniaturas) e do cartão "Comece seu desenho", a 1280 e a 390 px, claro e escuro,
//     com `DRAW_FASE=antes` (app da `main`) ou `depois` (o head); o mesmo roteiro nos dois permite comparar pixel a pixel;
//  2. os modelos, nas duas telas: cada botão cria o desenho com o título do modelo (os por código, com o painel de código);
//  3. recarregar a página antes de o painel de código desenhar (o timer de 100 ms do painel não dispara até o recarregamento):
//     o desenho criado pelo modelo por código (Sequência) e pelo "Colar código" abre desenhado, e a chave sai do `sessionStorage`.
// Uso: PLAYWRIGHT_CORE=… DRAW_URL=… [BROWSER=firefox|chromium|webkit] [PLAYWRIGHT_EXECUTABLE=…] [DRAW_PR=n] [DRAW_FASE=antes|depois] [DRAW_SO=1,2,3] node novo-desenho-modelos.mjs
// Dados de teste só: o repositório é público.
import { mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";

const pw = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE ?? "playwright-core");
const eng = process.env.BROWSER ?? "firefox";
const scheme = "http"; // só a máquina local
const base = process.env.DRAW_URL ?? `${scheme}://127.0.0.1:8099`;
const FASE = process.env.DRAW_FASE ?? "depois";
const PR = process.env.DRAW_PR ?? "0";
const so = (process.env.DRAW_SO ?? "1,2,3").split(",");
const dir = join(process.env.DRAW_SHOTS ?? "docs/design/capturas", `pr-${PR}`);
let falhas = 0;
const confere = (ok, t, extra = "") => { if (!ok) falhas++; console.log(`${ok ? "ok" : "FALHA"}: ${t}${extra ? ` (${extra})` : ""}`); };

const b = await pw[eng].launch(process.env.PLAYWRIGHT_EXECUTABLE ? { executablePath: process.env.PLAYWRIGHT_EXECUTABLE } : {});
console.log(`== ${eng} ${b.version()} (${FASE})`);

const MODELOS = ["Arquitetura", "Fluxo", "Sequência", "Modelo de dados", "Roadmap", "Retro",
  // Os nove da entrega à operação e de IA (#420).
  "Esteira de entrega", "Ambientes e promoção", "SLO e alertas", "Recuperação de desastre", "Descomissionamento", "Ciclo AI-DLC", "Do spec ao código", "Agente com RAG", "Lakehouse medalhão"];
const open = async ({ width = 1280, theme = "claro", esticar = false } = {}) => {
  const ctx = await b.newContext({ viewport: { width, height: width < 500 ? 844 : 800 }, colorScheme: theme === "escuro" ? "dark" : "light" });
  await ctx.addInitScript((t) => localStorage.setItem("oute-draw-theme", t), theme === "escuro" ? "dark" : "light");
  // O timer de 100 ms do painel de código só dispara se a página não pediu para esticá-lo (`sessionStorage.__esticar === "1"`).
  if (esticar) await ctx.addInitScript(() => {
    const st = window.setTimeout.bind(window);
    window.setTimeout = (fn, d, ...a) => (d === 100 && sessionStorage.getItem("__esticar") === "1" ? 0 : st(fn, d, ...a));
  });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => console.log("    erro na página:", e.message.slice(0, 160)));
  return { ctx, page };
};
const shot = async (page, name) => { mkdirSync(dir, { recursive: true }); await page.screenshot({ path: join(dir, `${name}.png`) }); };
const idDe = (page) => page.url().split("/scene/")[1]?.split(/[/?#]/)[0];
const cena = async (ctx, id) => {
  const j = await (await ctx.request.get(`${base}/api/scenes/${id}`)).json();
  return (j.scene?.elements ?? j.elements ?? []).filter((e) => !e.isDeleted);
};
const salvo = async (ctx, id, ok, ms = 12000) => {
  const fim = Date.now() + ms;
  let els = [];
  while (Date.now() < fim) { els = await cena(ctx, id); if (ok(els)) return els; await new Promise((r) => setTimeout(r, 400)); }
  return els;
};
const abreDialogo = async (page) => {
  await page.goto(`${base}/`);
  await page.getByRole("button", { name: "Novo desenho" }).first().click();
  await page.locator("dialog[open]").waitFor();
};
const painelCodigo = (page) => page.locator('textarea[aria-label="Código do diagrama"]');

// 1. Capturas.
if (so.includes("1")) {
  console.log("-- 1. capturas");
  for (const theme of ["claro", "escuro"]) for (const width of [1280, 390]) {
    const { ctx, page } = await open({ width, theme });
    await abreDialogo(page);
    await page.waitForTimeout(1500); // a miniatura gerada do código espera o layout
    const cartoes = await page.locator("dialog[open] button").evaluateAll((els) => els.filter((e) => e.querySelector("svg[viewBox='-20 -40 700 380']")).length);
    confere(cartoes >= MODELOS.length, `${theme} ${width} px: "Novo desenho" mostra ao menos as ${MODELOS.length} miniaturas da lista (o catálogo cresce com as outras issues)`, `${cartoes}`);
    const vazias = await page.locator("dialog[open] svg[viewBox='-20 -40 700 380']").evaluateAll((els) => els.filter((s) => s.children.length === 0).length);
    confere(vazias === 0, `${theme} ${width} px: nenhuma miniatura vazia`, `${vazias} vazias`);
    await shot(page, `01-home-novo-desenho-${theme}-${FASE}-${width}`);
    await ctx.close();
  }
  // Cartão do canvas vazio.
  for (const width of [1280, 390]) {
    const { ctx, page } = await open({ width });
    await abreDialogo(page);
    await page.getByRole("button", { name: /Em branco/ }).click();
    await page.getByText("Comece seu desenho").first().waitFor();
    await page.getByRole("button", { name: /Usar um modelo/ }).click();
    const nomes = await page.locator("section[aria-labelledby] button").evaluateAll((els) => els.map((e) => e.textContent.trim()));
    confere(MODELOS.every((n) => nomes.some((x) => x.startsWith(n))), `${width} px: o cartão "Comece seu desenho" lista os ${MODELOS.length} modelos`, nomes.join(" | ").slice(0, 160));
    await shot(page, `05-editor-comece-seu-desenho-${FASE}-${width}`);
    await ctx.close();
  }
}

// 2. Os modelos, nas duas telas.
if (so.includes("2")) {
  console.log("-- 2. os modelos");
  for (const tela of ["Novo desenho", "cartão"]) for (const nome of MODELOS) {
    const { ctx, page } = await open();
    await abreDialogo(page);
    if (tela === "cartão") { await page.getByRole("button", { name: /Em branco/ }).click(); await page.getByText("Comece seu desenho").first().waitFor(); await page.getByRole("button", { name: /Usar um modelo/ }).click(); await page.getByRole("button", { name: new RegExp(`^${nome}(?![\\p{L}]| de )`, "u") }).click(); }
    else { await page.getByRole("button", { name: new RegExp(`^${nome}(?![\\p{L}]| de )`, "u") }).click(); await page.getByRole("button", { name: "Criar desenho" }).click(); } // #418: escolhe o modelo, depois o estilo
    await page.locator("canvas").first().waitFor();
    const id = idDe(page) ?? await page.waitForURL(/\/scene\//).then(() => idDe(page));
    const els = await salvo(ctx, id, (e) => e.length > 0, 10000);
    const titulo = (await (await ctx.request.get(`${base}/api/scenes`)).json()).find((s) => s.id === id)?.title;
    confere(els.length > 0 && (tela === "cartão" || titulo === nome), `${tela}: "${nome}" cria o desenho com os elementos do modelo`, `${els.length} elementos; título "${titulo}"`);
    await ctx.close();
  }
}

// 3. Recarregar antes de o painel desenhar.
if (so.includes("3")) {
  console.log("-- 3. recarregar antes de o painel desenhar");
  for (const caso of ["modelo Sequência", "Colar código"]) {
    const { ctx, page } = await open({ esticar: true });
    await abreDialogo(page);
    await page.evaluate(() => sessionStorage.setItem("__esticar", "1"));
    if (caso === "Colar código") {
      await page.getByRole("button", { name: /Colar código/ }).click();
      await page.locator("dialog[open] textarea").fill("flowchart LR\n  A[Cliente] --> B[API]");
      await page.getByRole("button", { name: "Desenhar", exact: true }).click();
    } else { await page.getByRole("button", { name: /^Sequência/ }).click(); await page.getByRole("button", { name: "Criar desenho" }).click(); }
    await page.locator("canvas").first().waitFor();
    const id = idDe(page);
    await page.waitForTimeout(1500);
    confere((await cena(ctx, id)).length === 0, `${caso}: com o timer do painel parado, o desenho segue vazio (a página ainda não desenhou)`);
    const guardado = await page.evaluate(() => Object.keys(sessionStorage).filter((k) => k.startsWith("oute-draw:pending:")));
    console.log(`visto: chaves do sessionStorage antes de recarregar: ${guardado.join(",") || "nenhuma"}`);
    await page.evaluate(() => sessionStorage.setItem("__esticar", "0"));
    await page.reload();
    await page.locator("canvas").first().waitFor();
    const els = await salvo(ctx, id, (e) => e.length > 0, 12000);
    confere(els.length > 0, `${caso}: depois de recarregar, o desenho abre desenhado`, `${els.length} elementos`);
    await page.waitForTimeout(800);
    const resta = await page.evaluate(() => Object.keys(sessionStorage).filter((k) => k.startsWith("oute-draw:pending:")));
    confere(resta.length === 0, `${caso}: a fila sai do sessionStorage quando o painel trata o código`, resta.join(","));
    await shot(page, `05-editor-recarregado-${caso === "Colar código" ? "colado" : "sequencia"}-${eng}-${FASE}-1280`);
    await ctx.close();
  }
}

await b.close();
console.log(falhas ? `\n${falhas} falha(s)` : "\ntudo ok");
process.exit(falhas ? 1 : 0);
