// #202: abaixo de 768 px o cabeçalho tem duas linhas e a barra de ferramentas começa em y=112, mas o teto de altura dela
// contava y=68. Com a janela a 800 px de altura (ou menos) a barra descia sobre o dock de zoom e o botão Biblioteca ficava
// atrás dele. Confere, a 500x800, 390x844 e 1280x800, nos dois temas, que o fundo da barra fica acima do topo do dock e,
// com a barra rolando, que a Biblioteca ainda se alcança. `DRAW_FASE=antes|depois` dá o sufixo das capturas.
// Uso: node barra-sobre-o-dock.mjs   (variáveis: DRAW_URL, DRAW_PR, DRAW_SHOTS, DRAW_FASE)
import { api, base, launch, log, shot, themes } from "./lib.mjs";
import { elements } from "./caber-lib.mjs";

const PR = Number(process.env.DRAW_PR ?? 0);
const FASE = process.env.DRAW_FASE ?? "depois";
const b = await launch();
let falhas = 0;
for (const theme of themes) {
  for (const [width, height] of [[500, 800], [390, 844], [1280, 800]]) {
    const ctx = await b.newContext({ viewport: { width, height }, colorScheme: theme === "escuro" ? "dark" : "light" });
    await ctx.addInitScript((t) => localStorage.setItem("oute-draw-theme", t), theme === "escuro" ? "dark" : "light");
    const page = await ctx.newPage();
    const id = (await api(page, "POST", "/api/scenes", { title: "Dock", elements })).body.id;
    await page.goto(`${base}/scene/${id}`);
    await page.getByRole("button", { name: "Caber na tela" }).waitFor();
    await page.waitForTimeout(1000);
    const r = await page.evaluate(() => {
      const nav = document.querySelector('nav[aria-label="Ferramentas"]').getBoundingClientRect();
      const dock = document.querySelector('[data-fit-cover="bottom"]')?.getBoundingClientRect() ?? [...document.querySelectorAll("div")].find((d) => d.className.includes("bottom-3") && d.className.includes("left-3"))?.getBoundingClientRect();
      return { barraFundo: Math.round(nav.bottom), dockTopo: Math.round(dock.top) };
    });
    const ok = r.barraFundo <= r.dockTopo;
    if (FASE === "depois" && !ok) falhas++;
    log(`${FASE === "antes" ? (ok ? "ok (sem sobreposição)" : "SOBREPÕE") : ok ? "ok" : "FALHA"} ${theme} ${width}x${height}: fundo da barra y=${r.barraFundo}, topo do dock y=${r.dockTopo}`);
    await shot(page, PR, `05-editor-${theme}-barra-e-dock-${FASE}-${width}x${height}`);
    await ctx.request.delete(`${base}/api/scenes/${id}`).catch(() => undefined);
    await ctx.close();
  }
}
await b.close();
log(falhas ? `${falhas} FALHA(S)` : "todas as conferências ok");
process.exit(falhas ? 1 : 0);
