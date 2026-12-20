// #194: "Caber na tela" a 390 e a 1280 px, nos dois temas. Três nós de cor viva (a mesma do exemplo do #168: espaçados
// de 120 px) e a conferência, por pixel, de que cada um aparece inteiro, fora da barra de ferramentas, do dock de zoom
// e da folha do painel aberto. Sai com código 1 se algum nó ficar cortado ou coberto.
// Uso: node caber-na-tela.mjs   (variáveis: DRAW_URL, DRAW_PR, DRAW_SHOTS, DRAW_FASE = antes|depois)
import { api, base, launch, log, open, shot, themes, widths } from "./lib.mjs";
import { covers, elements, H, nodes, W } from "./caber-lib.mjs";

const PR = Number(process.env.DRAW_PR ?? 0);
const FASE = process.env.DRAW_FASE ?? "depois";

const b = await launch();
let falhas = 0;
for (const theme of themes) {
  for (const width of widths) {
    for (const painel of width < 500 ? [false, true] : [false]) {
      const tag = `${theme}-${width}${painel ? "-painel" : ""}`;
      const { ctx, page } = await open(b, { width, theme });
      const id = (await api(page, "POST", "/api/scenes", { title: "Caber", elements })).body.id;
      await page.goto(`${base}/scene/${id}`);
      await page.getByRole("button", { name: "Caber na tela" }).waitFor();
      await page.waitForTimeout(1200);
      if (painel) {
        await page.getByRole("button", { name: "Biblioteca" }).click();
        await page.waitForTimeout(600);
      }
      if (painel) {
        // A folha cobre o dock de zoom: com ela aberta, só o atalho Shift+1 chega ao "Caber na tela".
        await page.mouse.click(width - 24, 140);
        await page.keyboard.press("Shift+Digit1");
      } else await page.getByRole("button", { name: "Caber na tela" }).click();
      await page.waitForTimeout(1200);
      const zoom = (await page.getByRole("button", { name: /^\d+%$/ }).textContent()).trim();
      const nome = painel ? `05-editor-biblioteca-${theme}-caber-na-tela-${FASE}-${width}` : `05-editor-${theme}-caber-na-tela-${FASE}-${width}`;
      await shot(page, PR, nome);
      const png = await page.screenshot();
      const { out, canvas } = await covers(page);
      const { faixas, topo, fundo } = await nodes(page, png);
      const z = Number.parseInt(zoom, 10) / 100;
      const inteiros = faixas.length === 3 && Math.abs(fundo - topo + 1 - H * z) <= 3 + z * 2 && faixas.every(([a, e]) => Math.abs(e - a + 1 - W * z) <= 3 + z * 2);
      const dentro = faixas.length > 0 && faixas[0][0] >= canvas.left + 8 && faixas.at(-1)[1] <= canvas.right - 8 && topo >= canvas.top + 8 && fundo <= canvas.bottom - 8;
      // Fora das coberturas: nenhum retângulo de cobertura cruza a caixa dos nós.
      const box = faixas.length ? { left: faixas[0][0], right: faixas.at(-1)[1], top: topo, bottom: fundo } : null;
      const cruza = box ? out.filter((o) => o.left <= box.right && o.right >= box.left && o.top <= box.bottom && o.bottom >= box.top) : out;
      const ok = inteiros && dentro && cruza.length === 0;
      if (!ok) falhas++;
      log(`${ok ? "ok" : "FALHA"} ${tag}: zoom ${zoom}; nós visíveis ${faixas.length} (larguras ${faixas.map(([a, e]) => e - a + 1).join("/")} px, esperado ${(W * z).toFixed(0)}); caixa ${box ? JSON.stringify(box) : "—"}; cobertos por ${cruza.map((o) => `${o.nome}[${o.lado}]`).join(",") || "nada"}`);
      await ctx.request.delete(`${base}/api/scenes/${id}`).catch(() => undefined);
      await ctx.close();
    }
  }
}
await b.close();
log(falhas ? `${falhas} FALHA(S)` : "todas as conferências ok");
process.exit(falhas ? 1 : 0);
