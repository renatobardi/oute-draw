// #426 (seis modelos de fluxo com decisão e terminal): "Novo desenho" e o desenho que cada modelo cria.
//  1. capturas de "Novo desenho" a 1280 e 390 px (`DRAW_FASE=antes` contra um app da `main`, `depois` no head);
//  2. cada um dos seis modelos novos cria o desenho com o título dele e losango/elipse nos elementos salvos; captura a 1280 px;
//  3. de 768 a 1100 px, com o painel de código aberto e fechado, o diálogo cabe e as seis miniaturas aparecem;
//  4. como o diálogo fecha (botão, Esc, clique fora) e o teclado com ele aberto (Delete, Backspace, Tab, setas, Esc): o desenho não muda.
// Uso: PLAYWRIGHT_CORE=… DRAW_URL=… [BROWSER=firefox|chromium|webkit] [PLAYWRIGHT_EXECUTABLE=…] [DRAW_PR=n] [DRAW_FASE=antes|depois] [DRAW_SO=1,2,3,4] node modelos-fluxo.mjs
// Dados de teste só: o repositório é público.
import { mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";

const pw = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE ?? "playwright-core");
const eng = process.env.BROWSER ?? "firefox";
const base = process.env.DRAW_URL ?? "http://127.0.0.1:8099";
const FASE = process.env.DRAW_FASE ?? "depois";
const PR = process.env.DRAW_PR ?? "0";
const so = (process.env.DRAW_SO ?? "1,2,3,4").split(",");
const dir = join(process.env.DRAW_SHOTS ?? "docs/design/capturas", `pr-${PR}`);
let falhas = 0;
const confere = (ok, t, extra = "") => { if (!ok) falhas++; console.log(`${ok ? "ok" : "FALHA"}: ${t}${extra ? ` (${extra})` : ""}`); };
const NOVOS = [
  ["Árvore de decisão", "arvore-de-decisao"], ["Fluxograma", "fluxograma"], ["Máquina de estados", "maquina-de-estados"],
  ["Resposta a incidente", "resposta-a-incidente"], ["Runbook (fluxo)", "runbook"], ["Plano de volta", "plano-de-volta"],
];

