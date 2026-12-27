// #417 (achado do #403): o custo do observador de painéis da camada do fluxo (`web/src/engine/Flow.tsx`): o `MutationObserver` em
// `document.body` e o `getBoundingClientRect` de todo `aside` a cada conta, e o que ele deixa de ver (painel que muda só por classe
// ou estilo). Mede, com um nó selecionado: (A) 150 passos de um arrasto, quantas contas de painel e quanto tempo; (B) o intervalo
// entre quadros no mesmo arrasto; (C) um `aside` que só muda de estilo para cima do `+` da direita: o `+` tem de se esconder.
// Uso: PLAYWRIGHT_CORE=… DRAW_URL=… [BROWSER=firefox|chromium|webkit] node custo-observador.mjs
//  - DRAW_URL: app local em DRAW_AUTH_MODE=dev. Dados de teste só: o repositório é público.
//  - Rode contra um app da `main` (antes) e contra o do PR (depois); o (C) falha no antes, e é o esperado.
import { createRequire } from "node:module";

const pw = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE ?? "playwright-core");
const eng = process.env.BROWSER ?? "firefox";
const base = process.env.DRAW_URL ?? "http://127.0.0.1:8099"; // só a máquina local
let falhas = 0;
const confere = (ok, t, extra = "") => { if (!ok) falhas++; console.log(`${ok ? "ok" : "FALHA"}: ${t}${extra ? ` (${extra})` : ""}`); };

const rect = { id: "p1", type: "rectangle", x: 560, y: 340, width: 140, height: 70, angle: 0, strokeColor: "#1d1b1a", backgroundColor: "transparent", fillStyle: "solid", strokeWidth: 2, strokeStyle: "solid", roughness: 0, opacity: 100, groupIds: [], frameId: null, roundness: { type: 3 }, boundElements: null, updated: 1, link: null, locked: false, seed: 7, version: 1, versionNonce: 7, isDeleted: false, index: null };

// Conta, na página, as contas de painel da camada (uma por desenho dela), as chamadas de `getBoundingClientRect` em painel (`aside` e
// `[data-fit-cover]`) e quanto tempo elas levam, e as chamadas do observador do corpo do documento.
const instrumento = () => {
  const m = { contas: 0, painel: 0, painelMs: 0, observador: 0, registros: 0 };
  window.__custo = m;
  const rectOf = Element.prototype.getBoundingClientRect;
  Element.prototype.getBoundingClientRect = function () {
    if (!this.matches?.("aside, [data-fit-cover]")) return rectOf.call(this);
    const t = performance.now();
    const r = rectOf.call(this);
    m.painel++;
    m.painelMs += performance.now() - t;
    return r;
  };
  const all = Document.prototype.querySelectorAll;
  Document.prototype.querySelectorAll = function (q) {
    if (q === "aside, [data-fit-cover]") m.contas++;
    return all.call(this, q);
  };
  const Native = window.MutationObserver;
  window.MutationObserver = class extends Native {
    constructor(cb) {
      super((records, o) => {
        if (o.__body) { m.observador++; m.registros += records.length; }
        return cb(records, o);
      });
    }
    observe(target, opts) {
      if (target === document.body && opts?.subtree) this.__body = true;
      return super.observe(target, opts);
    }
  };
};

const b = await pw[eng].launch();
console.log(`== ${eng} ${b.version()}`);
const ctx = await b.newContext({ viewport: { width: 1280, height: 800 } });
await ctx.addInitScript(instrumento);
const page = await ctx.newPage();
page.on("pageerror", (e) => console.log("    erro na página:", e.message.slice(0, 160)));
const id = (await (await ctx.request.post(`${base}/api/scenes`, { data: { title: "Custo do observador", elements: [rect] } })).json()).id;
await page.goto(`${base}/scene/${id}`);
await page.locator("canvas").first().waitFor();
await page.waitForTimeout(1500);
const fechar = page.getByRole("button", { name: /^Fechar/ }).first();
if (await fechar.isVisible().catch(() => false)) await fechar.click();
// Um painel do app aberto (Histórico): é o caso em que a conta mede um `aside` de verdade.
await page.getByRole("button", { name: "Histórico" }).first().click();
await page.waitForTimeout(700);
await page.evaluate(() => document.querySelector(".engine-canvas .excalidraw")?.focus());
await page.keyboard.press("Control+KeyA");
await page.locator('[data-flow-next]').first().waitFor();
await page.waitForTimeout(500);

