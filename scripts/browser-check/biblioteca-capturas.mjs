// #174 (restos do #168): refaz, na main atual, as capturas da Biblioteca que o PR #168 fez em 8f509c8
// (antes de o #166 mudar `web/`): busca "a" com a linha "Mais N ícones de nuvem", dica do ícone, três nós
// inseridos, "Caber na tela", afastado (390 px), diálogo de exportar e a prévia em PNG e em SVG.
// Dois temas, 1280 e 390 px. Uso: node biblioteca-capturas.mjs
import { api, base, launch, log, open, shot, themes, widths } from "./lib.mjs";

const PR = Number(process.env.DRAW_PR ?? 0);
const NUVENS = [
  ["lambda", "Inserir AWS Lambda", "AWS"],
  ["function apps", "Inserir Azure Function Apps", "Azure"],
  ["bigquery", "Inserir Google Cloud BigQuery", "GCP"],
];

const b = await launch();
for (const theme of themes) {
  for (const width of widths) {
    const tag = `${theme}-${width}`;
    const { ctx, page } = await open(b, { width, theme });
    const id = (await api(page, "POST", "/api/scenes", { title: "Nuvens", elements: [] })).body.id;
    await page.goto(`${base}/scene/${id}`);
    await page.getByRole("button", { name: "Biblioteca" }).click();
    const busca = page.getByPlaceholder("Buscar formas e ícones");
    const legenda = page.getByPlaceholder("Opcional, do próximo ícone");

    await busca.fill("a");
    const mais = page.getByText(/^Mais \d+ ícones de nuvem/);
    await mais.waitFor();
    await mais.scrollIntoViewIfNeeded();
    log(`${tag}: "${await mais.textContent()}"`);
    await shot(page, PR, `05-editor-biblioteca-${theme}-mais-nuvens-${width}`);

    await busca.fill("lambda");
    const lambda = page.getByTitle("Inserir AWS Lambda").first();
    await lambda.hover();
    log(`${tag}: title = "${await lambda.getAttribute("title")}"`);
    await shot(page, PR, `05-editor-biblioteca-${theme}-dica-${width}`);

    for (const [texto, titulo, nome] of NUVENS) {
      await busca.fill(texto);
      await legenda.fill(nome);
      await page.getByTitle(titulo).first().click();
      await page.waitForTimeout(1500);
      log(`${tag}: inseriu "${titulo}", campo Legenda depois = "${await legenda.inputValue()}"`);
    }
    await shot(page, PR, `05-editor-biblioteca-${theme}-nos-${width}`);
    const fechar = page.locator("aside[data-panel]").getByRole("button", { name: "Fechar painel" });
    if (await fechar.count()) await fechar.first().click();
    // Os três nós seguem selecionados e o painel Propriedades cobriria o quadro: um clique no vazio os solta.
    await page.mouse.click(width - 24, 140);
    await page.waitForTimeout(500);
    await page.getByRole("button", { name: "Caber na tela" }).click();
    await page.waitForTimeout(1200);
    log(`${tag}: zoom depois de "Caber na tela" = ${await page.getByRole("button", { name: /^\d+%$/ }).textContent()}`);
    await shot(page, PR, `05-editor-biblioteca-${theme}-nos-caber-na-tela-${width}`);
    if (width < 500) {
      for (let i = 0; i < 3; i++) await page.getByRole("button", { name: "Afastar" }).click();
      await page.waitForTimeout(800);
      log(`${tag}: zoom afastado = ${await page.getByRole("button", { name: /^\d+%$/ }).textContent()}`);
      await shot(page, PR, `05-editor-biblioteca-${theme}-nos-afastado-${width}`);
    }

    await page.getByRole("button", { name: "Menu" }).click();
    await page.getByRole("menuitem", { name: "Exportar imagem…" }).click();
    const area = page.getByLabel("Área");
    if (await area.count()) await area.selectOption("board");
    await page.waitForTimeout(1200);
    await shot(page, PR, `05-editor-biblioteca-${theme}-exportar-dialogo-${width}`);
    for (const fmt of ["PNG", "SVG"]) {
      await page.getByRole("radiogroup", { name: "Formato" }).getByText(fmt, { exact: true }).click();
      await page.waitForTimeout(1200);
      const [down] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Exportar", exact: true }).click()]);
      log(`${tag}: ${fmt} baixado: ${down.suggestedFilename()}`);
      await page.waitForTimeout(500);
      await shot(page, PR, `05-editor-biblioteca-${theme}-exportar-${fmt.toLowerCase()}-${width}`);
    }
    await ctx.request.delete(`${base}/api/scenes/${id}`).catch(() => undefined);
    await ctx.close();
  }
}
await b.close();
