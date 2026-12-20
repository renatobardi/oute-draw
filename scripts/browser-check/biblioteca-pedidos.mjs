// #174 (restos do #166): a Biblioteca no tema escuro, antes e depois do #166, e a contagem de pedidos de
// figuras do time separada em "grade visível" e "margem do loading=lazy".
//   antes  = app em 04ac464 (a main logo antes do #166), em DRAW_ANTES (padrão: a porta 8098 da máquina local)
//   depois = app no head, em DRAW_URL (padrão: a porta 8099 da máquina local)
// Os dois apontam para o mesmo banco, com 200 ícones `time-000`..`time-199`. Uso: node biblioteca-pedidos.mjs
import { join } from "node:path";
import { base, diffPNG, launch, log, open, shot, shots, themes, widths } from "./lib.mjs";

const PR = Number(process.env.DRAW_PR ?? 0);
const antes = process.env.DRAW_ANTES ?? base.replace(/:\d+$/, ":8098");
const pngURL = /\/api\/icons\/([^/]+)\/png$/;

const b = await launch();
const resultado = [];

for (const theme of themes) {
  for (const width of widths) {
    for (const lado of ["antes", "depois"]) {
      const url = lado === "antes" ? antes : base;
      const { ctx, page } = await open(b, { width, theme });
      const pedidos = [];
      page.on("request", (r) => {
        const m = pngURL.exec(new URL(r.url()).pathname);
        if (m) pedidos.push(m[1]);
      });
      const criado = await ctx.request.post(`${url}/api/scenes`, { data: { title: "Biblioteca", elements: [] } });
      const id = (await criado.json()).id;
      await page.goto(`${url}/scene/${id}`);
      await page.getByRole("button", { name: "Biblioteca" }).waitFor();
      const antesDeAbrir = pedidos.length;
      await page.getByRole("button", { name: "Biblioteca" }).click();
      await page.getByText("Ícones do time").waitFor();
      await page.waitForTimeout(2500);

      // A grade: cada <img> do time, onde está em relação à parte visível do painel.
      const medida = await page.evaluate(() => {
        const imgs = [...document.querySelectorAll("section[aria-label='Ícones do time'] img")];
        const painel = imgs[0]?.closest("aside");
        let area = painel?.getBoundingClientRect();
        // A parte do painel que rola: o primeiro ancestral com overflow vertical.
        for (let el = imgs[0]?.parentElement; el && el !== document.body; el = el.parentElement) {
          const o = getComputedStyle(el).overflowY;
          if ((o === "auto" || o === "scroll") && el.scrollHeight > el.clientHeight) {
            area = el.getBoundingClientRect();
            break;
          }
        }
        const dentro = (r) => area && r.bottom > area.top && r.top < area.bottom && r.right > area.left && r.left < area.right;
        const rows = imgs.map((i) => {
          const r = i.getBoundingClientRect();
          return { id: (/\/api\/icons\/([^/]+)\/png/.exec(i.getAttribute("src") ?? "") ?? [])[1], visivel: dentro(r), src: i.getAttribute("src") };
        });
        return { total: imgs.length, area: area && { top: area.top, bottom: area.bottom }, rows, comSrcDataURL: imgs.filter((i) => (i.getAttribute("src") ?? "").startsWith("data:")).length };
      });
      const pedidosAbrir = pedidos.slice(antesDeAbrir);
      const unicos = new Set(pedidosAbrir);
      const visiveis = medida.rows.filter((r) => r.visivel);
      const visiveisPedidos = visiveis.filter((r) => r.id && unicos.has(r.id)).length;
      const margemPedidos = [...unicos].filter((id) => !visiveis.some((r) => r.id === id)).length;
      const linha = { tema: theme, largura: width, lado, imgsNaGrade: medida.total, imgsVisiveis: visiveis.length, imgsComSrcData: medida.comSrcDataURL, pedidosDePNG: pedidosAbrir.length, idsUnicos: unicos.size, pedidosDaGradeVisivel: visiveisPedidos, pedidosDaMargem: margemPedidos };
      resultado.push(linha);
      log(JSON.stringify(linha));
      await shot(page, PR, `05-editor-biblioteca-${theme}-${lado}-${width}`);

      if (lado === "depois") {
        // Rolar até o fim: o que sai da margem passa a ser pedido.
        await page.evaluate(() => {
          const img = document.querySelector("section[aria-label='Ícones do time'] img");
          for (let el = img?.parentElement; el && el !== document.body; el = el.parentElement) {
            const o = getComputedStyle(el).overflowY;
            if ((o === "auto" || o === "scroll") && el.scrollHeight > el.clientHeight) el.scrollTop = el.scrollHeight;
          }
        });
        await page.waitForTimeout(2000);
        log(`  ${theme} ${width}: depois de rolar até o fim, ${new Set(pedidos.slice(antesDeAbrir)).size} ids pedidos no total`);
      }
      await ctx.request.delete(`${url}/api/scenes/${id}`).catch(() => undefined);
      await ctx.close();
    }
  }
}
log("\ncomparação antes x depois, pixel a pixel (capturas do viewport):");
for (const theme of themes) {
  for (const width of widths) {
    const f = (lado) => join(shots, `pr-${PR}`, `05-editor-biblioteca-${theme}-${lado}-${width}.png`);
    log(`  ${theme} ${width}px:`, JSON.stringify(await diffPNG(b, f("antes"), f("depois"))));
  }
}
await b.close();
log("\nresumo:");
console.table(resultado);