const b = await pw[eng].launch(process.env.PLAYWRIGHT_EXECUTABLE ? { executablePath: process.env.PLAYWRIGHT_EXECUTABLE } : {});
console.log(`== ${eng} ${b.version()} (${FASE})`);
const open = async (width = 1280) => {
  const ctx = await b.newContext({ viewport: { width, height: width < 500 ? 844 : 800 } });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => console.log("    erro na página:", e.message.slice(0, 160)));
  return { ctx, page };
};
const shot = async (page, name) => { mkdirSync(dir, { recursive: true }); await page.screenshot({ path: join(dir, `${name}.png`) }); };
const abreDialogo = async (page) => {
  await page.goto(`${base}/`);
  await page.getByRole("button", { name: "Novo desenho" }).first().click();
  await page.locator("dialog[open]").waitFor();
  await page.waitForTimeout(1500);
};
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
const idDe = (page) => page.url().split("/scene/")[1]?.split(/[/?#]/)[0];
const nomesDoDialogo = (page) => page.locator("dialog[open] button").evaluateAll((els) => els.map((e) => e.textContent.trim()));

if (so.includes("1")) {
  console.log("-- 1. capturas de Novo desenho");
  for (const width of [1280, 390]) {
    const { ctx, page } = await open(width);
    await abreDialogo(page);
    const nomes = await nomesDoDialogo(page);
    if (FASE === "depois") confere(NOVOS.every(([n]) => nomes.some((x) => x.startsWith(n))), `${width} px: o diálogo lista os seis modelos novos`);
    await shot(page, `01-home-novo-desenho-${FASE}-${width}`);
    if (FASE === "depois") {
      // Rolado até os seis cartões novos, que ficam no fim da lista; cada miniatura tem de ter desenho.
      const cartoes = page.locator("dialog[open] button").filter({ has: page.locator("svg[viewBox='-20 -40 700 380']") });
      for (const [nome] of NOVOS) {
        const c = cartoes.filter({ hasText: nome }).first();
        const formas = await c.locator("svg[viewBox='-20 -40 700 380']").evaluate((v) => v.children.length).catch(() => 0);
        confere(formas > 0, `${width} px: a miniatura de "${nome}" tem desenho`, `${formas} elementos`);
      }
      await cartoes.filter({ hasText: NOVOS[NOVOS.length - 1][0] }).first().scrollIntoViewIfNeeded();
      await page.waitForTimeout(500);
      await shot(page, `01-home-novo-desenho-novos-depois-${width}`);
      // E até o fim da lista, onde ficam os que o primeiro corte deixa pela metade.
      await page.locator("dialog[open], dialog[open] *").evaluateAll((els) => els.forEach((e) => { if (e.scrollHeight > e.clientHeight + 20) e.scrollTop = e.scrollHeight; }));
      await page.waitForTimeout(500);
      await shot(page, `01-home-novo-desenho-novos-fim-depois-${width}`);
      await cartoes.filter({ hasText: NOVOS[0][0] }).first().scrollIntoViewIfNeeded();
      await page.waitForTimeout(500);
      await shot(page, `01-home-novo-desenho-novos-arvore-depois-${width}`);
    }
    await ctx.close();
  }
}

if (so.includes("2") && FASE === "depois") {
  console.log("-- 2. cada modelo cria o desenho");
  for (const [nome, slug] of NOVOS) {
    const { ctx, page } = await open(1280);
    await abreDialogo(page);
    await page.locator("dialog[open] button").filter({ hasText: nome }).first().click(); // texto literal, sem montar regex
    await page.locator("canvas").first().waitFor();
    await page.waitForURL(/\/scene\//);
    const id = idDe(page);
    const els = await salvo(ctx, id, (e) => e.some((x) => x.type === "diamond") && e.some((x) => x.type === "ellipse"), 15000);
    const tipos = (t) => els.filter((e) => e.type === t).length;
    confere(tipos("diamond") >= 1 && tipos("ellipse") >= 1, `"${nome}": losango e elipse no desenho salvo`, `${tipos("diamond")} losangos, ${tipos("ellipse")} elipses, ${els.length} elementos`);
    const setas = els.filter((e) => e.type === "arrow");
    confere(setas.length >= 4 && setas.every((a) => a.startBinding && a.endBinding), `"${nome}": toda seta presa nas duas pontas`, `${setas.length} setas`);
    await page.waitForTimeout(800);
    await shot(page, `05-editor-${slug}-depois-1280`);
    if (nome === "Fluxograma") { await page.setViewportSize({ width: 390, height: 844 }); await page.waitForTimeout(800); await shot(page, `05-editor-${slug}-depois-390`); }
    await ctx.close();
  }
}

if (so.includes("3")) {
  console.log("-- 3. larguras de 768 a 1100 px");
  for (const width of [768, 900, 1100]) {
    const { ctx, page } = await open(width);
    await abreDialogo(page);
    const caixa = await page.locator("dialog[open]").boundingBox();
    confere(caixa && caixa.x >= 0 && caixa.x + caixa.width <= width + 1, `${width} px: o diálogo cabe na largura`, JSON.stringify(caixa));
    const sobra = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    confere(sobra <= 0, `${width} px: sem rolagem lateral`, `${sobra}`);
    if (FASE === "depois") {
      const nomes = await nomesDoDialogo(page);
      confere(NOVOS.every(([n]) => nomes.some((x) => x.startsWith(n))), `${width} px: os seis modelos novos aparecem`);
    }
    await shot(page, `01-home-novo-desenho-${FASE}-${width}`);
    await ctx.close();
  }
  if (FASE === "depois") for (const width of [768, 1100]) for (const painel of ["aberto", "fechado"]) {
    const { ctx, page } = await open(width);
    await abreDialogo(page);
    await page.getByRole("button", { name: /^Fluxograma/ }).click();
    await page.locator("canvas").first().waitFor();
    await page.waitForTimeout(1500);
    const campo = page.locator('textarea[aria-label="Código do diagrama"]');
    const aberto = await campo.isVisible().catch(() => false);
    if (painel === "fechado" && aberto) {
      // O X do próprio painel (o botão do cabeçalho some abaixo de 1024 px).
      await page.locator("aside, section, div").filter({ has: campo }).getByRole("button", { name: /Fechar/ }).first().click().catch(() => undefined);
    }
    await page.waitForTimeout(500);
    const agora = await campo.isVisible().catch(() => false);
    console.log(`visto: ${width} px, painel de código ${agora ? "aberto" : "fechado"} (pedido: ${painel})`);
    confere(agora === (painel === "aberto"), `${width} px: o painel de código está ${painel} como pedido`);
    const sobra = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    confere(sobra <= 0, `${width} px, painel ${painel}: sem rolagem lateral no editor`, `${sobra}`);
    await shot(page, `05-editor-fluxograma-painel-${painel}-depois-${width}`);
    await ctx.close();
  }
}

if (so.includes("4")) {
  console.log("-- 4. como o diálogo fecha e o teclado");
  const fecha = async (como) => {
    const { ctx, page } = await open(1280);
    await abreDialogo(page);
    if (como === "Esc") await page.keyboard.press("Escape");
    else if (como === "clique fora") await page.mouse.click(5, 5);
    else await page.locator("dialog[open]").getByRole("button", { name: /Fechar|Cancelar/ }).first().click();
    await page.waitForTimeout(600);
    const aberto = await page.locator("dialog[open]").count();
    console.log(`visto: ${como} → diálogo ${aberto ? "continua aberto" : "fechou"}`);
    await ctx.close();
    return !aberto;
  };
  for (const como of ["botão", "Esc", "clique fora"]) await fecha(como);
  // Teclado com o diálogo aberto sobre a lista de desenhos: nada atrás muda (a lista de desenhos do servidor fica igual).
  const { ctx, page } = await open(1280);
  await ctx.request.post(`${base}/api/scenes`, { data: { title: "Desenho de teste do teclado" } }).catch(() => undefined);
  const lista = async () => JSON.stringify((await (await ctx.request.get(`${base}/api/scenes`)).json()).map((s) => [s.id, s.title]).sort());
  const antes = await lista();
  await abreDialogo(page);
  await page.getByRole("heading").first().click().catch(() => undefined);
  for (const k of ["Control+a", "Delete", "Backspace", "Tab", "ArrowRight", "ArrowDown", "ArrowLeft", "ArrowUp"]) await page.keyboard.press(k);
  await page.waitForTimeout(1500);
  const ainda = await page.locator("dialog[open]").count();
  confere(ainda === 1, "teclado (Ctrl+A, Delete, Backspace, Tab e setas): o diálogo segue aberto");
  confere((await lista()) === antes, "teclado com o diálogo aberto: nenhum desenho some nem muda de título");
  await page.keyboard.press("Escape");
  await page.waitForTimeout(500);
  console.log(`visto: Esc depois das teclas → diálogo ${(await page.locator("dialog[open]").count()) ? "continua aberto" : "fechou"}`);
  await ctx.close();
}

await b.close();
console.log(falhas ? `\n${falhas} falha(s)` : "\ntudo ok");
process.exit(falhas ? 1 : 0);
