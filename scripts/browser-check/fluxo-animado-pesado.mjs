// #385: o SVG animado de pior caso num `<img>`. Cada desenho cobre a imagem com uma coisa cara de pintar e tem uma seta que corre: mede
// os quadros por segundo e o maior vão da página que o mostra. É de onde saem os pesos de `weight` (`internal/render/motion.go`).
// Usa, por caso, o maior desenho que ainda sai animado (`tooHeavy`), e confere que os da auditoria saem parados. Uso: BROWSER=… node fluxo-animado-pesado.mjs [caso]
import { tooHeavy } from "../../web/src/motion/weight.ts";
import { api, base, engine, launch, log, open } from "./lib.mjs";

const comum = { strokeColor: "#1c1917", roughness: 0, version: 1, versionNonce: 1, seed: 1, isDeleted: false, opacity: 100, strokeWidth: 2, strokeStyle: "solid", backgroundColor: "transparent", fillStyle: "solid" };
const caixa = { ...comum, type: "rectangle", width: 900, height: 500 };
const cheia = { ...caixa, backgroundColor: "#ddedff" };
const letra = (text, fontSize, mais) => ({ ...comum, type: "text", width: 900, height: 500, fontSize, fontFamily: 6, text, ...mais });
const zigue = (n, w, h) => Array.from({ length: n }, (_, k) => [(k * 137) % w, (k * 211) % h]);
const seta = { ...comum, id: "s", type: "arrow", x: 0, y: 0, width: 900, height: 500, points: [[0, 0], [900, 500]], endArrowhead: "triangle" };
const longe = (x, y) => ({ ...caixa, id: "longe", x, y, width: 10, height: 10 });
/** O elemento que se repete e o que acompanha; `i` espalha e dá o id. */
const CASOS = {
  opaco: [() => ({ ...cheia, opacity: 50 })],
  cheio: [() => cheia],
  recorte: [() => ({ ...cheia, frameId: "f" }), [{ ...caixa, id: "f", type: "frame", x: 5, y: 5, width: 890, height: 480 }]],
  pontilhado: [() => ({ ...caixa, type: "ellipse", strokeStyle: "dotted" })],
  tracejado: [() => ({ ...caixa, strokeStyle: "dashed" })],
  hachura: [() => ({ ...cheia, fillStyle: "cross-hatch" })],
  setas: [() => ({ ...seta, roundness: { type: 2 }, points: zigue(20, 900, 500) })],
  livre: [() => ({ ...comum, type: "freedraw", width: 30, height: 30, points: zigue(500, 30, 30) })],
  texto: [() => letra("palavras para medir o texto ".repeat(3), 16, { width: 400, height: 20 })],
  letraEnorme: [() => letra("W", 900, { opacity: 50 })],
  emojiEnorme: [() => letra("😀", 400)],
  letrasDiferentes: [(i) => letra(Array.from({ length: 80 }, (_, k) => String.fromCharCode(0x4e00 + i * 80 + k)).join(""), 16, { height: 20 })],
  girado: [(i) => letra("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz", 60, { height: 75, angle: 0.02 * (i + 1) })],
  alto: [() => ({ ...cheia, opacity: 50 }), [longe(0, 1e6)]],
  largo: [() => ({ ...cheia, opacity: 50 }), [longe(1e6, 0)]],
};
/** Os desenhos que a auditoria do #570 achou, e que têm de sair parados. */
const PARADOS = { letraEnorme: 150, alto: 300, livre: 200, opaco: 300, girado: 57 };
const desenho = (nome, n) => {
  const [um, mais = []] = CASOS[nome];
  return [...mais, ...Array.from({ length: n }, (_, i) => ({ x: i % 30, y: i % 20, ...um(i), id: `e${i}` })), seta];
};
const maior = (nome) => {
  let [cabe, passa] = [0, 4000];
  while (passa - cabe > 1) {
    const meio = (cabe + passa) >> 1;
    if (tooHeavy(desenho(nome, meio))) passa = meio;
    else cabe = meio;
  }
  return cabe;
};
const so = process.argv[2];
let falhas = 0;
const browser = await launch();
const { page } = await open(browser, { width: 1280, theme: "claro" });
const rota = async (elements) => {
  const id = (await api(page, "POST", "/api/scenes", { title: "Pesado (teste)", elements })).body.id;
  const token = (await api(page, "POST", `/api/scenes/${id}/embeds`)).body.token;
  const url = `${base}/api/public/s/${token}/embed.svg?animated=1`;
  const svg = await (await page.context().request.fetch(url)).text();
  return { url, svg, pontos: (svg.match(/<animateMotion /g) ?? []).length };
};
for (const nome of Object.keys(CASOS)) {
  if (so && so !== nome) continue;
  const N = maior(nome);
  const { url, svg, pontos } = await rota(desenho(nome, N));
  if (!pontos) falhas++;
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const p = await ctx.newPage();
  await p.setContent(`<body style="margin:0"><img src="${url}" style="max-width:100%">`);
  await p.locator("img").evaluate((i) => i.decode());
  await p.waitForTimeout(500);
  const [fps, vao] = await p.evaluate(() => new Promise((ok) => {
    const vaos = [];
    let antes = performance.now();
    const inicio = antes;
    const passo = () => {
      const agora = performance.now();
      vaos.push(agora - antes);
      antes = agora;
      if (agora - inicio < 3000) requestAnimationFrame(passo);
      else ok([Math.round((vaos.length / (agora - inicio)) * 10000) / 10, Math.round(Math.max(...vaos))]);
    };
    requestAnimationFrame(passo);
  }));
  log(`[${engine}] ${nome} × ${N}: ${svg.length} bytes, ${pontos} pontos, ${fps} quadros por segundo, maior vão ${vao} ms`);
  await ctx.close();
}
for (const [nome, n] of Object.entries(PARADOS)) {
  if (so && so !== nome) continue;
  const { pontos } = await rota(desenho(nome, n));
  if (pontos) falhas++;
  log(`${pontos ? "FALHA" : "ok"}: ${nome} × ${n} sai parado`);
}
await browser.close();
process.exit(falhas ? 1 : 0);
