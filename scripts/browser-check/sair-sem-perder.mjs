// Sair da página logo depois de uma mudança grande (#289): o envio que sobrevive ao fechamento tem teto de 64 KiB no
// navegador. Com mais do que isso por salvar, o navegador pergunta antes de sair, e o app salva enquanto isso.
// Uso: PLAYWRIGHT=… DRAW_URL=… [BROWSER=webkit] node sair-sem-perder.mjs   (app local em DRAW_AUTH_MODE=proxy, DRAW_SIGNUP=open)
import { createRequire } from "node:module";
const pw = createRequire(import.meta.url)(process.env.PLAYWRIGHT ?? "playwright");
let falhas = 0;
const base = process.env.DRAW_URL ?? "http://127.0.0.1:8099", eng = process.env.BROWSER ?? "chromium"; const b = await pw[eng].launch();
const h = { "X-Forwarded-Email": "ana@exemplo.test" };
const el = (i) => ({ id: `e${i}`, type: "rectangle", x: 300 + (i % 40) * 9, y: 200 + Math.floor(i / 40) * 9, width: 7, height: 7, version: 1, versionNonce: i + 1, isDeleted: false, strokeColor: "#1e1e1e", backgroundColor: "#a5d8ff", fillStyle: "solid", strokeWidth: 2, strokeStyle: "solid", roughness: 0, opacity: 100, angle: 0, seed: i + 1, groupIds: [], boundElements: [], roundness: null, frameId: null, link: null, locked: false, updated: 1, index: null });
for (const como of ["recarregar", "sair", "fechar"]) {
  const ctx = await b.newContext({ baseURL: base, extraHTTPHeaders: h, viewport: { width: 1280, height: 800 } });
  let me = await (await ctx.request.get("/api/me")).json();
  if (!me.workspaces.length) { await ctx.request.post("/api/workspaces", { data: { name: "Ana", slug: "ana-sair" } }); me = await (await ctx.request.get("/api/me")).json(); }
  const W = `/api/w/${me.workspaces[0].slug}`, sc = await (await ctx.request.post(`${W}/scenes`, { data: { title: "x" } })).json();
  await ctx.request.put(`${W}/scenes/${sc.id}/content`, { data: { elements: Array.from({ length: 400 }, (_, i) => el(i)) } });
  const page = await ctx.newPage(); let perguntou = 0; page.on('dialog', async (d) => { perguntou++; await new Promise((r) => setTimeout(r, 1200)); await d.accept().catch(() => {}); }); await page.goto(`/w/${me.workspaces[0].slug}/scene/${sc.id}`);
  await page.getByRole("button", { name: "Compartilhar", exact: true }).waitFor(); await page.waitForTimeout(2000);
  await page.locator(".excalidraw canvas.interactive").click({ position: { x: 900, y: 650 } });
  await page.keyboard.press("Control+a"); await page.keyboard.press("ArrowRight"); await page.waitForTimeout(150);
  if (como === "recarregar") await page.reload(); else if (como === "sair") await page.goto("about:blank"); else await page.close({ runBeforeUnload: true });
  await new Promise((r) => setTimeout(r, 2500));
  const got = await (await ctx.request.get(`${W}/scenes/${sc.id}`)).json();
  const els = got.scene?.elements ?? got.elements;
  const mudou = els.filter((e) => e.x !== 300 + (Number(e.id.slice(1)) % 40) * 9).length, ok = mudou === 400 && perguntou === 1;
  if (!ok) falhas++;
  console.log(`${ok ? "ok" : "FALHA"}: ${eng}, ${como}: ${mudou} de 400 elementos salvos com a mudança; o navegador perguntou ${perguntou} vez`); await ctx.close();
}
await b.close();
process.exit(falhas ? 1 : 0);
