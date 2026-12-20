// #194: "Caber na tela" a 390 e a 1280 px, nos dois temas. Três nós de cor viva (a mesma do exemplo do #168: espaçados
// de 120 px) e a conferência, por pixel, de que cada um aparece inteiro, fora da barra de ferramentas, do dock de zoom
// e da folha do painel aberto. Sai com código 1 se algum nó ficar cortado ou coberto.
// Uso: node caber-na-tela.mjs   (variáveis: DRAW_URL, DRAW_PR, DRAW_SHOTS, DRAW_FASE = antes|depois)
import { api, base, launch, log, open, shot, themes, widths } from "./lib.mjs";

const PR = Number(process.env.DRAW_PR ?? 0);
const FASE = process.env.DRAW_FASE ?? "depois";
const W = 100;
const H = 64;
const rect = (i) => ({
  id: `no${i}`, type: "rectangle", x: 120 * i, y: 0, width: W, height: H, angle: 0, strokeColor: "#e0007a", backgroundColor: "#e0007a",
  fillStyle: "solid", strokeWidth: 1, strokeStyle: "solid", roughness: 0, opacity: 100, groupIds: [], frameId: null, roundness: null,
  seed: 1 + i, version: 1, versionNonce: 1 + i, isDeleted: false, boundElements: null, updated: 1, link: null, locked: false,
});
const text = (i, t) => ({
  id: `rot${i}`, type: "text", x: 120 * i, y: H + 8, width: W, height: 20, angle: 0, strokeColor: "#1e1e1e", backgroundColor: "transparent",
  fillStyle: "solid", strokeWidth: 1, strokeStyle: "solid", roughness: 0, opacity: 100, groupIds: [], frameId: null, roundness: null,
  seed: 11 + i, version: 1, versionNonce: 11 + i, isDeleted: false, boundElements: null, updated: 1, link: null, locked: false,
  text: t, fontSize: 16, fontFamily: 2, textAlign: "center", verticalAlign: "top", containerId: null, originalText: t, autoResize: true, lineHeight: 1.25,
});
const elements = [0, 1, 2].flatMap((i) => [rect(i), text(i, ["Lambda", "Functions", "BigQuery"][i])]);

/** Caixas (px da janela) dos elementos que cobrem o canvas: barra, dock e folha do painel, nada mais. */
const covers = (page) =>
  page.evaluate(() => {
    const out = [];
    // Seletores de classe, não os `data-fit-cover` do código novo: servem igual ao app de antes.
    const quem = [
      [".pointer-events-none.absolute.left-3.z-10.flex.items-start", "barra"],
      [".pointer-events-none.absolute.bottom-3.left-3.z-10", "dock"],
      ["aside[data-panel]", "folha"],
    ];
    for (const [sel, nome] of quem) {
      const el = document.querySelector(sel);
      if (!el) continue;
      const r = el.getBoundingClientRect();
      if (r.width && r.height) out.push({ lado: nome, nome, left: r.left, top: r.top, right: r.right, bottom: r.bottom });
    }
    const c = document.querySelector("canvas.interactive")?.getBoundingClientRect();
    return { out, canvas: c ? { left: c.left, top: c.top, right: c.right, bottom: c.bottom } : null };
  });

/** Caixa dos pixels de cor viva (saturação alta) na captura: os nós. Separa os três pelas colunas vazias. */
const nodes = (page, png) =>
  page.evaluate(async (b64) => {
    const img = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = `data:image/png;base64,${b64}`; });
    const c = document.createElement("canvas"); c.width = img.width; c.height = img.height;
    const x = c.getContext("2d"); x.drawImage(img, 0, 0);
    const d = x.getImageData(0, 0, c.width, c.height).data;
    const vivo = (i) => Math.max(d[i], d[i + 1], d[i + 2]) - Math.min(d[i], d[i + 1], d[i + 2]) > 110;
    const cols = new Array(c.width).fill(0);
    const rows = new Array(c.height).fill(0);
    for (let py = 0; py < c.height; py++) for (let px = 0; px < c.width; px++) if (vivo((py * c.width + px) * 4)) { cols[px]++; rows[py]++; }
    const faixas = [];
    let ini = -1;
    for (let px = 0; px <= c.width; px++) {
      if (px < c.width && cols[px] > 2) { if (ini < 0) ini = px; } else if (ini >= 0) { faixas.push([ini, px - 1]); ini = -1; }
    }
    const ys = rows.map((n, i) => (n > 2 ? i : -1)).filter((i) => i >= 0);
    return { faixas: faixas.filter(([a, z]) => z - a >= 3), topo: ys[0] ?? -1, fundo: ys.at(-1) ?? -1 };
  }, png.toString("base64"));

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
