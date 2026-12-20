// #174 (restos do #167): o desenho do sorteio de 300 nós e 600 ligações com nome, no app (não no esquema do
// layout): cola o código no painel "Código do diagrama", aplica, mede o tempo até o desenho aparecer e
// captura o quadro inteiro e um trecho a 100 %, a 1280 e a 390 px.
// O código é `web/test/fixtures/geradores/sorteio-300-600.txt` com ` : chamada` em cada ligação, como o
// teste de tempo em Go (`internal/dsl/limit_test.go`). Uso: node sorteio-300.mjs
import { readFileSync } from "node:fs";

import { api, base, launch, log, open, shot, widths } from "./lib.mjs";

const PR = Number(process.env.DRAW_PR ?? 0);
const fixture = new URL("../../web/test/fixtures/geradores/sorteio-300-600.txt", import.meta.url);
const source = readFileSync(fixture, "utf8").replace(/^(n\d+ > n\d+)$/gm, "$1 : chamada");
log(`código: ${source.split("\n").filter((l) => /^n\d+ > n\d+ : chamada$/.test(l)).length} ligações com nome, ${source.split("\n").filter((l) => /^n\d+$/.test(l)).length} nós`);

const b = await launch();
for (const width of widths) {
  const { ctx, page } = await open(b, { width, theme: "claro" });
  const id = (await api(page, "POST", "/api/scenes", { title: "Sorteio de 300 nós", elements: [] })).body.id;
  await page.goto(`${base}/scene/${id}`);
  const abrir = page.getByRole("button", { name: "Código do diagrama" });
  if (await abrir.isVisible()) await abrir.click();
  else {
    await page.getByRole("button", { name: "Menu" }).click();
    await page.getByRole("menuitem", { name: "Código do diagrama" }).click();
  }
  await page.getByRole("textbox", { name: "Código do diagrama" }).fill(source);
  const t0 = Date.now();
  await page.getByRole("button", { name: "Aplicar" }).click();
  // O desenho está pronto quando o painel volta a "Aplicar" (sem "Aplicando…") e o desenho salva com os elementos.
  await page.getByRole("button", { name: "Aplicar" }).waitFor({ timeout: 300000 });
  // O editor salva em lotes: espera a contagem de elementos do desenho salvo parar de mudar.
  let elementos = 0;
  let igual = 0;
  for (let i = 0; i < 240 && igual < 4; i++) {
    const r = await api(page, "GET", `/api/scenes/${id}`);
    const n = r.body.scene.elements.filter((e) => !e.isDeleted).length;
    igual = n > 0 && n === elementos ? igual + 1 : 0;
    elementos = n;
    await page.waitForTimeout(500);
  }
  const segundos = ((Date.now() - t0) / 1000).toFixed(1);
  const nos = (await api(page, "GET", `/api/scenes/${id}`)).body.scene.elements.filter((e) => !e.isDeleted && e.customData?.dsl?.k === "node").length;
  log(`${width}px: "Aplicar" até a contagem salva parar de mudar (inclui 2 s de espera): ${segundos} s; ${elementos} elementos, ${nos} nós`);
  const fechar = page.locator("aside[data-panel]").getByRole("button", { name: "Fechar painel" });
  if (await fechar.count()) await fechar.first().click();
  await page.getByRole("button", { name: "Caber na tela" }).click();
  await page.waitForTimeout(1500);
  log(`${width}px: zoom depois de "Caber na tela": ${await page.getByRole("button", { name: /^\d+%$/ }).textContent()}`);
  await shot(page, PR, `sorteio-300-600-app-quadro-inteiro-${width}`);
  await page.getByRole("button", { name: /^\d+%$/ }).click();
  await page.waitForTimeout(1500);
  await shot(page, PR, `sorteio-300-600-app-zoom-100-${width}`);
  await ctx.request.delete(`${base}/api/scenes/${id}`).catch(() => undefined);
  await ctx.close();
}
await b.close();
