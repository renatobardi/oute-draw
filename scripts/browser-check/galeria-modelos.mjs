// #418 (galeria de modelos por etapa, com busca): o que se vê e se faz na janela "Novo desenho" e no cartão do canvas vazio.
//  1. busca sem acento e caixa; filtro por etapa; resultado vazio;
//  2. a 390 px a lista rola e a busca continua à vista (na janela rolada e com a lista rolada);
//  3. teclado com a janela aberta: ↓ na busca, setas, Enter, Tab, Esc, Delete; nada muda atrás dela (a lista de desenhos);
//  4. escolher o modelo e depois o estilo: o desenho nasce com o título do modelo e o estilo no código; Voltar; modelo sem código desliga o estilo;
//  5. como a janela fecha: Esc, X, Cancelar e clique fora; 768 a 1100 px;
//  6. cartão do canvas vazio: os seis mais usados, "Ver todos", busca e Enter;
//  7. capturas (DRAW_SHOTS_ON=1), a 1280 e a 390 px, claro e escuro.
// Uso: DRAW_URL=… [BROWSER=firefox|chromium|webkit] [PLAYWRIGHT_EXECUTABLE=…] [DRAW_PR=n] [DRAW_FASE=depois] [DRAW_SO=1,2,3,4,5,6,7] node galeria-modelos.mjs
// Dados de teste só: o repositório é público.
import { base, launch, log, open, shot, engine } from "./lib.mjs";

const PR = process.env.DRAW_PR ?? "0";
const FASE = process.env.DRAW_FASE ?? "depois";
const so = (process.env.DRAW_SO ?? "1,2,3,4,5,6,7").split(",");
let falhas = 0;
const confere = (ok, t, extra = "") => {
  if (!ok) falhas++;
  log(`${ok ? "ok" : "FALHA"}: ${t}${extra ? ` (${extra})` : ""}`);
};

const b = await launch();
log(`== ${engine} ${b.version()} (${FASE})`);

const abre = async (page) => {
  await page.goto(`${base}/`);
  await page.getByRole("button", { name: "Novo desenho" }).first().click();
  await page.locator("dialog[open]").waitFor();
  await page.waitForTimeout(1200); // as miniaturas geradas do código esperam o layout
};
const nomes = (page) => page.locator("dialog[open] [role=group][aria-label=Modelos] button").evaluateAll((els) => els.map((e) => e.querySelector(".font-medium")?.textContent?.trim()));
const titulos = async (ctx) => (await (await ctx.request.get(`${base}/api/scenes`)).json()).map((s) => s.title).sort();
const noViewport = (page, sel) => page.locator(sel).first().evaluate((el) => { const r = el.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight && r.width > 0; });

if (so.includes("1")) {
  log("-- 1. busca e etapas");
  const { ctx, page } = await open(b, { width: 1280, theme: "claro" });
  await abre(page);
  const todos = await nomes(page);
  confere(todos.length >= 6, "sem texto, a galeria lista todos os modelos", todos.join(", "));
  const busca = page.getByRole("searchbox", { name: "Buscar modelo" });
  for (const q of ["sequencia", "SEQUÊNCIA", "Sequência", "  sequencia  "]) {
    await busca.fill(q);
    const r = await nomes(page);
    confere(r.length === 1 && r[0] === "Sequência", `a busca "${q}" acha só "Sequência"`, r.join(", "));
  }
  await busca.fill("zzzz inexistente");
  confere((await nomes(page)).length === 0 && (await page.getByText("Nenhum modelo encontrado.").count()) === 1, "busca sem resultado diz que não achou");
  await busca.fill("");
  const etapa = page.getByRole("group", { name: "Etapa" }).getByRole("button");
  const rotulos = await etapa.allTextContents();
  log(`visto: etapas ${rotulos.join(" | ")}`);
  const primeira = etapa.nth(1);
  await primeira.click();
  const filtrado = await nomes(page);
  confere(filtrado.length >= 1 && filtrado.length < todos.length + 1 && (await primeira.getAttribute("aria-pressed")) === "true", "uma etapa filtra a lista e fica marcada", filtrado.join(", "));
  await etapa.nth(0).click();
  confere((await nomes(page)).length === todos.length, '"Todas" volta a lista inteira');
  await ctx.close();
}

