// #488: o aceite dos termos por cima do editor aberto (o `Dialog` com `summary`), no Chromium ou no WebKit. Aceita a versão atual,
// seleciona tudo no desenho, reinicia o app com a versão seguinte dos documentos (`DRAW_REINICIAR`: comando que faz isso) e, com a
// janela aberta, tecla Tab, Shift+Tab, Esc, Delete, Backspace, setas e Ctrl+X: o foco fica dentro da janela, ela continua aberta e a
// faixa do editor à esquerda dela (formas selecionadas, painel Propriedades) não muda um pixel (hash da captura).
// Uso: PLAYWRIGHT_CORE=… DRAW_URL=… DRAW_REINICIAR='…' [BROWSER=chromium|webkit] [PLAYWRIGHT_EXECUTABLE=…] [DRAW_PR=n] node aceite-teclado.mjs
// App em DRAW_AUTH_MODE=dev com DRAW_LEGAL_* de teste (docs/privacidade-e-termos.md). Dados de teste só: o repositório é público.
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";
const pw = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE);
const eng = process.env.BROWSER, base = process.env.DRAW_URL;
const dir = join(process.env.DRAW_SHOTS ?? "docs/design/capturas", `pr-${process.env.DRAW_PR ?? "0"}`);
mkdirSync(dir, { recursive: true });
const b = await pw[eng].launch({ executablePath: process.env.PLAYWRIGHT_EXECUTABLE });
const rect = (id, x, y) => ({ id, type: "rectangle", x, y, width: 140, height: 70, angle: 0, strokeColor: "#1d1b1a", backgroundColor: "#a5d8ff", fillStyle: "solid", strokeWidth: 2, strokeStyle: "solid", roughness: 0, opacity: 100, groupIds: [], frameId: null, roundness: null, seed: 1, version: 1, versionNonce: 1, isDeleted: false, boundElements: [], updated: 1, link: null, locked: false });
const ctx = await b.newContext({ viewport: { width: 1280, height: 800 } });
const page = await ctx.newPage();
page.on("pageerror", (e) => console.log("erro na página:", e.message.slice(0, 120)));
await page.goto(base + "/");
await page.getByRole("button", { name: "Li e aceito" }).click({ timeout: 4000 }).catch(() => console.log("já aceito"));
await page.waitForTimeout(1500);
const r = await ctx.request.post(`${base}/api/scenes`, { data: { title: "gate", elements: [rect("a", 0, 300), rect("b", 300, 100), rect("c", 1100, 300)] } });
console.log("cena", r.status());
const id = (await r.json()).id;
await page.goto(`${base}/scene/${id}`);
await page.locator("canvas").first().waitFor(); await page.waitForTimeout(2000);
const fechar = page.getByRole("button", { name: /^Fechar/ }).first(); if (await fechar.isVisible().catch(() => false)) await fechar.click();
await page.mouse.click(640, 400); // foco no canvas
await page.keyboard.press("Control+KeyA"); await page.waitForTimeout(500);
// o aceite some do banco e uma mudança força o pedido por cima do editor aberto
// o aplicativo reinicia com a versão dos documentos seguinte: o editor aberto passa a dever o aceite
execFileSync("bash", ["-c", process.env.DRAW_REINICIAR], { stdio: "inherit" });
await page.keyboard.press("ArrowRight"); await page.waitForTimeout(500);
for (let i = 0; i < 12 && !(await page.locator("dialog[open]").count()); i++) { await page.keyboard.press(i % 2 ? "ArrowLeft" : "ArrowRight"); await page.waitForTimeout(5000); console.log("tentativa", i, "painel:", await page.getByText(/elementos|elemento/).first().textContent().catch(() => "?"), "| aviso:", await page.getByText(/Falha ao salvar/).count()); }
console.log("janela aberta:", await page.locator("dialog[open]").count());
const left = await page.evaluate(() => Math.floor(document.querySelector("dialog[open]").getBoundingClientRect().left) - 8);
console.log("faixa conferida: x 0 a", left, "(à esquerda da janela, o editor com as duas formas selecionadas)");
await page.screenshot({ path: join(dir, `aceite-janela-${eng}-fundo-1280.png`), clip: { x: 0, y: 0, width: left, height: 800 } });
const shot = async () => createHash("sha1").update(await page.screenshot({ clip: { x: 0, y: 0, width: left, height: 800 } })).digest("hex").slice(0, 12);
const where = () => page.evaluate(() => { const a = document.activeElement; const d = document.querySelector("dialog[open]"); return `${a?.tagName}${a?.tagName === "SUMMARY" ? "(summary)" : ""}${a === d ? "(janela)" : d?.contains(a) ? "(dentro)" : "(FORA)"}`; });
await page.waitForTimeout(800);
const base0 = await shot();
console.log("captura inicial", base0, "foco", await where());
const seq = [];
for (const k of ["Tab", "Tab", "Tab", "Tab", "Tab", "Tab", "Shift+Tab", "Shift+Tab", "Escape", "Delete", "Backspace", "ArrowRight", "ArrowLeft", "ArrowUp", "ArrowDown", "Control+KeyX"]) {
  await page.keyboard.press(k); await page.waitForTimeout(250);
  seq.push(`${k}→${await where()}`);
}
console.log(seq.join(" | "));
await page.waitForTimeout(800);
const fim = await shot();
console.log("janela ainda aberta:", await page.locator("dialog[open]").count(), "| captura final", fim, fim === base0 ? "IGUAL" : "DIFERENTE");
await b.close();
process.exit(0);
