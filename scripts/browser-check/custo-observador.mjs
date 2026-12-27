// #417 (achado do #403): o custo do observador de painéis da camada do fluxo (`web/src/engine/Flow.tsx`): o `MutationObserver` em
// `document.body` e o `getBoundingClientRect` de todo `aside` a cada conta, e o que ele deixa de ver (painel que muda só por classe
// ou estilo). Mede, com um nó selecionado: (A) 150 passos de um arrasto, quantas contas de painel e quanto tempo; (B) o intervalo
// entre quadros no mesmo arrasto; (C) um `aside` que só muda de estilo para cima do `+` da direita: o `+` tem de se esconder.
// Também (D) o que o observador faz com elementos fora do canvas que mudam de estilo sem parar (o ponto do laser, o cursor de quem
// colabora, e um pior caso sintético de 60 mudanças por segundo) e (E) o custo direto: o tempo dentro da função do observador.
// Uso: PLAYWRIGHT_CORE=… DRAW_URL=… [BROWSER=firefox|chromium|webkit] [DRAW_RODADAS=5] [DRAW_OBSERVADOR=childlist] node custo-observador.mjs
//  - PLAYWRIGHT_EXECUTABLE: o executável do navegador, quando o do Playwright não abre (o WebKit sem as bibliotecas do sistema).
//  - DRAW_RODADAS: quantas vezes a sessão (A, B, E) se repete; o resumo traz a mediana e o pior (padrão 5).
//  - DRAW_OBSERVADOR=childlist: o observador de antes do #482 (só `childList`), no mesmo app: o script tira `attributes` e
//    `attributeFilter` da chamada de `observe` no corpo do documento. Para comparar o custo com o do head.
//  - DRAW_URL: app local em DRAW_AUTH_MODE=dev. Dados de teste só: o repositório é público.
//  - Rode contra um app da `main` (antes) e contra o do PR (depois); o (C) falha no antes, e é o esperado.
import { createRequire } from "node:module";

const pw = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE ?? "playwright-core");
const eng = process.env.BROWSER ?? "firefox";
const base = process.env.DRAW_URL ?? "http://127.0.0.1:8099"; // só a máquina local
const rodadas = Number(process.env.DRAW_RODADAS ?? 5);
const antigo = process.env.DRAW_OBSERVADOR === "childlist";
const mediana = (v) => [...v].sort((x, y) => x - y)[Math.floor(v.length / 2)];
let falhas = 0;
const confere = (ok, t, extra = "") => { if (!ok) falhas++; console.log(`${ok ? "ok" : "FALHA"}: ${t}${extra ? ` (${extra})` : ""}`); };

const rect = { id: "p1", type: "rectangle", x: 560, y: 340, width: 140, height: 70, angle: 0, strokeColor: "#1d1b1a", backgroundColor: "transparent", fillStyle: "solid", strokeWidth: 2, strokeStyle: "solid", roughness: 0, opacity: 100, groupIds: [], frameId: null, roundness: { type: 3 }, boundElements: null, updated: 1, link: null, locked: false, seed: 7, version: 1, versionNonce: 7, isDeleted: false, index: null };

// Conta, na página, as contas de painel da camada (uma por desenho dela), as chamadas de `getBoundingClientRect` em painel (`aside` e
// `[data-fit-cover]`) e quanto tempo elas levam, e as chamadas do observador do corpo do documento.
const instrumento = (antigo) => {
  const m = { contas: 0, painel: 0, painelMs: 0, observador: 0, registros: 0, observadorMs: 0, pedidos: 0 };
  let dentro = false;
  const raf = window.requestAnimationFrame.bind(window);
  window.requestAnimationFrame = (cb) => { if (dentro) m.pedidos++; return raf(cb); };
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
        if (!o.__body) return cb(records, o);
        m.observador++;
        m.registros += records.length;
        const t = performance.now();
        dentro = true;
        try { return cb(records, o); } finally { dentro = false; m.observadorMs += performance.now() - t; }
      });
    }
    observe(target, opts) {
      if (target === document.body && opts?.subtree) {
        this.__body = true;
        if (antigo) opts = { childList: true, subtree: true };
      }
      return super.observe(target, opts);
    }
  };
};

