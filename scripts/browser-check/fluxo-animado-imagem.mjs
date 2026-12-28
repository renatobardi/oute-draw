// #385: o SVG com o fluxo animado dentro de um `<img>`, como um README ou um site o mostra: o da rota sem login (`?animated=1`) e
// o exportado pelo editor (DRAW_SVG=<arquivo>, opcional). Fotografa o `<img>` ao longo de duas voltas e confere que os pontos se
// movem, que o SVG sem a opção fica parado, e que com movimento reduzido nada anda: no `<img>`, com a preferência de verdade do
// navegador (a emulada do Playwright não chega à imagem; o WebKit não tem como ligá-la aqui), e no `<picture>` que o botão "Copiar
// HTML" entrega, com a emulada. Nos três navegadores (BROWSER).
import { readFileSync } from "node:fs";

import { embedHtml } from "../../web/src/editor/embed.ts";
import { CODIGO, doCodigo } from "./fluxo-lib.mjs";
import { api, base, engine, launch, log, open, shot } from "./lib.mjs";

const PR = Number(process.env.DRAW_PR ?? 0);
let falhas = 0;
const confere = (ok, texto, extra = "") => {
  if (!ok) falhas++;
  log(`${ok ? "ok" : "FALHA"}: [${engine}] ${texto}${extra !== "" ? ` (${extra})` : ""}`);
};
const browser = await launch();
const { ctx, page } = await open(browser, { width: 1280, theme: "claro" });
const id = await doCodigo(page, "Imagem animada (teste)", CODIGO.ramo);
const token = (await api(page, "POST", `/api/scenes/${id}/embeds`)).body.token;
const url = `${base}/api/public/s/${token}/embed.svg`;

/** Onde estão os pontos (a cor deles) em cada foto do `<img>`: a coluna média, ou `null` sem ponto. */
const ver = async (p, vezes, cada) => {
  const colunas = [];
  for (let i = 0; i < vezes; i++) {
    const png = (await p.locator("img").screenshot()).toString("base64");
    colunas.push(
      await page.evaluate(async (src) => {
        const img = new Image();
        img.src = `data:image/png;base64,${src}`;
        await img.decode();
        const c = document.createElement("canvas");
        [c.width, c.height] = [img.width, img.height];
        const g = c.getContext("2d");
        g.drawImage(img, 0, 0);
        const d = g.getImageData(0, 0, c.width, c.height).data;
        let [n, soma] = [0, 0];
        for (let k = 0; k < d.length; k += 4) if (Math.abs(d[k] - 183) < 6 && Math.abs(d[k + 1] - 108) < 6 && Math.abs(d[k + 2] - 132) < 6) [n, soma] = [n + 1, soma + ((k / 4) % c.width)];
        return n > 8 ? Math.round(soma / n) : null;
      }, png),
    );
    await p.waitForTimeout(cada);
  }
  return colunas;
};
const pagina = async (src, reduzido = false, html = `<img src="${src}" style="max-width:100%">`) => {
  const c = await browser.newContext({ viewport: { width: 1280, height: 400 }, reducedMotion: reduzido ? "reduce" : "no-preference" });
  const p = await c.newPage();
  // Outra origem, como um site qualquer: `about:blank` com o `<img>`.
  await p.setContent(`<body style="margin:0;background:#fff">${html}`);
  await p.locator("img").evaluate((i) => i.decode());
  return { c, p };
};
const andou = (colunas) => new Set(colunas.filter((c) => c !== null)).size;

const casos = [["rota sem login", `${url}?animated=1`, url]];
if (process.env.DRAW_SVG) casos.push(["exportado pelo editor", `data:image/svg+xml;base64,${readFileSync(process.env.DRAW_SVG).toString("base64")}`, null]);
for (const [nome, animado, parado] of casos) {
  const a = await pagina(animado);
  const colunas = await ver(a.p, 24, 250);
  confere(andou(colunas) >= 8, `${nome}: num <img>, os pontos andam`, colunas.join(" "));
  // Do primeiro nó ao último: numa volta a coluna média vai da esquerda para a direita.
  const vistas = colunas.filter((x) => x !== null);
  confere(Math.max(...vistas) - Math.min(...vistas) > 400, `${nome}: e atravessam o desenho`, `${Math.min(...vistas)} a ${Math.max(...vistas)} px`);
  if (nome === "rota sem login") log("captura:", await shot(a.p, PR, `imagem-incorporada-animada-${engine}-1280`));
  await a.c.close();
  const preferencia = { chromium: { args: ["--force-prefers-reduced-motion"] }, firefox: { firefoxUserPrefs: { "ui.prefersReducedMotion": 1 } } }[engine];
  if (preferencia) {
    const outro = await launch(preferencia);
    const c = await outro.newContext({ viewport: { width: 1280, height: 400 }, reducedMotion: null });
    const p = await c.newPage();
    await p.setContent(`<img src="${animado}" style="max-width:100%">`);
    await p.waitForTimeout(400);
    const paradas = await ver(p, 8, 250);
    confere((await p.evaluate(() => matchMedia("(prefers-reduced-motion: reduce)").matches)) && andou(paradas) === 0, `${nome}: com a preferência por menos movimento, o <img> fica parado`, paradas.map(String).join(" "));
    await outro.close();
  } else log(`não exercitado: [${engine}] ${nome}: <img> sozinho com menos movimento`);
  if (!parado) continue;
  const troca = await pagina(null, true, embedHtml("Fluxo", animado, parado));
  const escolhida = await troca.p.locator("img").evaluate((i) => i.currentSrc);
  confere(escolhida === parado && andou(await ver(troca.p, 6, 250)) === 0, `${nome}: o HTML copiado mostra a imagem parada a quem pede menos movimento`);
  await troca.c.close();
  const inteira = await pagina(null, false, embedHtml("Fluxo", animado, parado));
  confere(andou(await ver(inteira.p, 8, 250)) >= 4, `${nome}: e a animada aos outros`);
  await inteira.c.close();
  const s = await pagina(parado);
  confere(andou(await ver(s.p, 4, 250)) === 0, `${nome}: sem a opção, nada anda`);
  await s.c.close();
}
// Aberto direto, como documento desta origem, com a política da rota.
const violacoes = [];
page.on("console", (m) => /Content.Security.Policy|refused/i.test(m.text()) && !/favicon/.test(m.text()) && violacoes.push(m.text().slice(0, 160)));
const r = await page.goto(`${url}?animated=1`);
await page.waitForTimeout(900);
confere(r.status() === 200 && violacoes.length === 0, "aberto direto no navegador, a política da rota não recusa nada", violacoes.join(" | "));
await ctx.close();
await browser.close();
log(falhas ? `${falhas} falha(s)` : "tudo certo");
process.exit(falhas ? 1 : 0);