// (A) e (B): um arrasto de 150 passos com a forma selecionada.
await page.evaluate(() => { window.__custo.contas = window.__custo.painel = window.__custo.painelMs = window.__custo.observador = window.__custo.registros = 0; window.__quadros = []; let t = performance.now(); const f = (n) => { window.__quadros.push(n - t); t = n; window.__tick = requestAnimationFrame(f); }; window.__tick = requestAnimationFrame(f); });
const alvo = { x: 630, y: 375 };
const sessao = async () => {
  // O arrasto, a rolagem do canvas, a troca de ferramenta e o painel que abre e fecha: o que se faz com um nó selecionado.
  await page.mouse.move(alvo.x, alvo.y);
  await page.mouse.down();
  for (let i = 1; i <= 150; i++) await page.mouse.move(alvo.x + (i % 30), alvo.y + i, {});
  await page.mouse.up();
  for (let i = 0; i < 40; i++) await page.mouse.wheel(0, i % 2 ? 30 : -30);
  for (const k of ["r", "v", "o", "v", "a", "v", "r", "v"]) await page.keyboard.press(k);
  for (let i = 0; i < 2; i++) {
    await page.getByRole("button", { name: "Histórico" }).first().click();
    await page.waitForTimeout(300);
    await page.getByRole("button", { name: "Histórico" }).first().click();
    await page.waitForTimeout(300);
  }
  await page.waitForTimeout(500);
};
await sessao();
const a = await page.evaluate(() => { cancelAnimationFrame(window.__tick); const q = [...window.__quadros].sort((x, y) => x - y); return { ...window.__custo, quadros: q.length, p50: q[Math.floor(q.length * 0.5)], p95: q[Math.floor(q.length * 0.95)], max: q.at(-1) }; });
console.log(`sessão (arrasto de 150 passos, 40 rolagens, 8 teclas, painel aberto e fechado 2 vezes): ${a.observador} chamadas do observador (${a.registros} registros), ${a.contas} contas de painel (${a.painel} medidas de aside, ${a.painelMs.toFixed(2)} ms); ${a.quadros} quadros, p50 ${a.p50?.toFixed(1)} ms, p95 ${a.p95?.toFixed(1)} ms, maior ${a.max?.toFixed(1)} ms`);
confere(a.painelMs < 50, "as medidas de painel da sessão inteira somam menos de 50 ms", `${a.painelMs.toFixed(2)} ms`);
// Uma conta de painel sozinha, no desenho de verdade: o que cada desenho da camada paga.
const um = await page.evaluate(() => { const t = performance.now(); for (let i = 0; i < 500; i++) [...document.querySelectorAll("aside, [data-fit-cover]")].map((el) => { const r = el.getBoundingClientRect(); return [r.x, r.y, r.width, r.height].map(Math.round).join(","); }).join(";"); return { ms: (performance.now() - t) / 500, n: document.querySelectorAll("aside, [data-fit-cover]").length }; });
console.log(`uma conta de painel: ${um.ms.toFixed(3)} ms com ${um.n} painel(is) no documento (média de 500)`);

// (C) Um painel que só muda de estilo, depois de já estar no documento.
await page.keyboard.press("Escape");
await page.keyboard.press("Control+KeyA");
await page.locator('[data-flow-next]').first().waitFor();
const antes = await page.evaluate(() => {
  const mais = document.querySelector('[data-flow-next="right"]').getBoundingClientRect();
  const p = document.createElement("aside");
  p.id = "painel-de-teste";
  p.setAttribute("aria-label", "Painel de teste");
  p.style.cssText = "position:fixed;top:0;bottom:0;right:0;width:0;background:#fff;z-index:5";
  document.body.append(p);
  window.__alvo = { x: mais.x, w: mais.width };
  return { x: mais.x, w: mais.width };
});
await page.waitForTimeout(400);
const visivel = () => page.evaluate(() => getComputedStyle(document.querySelector('[data-flow-next="right"]')).visibility !== "hidden");
confere(await visivel(), "painel de largura 0 (entrou no documento): o `+` da direita segue à vista");
await page.evaluate((x) => { document.getElementById("painel-de-teste").style.width = `${innerWidth - x + 20}px`; }, antes.x);
await page.waitForTimeout(400);
confere(!(await visivel()), "o mesmo painel só muda de estilo e passa a cobrir o `+` da direita: ele se esconde (sem a conta refeita, ficava à vista, coberto)");
await page.evaluate(() => { document.getElementById("painel-de-teste").className = "x"; document.getElementById("painel-de-teste").style.width = "0"; });
await page.waitForTimeout(400);
confere(await visivel(), "o painel volta a largura 0: o `+` volta");
await b.close();
console.log(falhas ? `${falhas} falha(s)` : "tudo ok");
process.exit(falhas ? 1 : 0);