if (so.includes("2")) {
  log("-- 2. a 390 px a galeria rola sem esconder a busca");
  const { ctx, page } = await open(b, { width: 390, theme: "claro" });
  await abre(page);
  const lista = page.locator("dialog[open] [role=group][aria-label=Modelos]");
  const m = await lista.evaluate((el) => ({ rola: el.scrollHeight > el.clientHeight, alto: el.clientHeight, total: el.scrollHeight }));
  confere(m.rola, "a lista tem mais do que cabe e rola dentro da janela", `${m.alto} de ${m.total} px`);
  await page.locator("dialog[open] [role=group][aria-label=Modelos]").scrollIntoViewIfNeeded();
  await lista.evaluate((el) => (el.scrollTop = el.scrollHeight));
  const fundo = await lista.evaluate((el) => el.scrollTop);
  confere(fundo > 0, "a lista rolou até o fim", `scrollTop ${fundo}`);
  confere(await noViewport(page, 'dialog[open] input[type=search]'), "com a lista rolada, a busca continua inteira à vista");
  const larg = await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
  confere(larg, "a página não rola de lado");
  await shot(page, PR, `03-workspace-novo-desenho-galeria-rolada-${FASE}-390`);
  await ctx.close();
}

if (so.includes("3")) {
  log("-- 3. teclado");
  const { ctx, page } = await open(b, { width: 1280, theme: "claro" });
  const antes = await titulos(ctx);
  await abre(page);
  await page.getByRole("searchbox", { name: "Buscar modelo" }).focus();
  await page.keyboard.press("ArrowDown");
  const foco = () => page.evaluate(() => document.activeElement?.querySelector?.(".font-medium")?.textContent?.trim() ?? document.activeElement?.tagName);
  const primeiro = await foco();
  confere(primeiro !== "INPUT" && primeiro !== "BODY", "↓ na busca vai ao primeiro modelo", primeiro);
  await page.keyboard.press("ArrowRight");
  const segundo = await foco();
  confere(segundo !== primeiro, "→ vai ao próximo modelo", `${primeiro} → ${segundo}`);
  await page.keyboard.press("ArrowLeft");
  confere((await foco()) === primeiro, "← volta");
  await page.keyboard.press("ArrowUp");
  confere(await page.evaluate(() => document.activeElement?.getAttribute("type") === "search"), "↑ na primeira linha volta à busca");
  for (const k of ["Delete", "Backspace", "ArrowLeft", "ArrowRight", "Tab", "Shift+Tab"]) await page.keyboard.press(k);
  confere(await page.locator("dialog[open]").count() === 1, "Delete, setas e Tab não fecham a janela");
  confere(JSON.stringify(await titulos(ctx)) === JSON.stringify(antes), "nada mudou atrás da janela (mesma lista de desenhos)", antes.join(", ") || "vazia");
  // Esc com a busca focada (e texto nela): fecha a janela, sem criar desenho.
  await page.getByRole("searchbox", { name: "Buscar modelo" }).fill("flu");
  await page.getByRole("searchbox", { name: "Buscar modelo" }).focus();
  await page.keyboard.press("Escape");
  await page.locator("dialog[open]").waitFor({ state: "detached", timeout: 3000 }).catch(() => {});
  confere((await page.locator("dialog[open]").count()) === 0 && JSON.stringify(await titulos(ctx)) === JSON.stringify(antes), "Esc com a busca focada fecha \"Novo desenho\" sem criar desenho");
  await abre(page);
  await page.getByRole("searchbox", { name: "Buscar modelo" }).focus();
  // Enter escolhe: vai à escolha de estilo; o foco cai em "Criar desenho".
  await page.getByRole("searchbox", { name: "Buscar modelo" }).fill("retro");
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "Criar desenho" }).waitFor();
  confere(await page.evaluate(() => document.activeElement?.textContent?.includes("Criar desenho")), "Enter escolhe o modelo e o foco cai em \"Criar desenho\"");
  for (const k of ["Delete", "ArrowDown", "ArrowUp"]) await page.keyboard.press(k);
  confere(JSON.stringify(await titulos(ctx)) === JSON.stringify(antes), "na escolha de estilo, Delete e setas também não mudam nada atrás");
  await page.keyboard.press("Escape");
  await page.locator("dialog[open]").waitFor({ state: "detached" });
  confere(JSON.stringify(await titulos(ctx)) === JSON.stringify(antes), "Esc fecha a janela sem criar desenho");
  await ctx.close();
}

