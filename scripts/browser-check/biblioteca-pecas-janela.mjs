// #451: a Biblioteca (janela lateral) antes e depois do grupo "Peças isométricas". Mesma conferência nos dois apps
// (`DRAW_FASE=antes` contra um app da `main`, `depois` contra o do PR): abre a Biblioteca a 1280, 1100, 1024, 768 e 390 px, guarda a captura,
// diz se o grupo de peças está lá e, em cada largura, como a janela fecha (botão "Fechar painel", Esc e clique fora).
// Larguras de 768 a 1100 px: a Biblioteca aberta e fechada, e com o grupo (depois) o botão de uma peça tem de estar à vista
// e livre (o elemento no ponto central do botão é o próprio botão).
// Uso: node biblioteca-pecas-janela.mjs   (DRAW_URL, DRAW_PR, DRAW_SHOTS, DRAW_FASE, BROWSER)
import { api, base, launch, log, open, shot } from "./lib.mjs";

const PR = Number(process.env.DRAW_PR ?? 0);
const FASE = process.env.DRAW_FASE ?? "depois";
let falhas = 0;
const b = await launch();
for (const width of [1280, 1100, 1024, 768, 390]) {
  const { ctx, page } = await open(b, { width, theme: "claro" });
  const id = (await api(page, "POST", "/api/scenes", { title: "Janela", elements: [] })).body.id;
  await page.goto(`${base}/scene/${id}`);
  await page.getByRole("button", { name: "Caber na tela" }).waitFor();
  const painel = page.locator("aside[data-panel]");
  const abrir = async () => {
    await page.getByRole("button", { name: "Biblioteca" }).click();
    await painel.first().waitFor();
  };
  await abrir();
  const grupo = painel.locator('section[aria-label="Peças isométricas: Arquitetura"]');
  const tem = (await grupo.count()) === 1;
  log(`${width}: grupo de peças ${tem ? "presente" : "ausente"} (${FASE})`);
  if (FASE === "depois" && !tem) falhas++;
  if (width === 1280 || width === 390 || width === 768) await shot(page, PR, `05-editor-biblioteca-${FASE}-${width}`);
  if (tem && width >= 768 && width <= 1100) {
    const botao = grupo.getByTitle("Inserir Fila");
    await botao.scrollIntoViewIfNeeded();
    const livre = await botao.evaluate((el) => { const r = el.getBoundingClientRect(); const t = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return !!t && (t === el || el.contains(t)); });
    log(`${width}: o botão de uma peça está à vista e livre: ${livre}`);
    if (!livre) falhas++;
  }
  // Como a janela fecha.
  const visivel = async () => (await painel.count()) > 0 && (await painel.first().isVisible());
  await painel.getByRole("button", { name: "Fechar painel" }).first().click();
  await page.waitForTimeout(400);
  log(`${width}: botão "Fechar painel" fecha: ${!(await visivel())}`);
  await abrir();
  await page.keyboard.press("Escape");
  await page.waitForTimeout(400);
  log(`${width}: Esc fecha: ${!(await visivel())}`);
  if (await visivel()) await painel.getByRole("button", { name: "Fechar painel" }).first().click();
  await abrir();
  await page.mouse.click(width - 30, 140);
  await page.waitForTimeout(400);
  log(`${width}: clique fora fecha: ${!(await visivel())}`);
  await ctx.close();
}
await b.close();
log(falhas ? `${falhas} falha(s)` : "tudo certo");
process.exit(falhas ? 1 : 0);