const b = await pw[eng].launch(process.env.PLAYWRIGHT_EXECUTABLE ? { executablePath: process.env.PLAYWRIGHT_EXECUTABLE } : {});
console.log(`== ${eng} ${b.version()}`);
const ctx = await b.newContext({ viewport: { width: 1280, height: 800 } });
await ctx.addInitScript(instrumento, antigo);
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

// (A), (B) e (E): a sessão com a forma selecionada, `rodadas` vezes. Cada rodada zera os contadores.
const zera = () => page.evaluate(() => { const m = window.__custo; m.contas = m.painel = m.painelMs = m.observador = m.registros = m.observadorMs = m.pedidos = 0; window.__quadros = []; let t = performance.now(); const f = (n) => { window.__quadros.push(n - t); t = n; window.__tick = requestAnimationFrame(f); }; window.__tick = requestAnimationFrame(f); });
const le = () => page.evaluate(() => { cancelAnimationFrame(window.__tick); const q = [...window.__quadros].sort((x, y) => x - y); return { ...window.__custo, quadros: q.length, p50: q[Math.floor(q.length * 0.5)], p95: q[Math.floor(q.length * 0.95)], max: q.at(-1) }; });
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
const rs = [];
for (let r = 1; r <= rodadas; r++) {
  await page.keyboard.press("Control+KeyA");
  await page.locator('[data-flow-next]').first().waitFor();
  await zera();
  await sessao();
  const a = await le();
  rs.push(a);
  console.log(`rodada ${r} (arrasto de 150 passos, 40 rolagens, 8 teclas, painel aberto e fechado 2 vezes): observador ${a.observador} chamadas, ${a.registros} registros, ${a.observadorMs.toFixed(2)} ms dentro dele, ${a.pedidos} quadros pedidos por ele; ${a.contas} contas de painel (${a.painel} medidas, ${a.painelMs.toFixed(2)} ms); ${a.quadros} quadros, p50 ${a.p50?.toFixed(1)} ms, p95 ${a.p95?.toFixed(1)} ms, maior ${a.max?.toFixed(1)} ms`);
}
const med = (k) => mediana(rs.map((a) => a[k]));
console.log(`resumo de ${rodadas} rodadas (mediana; pior): observador ${med("observador")} chamadas, ${med("observadorMs").toFixed(2)} ms dentro dele (pior ${Math.max(...rs.map((a) => a.observadorMs)).toFixed(2)}), ${med("pedidos")} quadros pedidos; ${med("contas")} contas, ${med("painelMs").toFixed(2)} ms de medida de painel (pior ${Math.max(...rs.map((a) => a.painelMs)).toFixed(2)}); quadros p50 ${med("p50").toFixed(1)} ms, p95 ${med("p95").toFixed(1)} ms (pior ${Math.max(...rs.map((a) => a.p95)).toFixed(1)}), maior ${Math.max(...rs.map((a) => a.max)).toFixed(1)} ms`);
// A mediana, não a pior rodada: uma medida de painel que cai num quadro pesado do navegador sem tela (74 ms no Firefox, uma vez em cinco) é ruído da máquina.
confere(med("painelMs") < 50, "as medidas de painel de uma sessão somam menos de 50 ms (mediana das rodadas)", `mediana ${med("painelMs").toFixed(2)} ms, pior ${Math.max(...rs.map((a) => a.painelMs)).toFixed(2)} ms`);
confere(med("observadorMs") < 50, "o tempo dentro da função do observador, numa sessão, soma menos de 50 ms (mediana das rodadas)", `mediana ${med("observadorMs").toFixed(2)} ms, pior ${Math.max(...rs.map((a) => a.observadorMs)).toFixed(2)} ms`);
// Uma conta de painel sozinha, no desenho de verdade: o que cada desenho da camada paga.
const um = await page.evaluate(() => { const t = performance.now(); for (let i = 0; i < 500; i++) [...document.querySelectorAll("aside, [data-fit-cover]")].map((el) => { const r = el.getBoundingClientRect(); return [r.x, r.y, r.width, r.height].map(Math.round).join(","); }).join(";"); return { ms: (performance.now() - t) / 500, n: document.querySelectorAll("aside, [data-fit-cover]").length }; });
console.log(`uma conta de painel: ${um.ms.toFixed(3)} ms com ${um.n} painel(is) no documento (média de 500)`);