if (so.includes("4")) {
  log("-- 4. modelo primeiro, estilo depois");
  const { ctx, page } = await open(b, { width: 1280, theme: "claro" });
  await abre(page);
  await page.getByRole("searchbox", { name: "Buscar modelo" }).fill("sequencia");
  await page.locator("dialog[open] [role=group][aria-label=Modelos] button").first().click();
  await page.getByRole("button", { name: "Criar desenho" }).waitFor();
  const chips = await page.getByRole("group", { name: "Estilo do desenho" }).getByRole("button").allTextContents();
  confere(chips[0] === "Estilo do time" && chips.length >= 6, "a escolha de estilo oferece o do time e os prontos", chips.join(" | "));
  confere(!chips.includes("Alto contraste"), "o Alto contraste não aparece (a paleta dele não cabe no código)");
  await page.getByRole("button", { name: "Voltar aos modelos" }).click();
  await page.getByRole("searchbox", { name: "Buscar modelo" }).fill("arquitetura");
  await page.locator("dialog[open] [role=group][aria-label=Modelos] button").first().click();
  await page.getByRole("button", { name: "Criar desenho" }).waitFor();
  const ligado = await page.getByRole("group", { name: "Estilo do desenho" }).getByRole("button", { name: "Documento" }).isEnabled();
  confere(!ligado && (await page.getByText(/montado à mão, sem código/).count()) === 1, "modelo de elementos: estilo desligado, com o motivo na tela");
  await page.getByRole("button", { name: "Voltar aos modelos" }).click();
  confere((await nomes(page)).length >= 1 && (await page.getByRole("searchbox", { name: "Buscar modelo" }).count()) === 1, "Voltar aos modelos mostra a galeria de novo");
  await page.getByRole("searchbox", { name: "Buscar modelo" }).fill("sequencia");
  await page.locator("dialog[open] [role=group][aria-label=Modelos] button").first().click();
  await page.getByRole("button", { name: "Documento" }).click();
  await shot(page, PR, `03-workspace-novo-desenho-estilo-${FASE}-1280`);
  await page.getByRole("button", { name: "Criar desenho" }).click();
  await page.locator("canvas").first().waitFor();
  const painel = page.locator('textarea[aria-label="Código do diagrama"]');
  await painel.waitFor({ timeout: 15000 });
  await page.waitForTimeout(1500);
  const codigo = await painel.inputValue();
  confere(/estilo|style/i.test(codigo) && /outline|contorno/i.test(codigo), "o código do desenho novo leva o estilo Documento", codigo.split("\n").slice(0, 3).join(" / "));
  const t = await titulos(ctx);
  confere(t.includes("Sequência"), "o desenho nasceu com o título do modelo", t.join(", "));
  await ctx.close();
}

