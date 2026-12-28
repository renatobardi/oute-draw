// #385: o custo do fluxo animado no navegador, com 300 nós e 600 conexões (ou NOS e SETAS; ESTRELA=1: todas saem de um nó só, e correm juntas). Mede quadros por segundo, o maior vão
// entre dois quadros e o tempo gasto pintando, com a animação desligada e ligada, parado e arrastando o papel, e o `<img>` do SVG
// animado. BROWSER escolhe o navegador. A aba "responde" se um clique é atendido com a animação correndo.
import { api, base, engine, launch, log, open } from "./lib.mjs";

const NOS = Number(process.env.NOS ?? 300);
const SETAS = Number(process.env.SETAS ?? 600);
const elements = Array.from({ length: NOS }, (_, i) => ({ id: `n${i}`, type: "rectangle", x: (i % 20) * 180, y: Math.floor(i / 20) * 110, width: 100, height: 50, strokeColor: "#1f6cb0", backgroundColor: "#ddedff", strokeWidth: 1, roughness: 0, opacity: 100, version: 1, versionNonce: i + 1, seed: 1, isDeleted: false }));
for (let i = 0; i < SETAS; i++) {
  // Metade para o vizinho, metade para um nó mais longe; uma em dez volta e fecha um ciclo.
  const a = process.env.ESTRELA ? 0 : i % NOS;
  const b = process.env.ESTRELA ? 1 + (i % (NOS - 1)) : i < NOS ? (a + 1) % NOS : i % 10 === 0 ? (a + NOS - 21) % NOS : (a + 21) % NOS;
  const [p, q] = [elements[a], elements[b]];
  const [x, y] = [p.x + 50, p.y + 25];
  const [dx, dy] = [q.x + 50 - x, q.y + 25 - y];
  // PONTOS: quantos pontos tem o traço de cada seta (padrão 3).
  const meio = Array.from({ length: Number(process.env.PONTOS ?? 3) - 2 }, (_, k, l = Number(process.env.PONTOS ?? 3) - 1) => [(dx * (k + 1)) / l, (dy * (k + 1)) / l + (k % 2 ? -12 : 12)]);
  elements.push({ id: `s${i}`, type: "arrow", x, y, width: Math.abs(dx), height: Math.abs(dy), points: [[0, 0], ...meio, [dx, dy]], roundness: { type: 2 }, startBinding: { elementId: p.id, focus: 0, gap: 1 }, endBinding: { elementId: q.id, focus: 0, gap: 1 }, startArrowhead: null, endArrowhead: "triangle", strokeColor: "#1c1917", strokeWidth: 1, roughness: 0, opacity: 100, version: 1, versionNonce: i + 9, seed: 1, isDeleted: false });
}
const browser = await launch();
const { ctx, page } = await open(browser, { width: 1280, theme: "claro" });
await ctx.addInitScript(() => {
  // Quanto cada quadro da camada leva no JavaScript: do primeiro uso ao último do canvas dela, no mesmo quadro.
  const raf = window.requestAnimationFrame.bind(window);
  window.__gasto = [];
  window.requestAnimationFrame = (f) => raf((t) => { window.__camada = false; const a = performance.now(); f(t); if (window.__camada) window.__gasto.push(performance.now() - a); });
  for (const nome of ["clearRect", "arc"]) {
    const real = CanvasRenderingContext2D.prototype[nome];
    CanvasRenderingContext2D.prototype[nome] = function (...a) { if (this.canvas.dataset?.motion !== undefined) window.__camada = true; return real.apply(this, a); };
  }
});
const criado = await api(page, "POST", "/api/scenes", { title: "Custo do fluxo (teste)", elements });
const id = criado.body.id;
await page.goto(`${base}/scene/${id}`);
await page.waitForSelector(".engine-canvas canvas", { timeout: 60000 });
await page.waitForTimeout(4000);
await page.getByRole("button", { name: "Caber na tela" }).click();
await page.waitForTimeout(1500);

const medir = (ms, p = page) => p.evaluate((dura) => new Promise((ok) => {
  const vaos = [];
  window.__gasto = [];
  let antes = performance.now();
  const inicio = antes;
  const passo = () => {
    const agora = performance.now();
    vaos.push(agora - antes);
    antes = agora;
    if (agora - inicio < dura) return requestAnimationFrame(passo);
    vaos.sort((a, b) => a - b);
    const g = window.__gasto.sort((a, b) => a - b);
    const de = (l, p) => (l.length ? Math.round(l[Math.min(l.length - 1, Math.floor(l.length * p))] * 100) / 100 : 0);
    ok({ quadrosPorSegundo: Math.round((vaos.length / (agora - inicio)) * 10000) / 10, vaoP95: de(vaos, 0.95), maiorVao: de(vaos, 1), camadaMediana: de(g, 0.5), camadaP95: de(g, 0.95), camadaMaior: de(g, 1) });
  };
  requestAnimationFrame(passo);
}), ms);
const arrastando = async (ms) => {
  const medida = medir(ms);
  await page.mouse.move(700, 700);
  await page.keyboard.down("Space");
  await page.mouse.down();
  const fim = Date.now() + ms;
  for (let i = 0; Date.now() < fim; i++) await page.mouse.move(700 + Math.sin(i / 9) * 150, 700 + Math.cos(i / 9) * 80 - 80);
  await page.mouse.up();
  await page.keyboard.up("Space");
  return medida;
};
const menu = async (item) => {
  await page.getByRole("button", { name: "Menu", exact: true }).click();
  await page.getByRole("menuitem", { name: item, exact: true }).click();
};
const relato = {};
relato["parado, desligado"] = await medir(6000);
relato["arrastando, desligado"] = await arrastando(6000);
const ligar = Date.now();
await menu("Ligar o fluxo animado");
relato["parado, ligado"] = await medir(12000);
relato["arrastando, ligado"] = await arrastando(6000);
const t = Date.now();
await menu("Desligar o fluxo animado");
await page.locator("[data-motion]").waitFor({ state: "detached" });
log(`[${engine}] ${NOS} nós, ${SETAS} conexões; o menu abriu e desligou com a animação correndo em ${Date.now() - t} ms (ligado por ${Math.round((t - ligar) / 1000)} s)`);

const token = (await api(page, "POST", `/api/scenes/${id}/embeds`)).body.token;
for (const [nome, busca] of [["<img> parado", ""], ["<img> animado", "?animated=1"]]) {
  const inicio = Date.now();
  const svg = await (await page.context().request.fetch(`${base}/api/public/s/${token}/embed.svg${busca}`)).body();
  const servidor = Date.now() - inicio;
  // Uma página nova, sem navegar: depois de um `goto("about:blank")` o Chromium recusa o pedido à máquina local.
  const outro = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const vista = await outro.newPage();
  await vista.setContent(`<body style="margin:0"><img src="${base}/api/public/s/${token}/embed.svg${busca}" style="max-width:100%">`);
  await vista.locator("img").evaluate((i) => i.decode());
  await vista.waitForTimeout(500);
  relato[nome] = { bytes: svg.length, servidorMs: servidor, pontos: (svg.toString().match(/<animateMotion /g) ?? []).length, ...(await medir(6000, vista)) };
  await outro.close();
}
for (const [nome, v] of Object.entries(relato)) log(`[${engine}] ${nome}: ${JSON.stringify(v)}`);
await browser.close();