// (D) Elementos que mudam de estilo sem parar. O laser e o cursor de quem colabora ficam dentro do canvas (o filtro os ignora); o
// pior caso é um elemento fora dele (a barra da chamada, um painel animado) com o estilo mudando a cada quadro.
const rajada = async (titulo, faz, limiteMs) => {
  await page.keyboard.press("Control+KeyA");
  await page.locator('[data-flow-next]').first().waitFor();
  await zera();
  await faz();
  const a = await le();
  console.log(`${titulo}: observador ${a.observador} chamadas, ${a.registros} registros, ${a.observadorMs.toFixed(2)} ms dentro dele, ${a.pedidos} quadros pedidos por ele, ${a.contas} contas de painel (${a.painelMs.toFixed(2)} ms); quadros p50 ${a.p50?.toFixed(1)} ms, p95 ${a.p95?.toFixed(1)} ms, maior ${a.max?.toFixed(1)} ms`);
  confere(a.observadorMs < limiteMs, `${titulo}: o tempo dentro do observador fica abaixo de ${limiteMs} ms`, `${a.observadorMs.toFixed(2)} ms`);
  return a;
};
// O laser: a ferramenta "K" e um arrasto sobre o desenho.
await rajada("ponto do laser (ferramenta K, arrasto de 120 passos)", async () => {
  await page.keyboard.press("k");
  await page.mouse.move(300, 200);
  await page.mouse.down();
  for (let i = 0; i < 120; i++) await page.mouse.move(300 + i * 4, 200 + (i % 20) * 6, {});
  await page.mouse.up();
  await page.keyboard.press("Escape");
  await page.waitForTimeout(500);
}, 50);
// Quem colabora: outra aba do mesmo desenho move o mouse; esta recebe o cursor dele.
const outra = await ctx.newPage();
await outra.goto(`${base}/scene/${id}`);
await outra.locator("canvas").first().waitFor();
await outra.waitForTimeout(1500);
await page.bringToFront();
await rajada("cursor de quem colabora (outra aba move o mouse, 150 passos)", async () => {
  for (let i = 0; i < 150; i++) { await outra.mouse.move(200 + i * 5, 150 + (i % 25) * 8, {}); if (i % 10 === 0) await outra.waitForTimeout(16); }
  await page.waitForTimeout(500);
}, 50);
await outra.close();
await page.bringToFront();
// Pior caso: um elemento fora do canvas com o estilo mudando a cada quadro, durante 3 s.
await rajada("elemento fora do canvas com o estilo mudando a cada quadro (3 s)", async () => {
  await page.evaluate(() => {
    const el = document.createElement("div");
    el.id = "animado";
    el.style.cssText = "position:fixed;left:0;top:0;width:4px;height:4px;pointer-events:none";
    document.body.append(el);
    let n = 0;
    const f = () => { el.style.left = `${n++ % 200}px`; window.__anima = requestAnimationFrame(f); };
    window.__anima = requestAnimationFrame(f);
  });
  await page.waitForTimeout(3000);
  await page.evaluate(() => { cancelAnimationFrame(window.__anima); document.getElementById("animado").remove(); });
  await page.waitForTimeout(300);
}, 100);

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