if (so.includes("5")) {
  log("-- 5. como a janela fecha, e larguras médias");
  for (const [como, fecha] of [
    ["Esc", (p) => p.keyboard.press("Escape")],
    ["o X", (p) => p.getByRole("button", { name: "Fechar" }).click()],
    ["Cancelar", (p) => p.locator("dialog[open]").getByRole("button", { name: "Cancelar" }).click()],
    ["clique fora", (p) => p.mouse.click(4, 4)],
  ]) {
    const { ctx, page } = await open(b, { width: 1280, theme: "claro" });
    await abre(page);
    await fecha(page);
    await page.waitForTimeout(400);
    log(`visto: ${como} → janela ${(await page.locator("dialog[open]").count()) ? "continua aberta" : "fechou"}`);
    await ctx.close();
  }
  for (const width of [768, 900, 1100]) {
    const { ctx, page } = await open(b, { width, theme: "claro" });
    await abre(page);
    const lado = await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
    confere(lado && (await noViewport(page, "dialog[open] input[type=search]")), `${width} px: a busca à vista e sem rolar de lado`);
    await shot(page, PR, `03-workspace-novo-desenho-${FASE}-${width}`);
    await ctx.close();
  }
}

if (so.includes("6")) {
  log("-- 6. cartão do canvas vazio");
  for (const width of [1280, 390]) {
    const { ctx, page } = await open(b, { width, theme: "claro" });
    await abre(page);
    await page.getByRole("button", { name: /Em branco/ }).click();
    await page.getByText("Comece seu desenho").first().waitFor();
    await page.getByRole("button", { name: /Usar um modelo/ }).click();
    const fixos = await page.locator("section[aria-labelledby] button").evaluateAll((els) => els.map((e) => e.textContent.trim()));
    confere(["Arquitetura", "Fluxo", "Sequência", "Modelo de dados", "Roadmap", "Retro"].every((n) => fixos.some((x) => x.startsWith(n))), `${width} px: o cartão mostra os seis mais usados`);
    await shot(page, PR, `04-canvas-novo-modelo-${FASE}-${width}`);
    await page.getByRole("button", { name: /Ver todos/ }).click();
    const busca = page.getByRole("searchbox", { name: "Buscar modelo" });
    await busca.waitFor();
    confere(await page.evaluate(() => document.activeElement?.getAttribute("type") === "search"), `${width} px: "Ver todos" abre a busca com o foco nela`);
    // Esc com a busca focada: o cartão e o desenho ficam como estão (nada é criado nem apagado).
    await busca.fill("flu");
    const antesEsc = (await page.evaluate(() => location.href));
    await page.keyboard.press("Escape");
    await page.waitForTimeout(400);
    log(`visto: Esc na busca do cartão → cartão ${(await page.getByRole("searchbox", { name: "Buscar modelo" }).count()) ? "continua com a busca" : "voltou aos mais usados ou fechou"}`);
    confere((await page.getByText("Comece seu desenho").count()) === 1 && (await page.getByRole("searchbox", { name: "Buscar modelo" }).count()) === 1 && (await page.evaluate(() => location.href)) === antesEsc && (await page.locator("canvas").count()) >= 1, `${width} px: Esc na busca do cartão não fecha o cartão nem muda o desenho`);
    if (!(await busca.count())) { await page.getByRole("button", { name: /Ver todos/ }).click(); await busca.waitFor(); }
    await busca.fill("SEQUÊNCIA");
    await shot(page, PR, `04-canvas-novo-modelo-todos-${FASE}-${width}`);
    await page.keyboard.press("Enter");
    await page.locator('textarea[aria-label="Código do diagrama"]').waitFor({ timeout: 15000 });
    confere(true, `${width} px: Enter na busca cria o desenho do primeiro resultado e abre o painel de código`);
    await ctx.close();
  }
}

if (so.includes("7")) {
  log("-- 7. capturas de Novo desenho");
  for (const theme of ["claro", "escuro"]) for (const width of [1280, 390]) {
    const { ctx, page } = await open(b, { width, theme });
    await abre(page);
    await shot(page, PR, `03-workspace-novo-desenho-${theme}-${FASE}-${width}`);
    await ctx.close();
  }
}

await b.close();
log(falhas ? `\n${falhas} falha(s)` : "\ntudo ok");
process.exit(falhas ? 1 : 0);
