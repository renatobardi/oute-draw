// #433: o traço livre desenhado no editor, ao lado do que o servidor desenha (SVG e PNG), a 1280 e a 390 px.
// O roteiro desenha o mesmo traço com o mouse no editor, lê o desenho salvo, pede ao servidor o SVG e o PNG
// (`/api/v1/scenes/{id}/export`) e mede a espessura média da tinta nos três por pixel. Depois monta uma página
// com as duas imagens lado a lado e a captura na largura pedida. Passa quando o servidor fica a até 25% da espessura do editor.
// Depois, com o fundo "Escuro", a 1280 e 390 px, confere a pintura da prévia e do PNG baixado e repete o teclado.
// Uso: DRAW_PR=<n> [DRAW_PASSO=6] [BROWSER=chromium|webkit] [DRAW_FASE=antes|depois] PLAYWRIGHT_CORE=… node traco-livre-lado-a-lado.mjs
//  - DRAW_URL: app local em DRAW_AUTH_MODE=dev. Dados de teste só: o repositório é público.
//  - `DRAW_FASE=antes` contra um app da `main` (o servidor sem o #468): o esperado é a diferença passar de 25%.
import { createRequire } from "node:module";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const pw = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE ?? "playwright-core");
const base = process.env.DRAW_URL ?? "http://127.0.0.1:8099";
const PR = Number(process.env.DRAW_PR ?? 0);
const FASE = process.env.DRAW_FASE ?? "depois";
const eng = process.env.BROWSER ?? "chromium";
const dir = join(process.env.DRAW_SHOTS ?? "docs/design/capturas", `pr-${PR}`);
mkdirSync(dir, { recursive: true });

let falhas = 0;
const confere = (ok, texto) => { if (!ok) falhas++; console.log(`${ok ? "ok" : "FALHA"}: [${eng}] ${texto}`); };

const browser = await pw[eng].launch();
const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, colorScheme: "light" });
await ctx.addInitScript(() => localStorage.setItem("oute-draw-theme", "light"));
const api = async (method, path, data, headers = {}) => {
  const r = await ctx.request.fetch(base + path, { method, data, headers });
  return r;
};
const id = (await (await api("POST", "/api/scenes", { title: "Traço livre (teste)", elements: [] })).json()).id;
const tok = (await (await api("POST", "/api/tokens", { name: "traco-livre", scopes: ["read"], days: 1 })).json());
const token = tok.secret;
const page = await ctx.newPage();
await page.goto(`${base}/scene/${id}`);
await page.waitForSelector("canvas", { timeout: 20000 });
await page.waitForTimeout(1500);

// o traço: uma onda de 400 px, 6 px entre pontos, com o pincel do editor (tecla P) e a espessura padrão
await page.keyboard.press("p");
const [x0, y0] = [360, 360];
await page.mouse.move(x0, y0);
await page.mouse.down();
const PASSO = Number(process.env.DRAW_PASSO ?? 6); // px entre pontos: quanto menor, mais devagar o traço
const N = Math.round(396 / PASSO);
// um quadro entre os pontos: sem ele o WebKit sem tela junta os movimentos, e a onda sai com um trecho reto
for (let i = 1; i <= N; i++) {
  await page.mouse.move(x0 + i * PASSO, y0 + 60 * Math.sin((i / N) * Math.PI * 2), { steps: 1 });
  await page.evaluate(() => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok))));
}
await page.mouse.up();
await page.keyboard.press("Escape");
await page.waitForTimeout(2500);

const salvo = (await (await api("GET", `/api/scenes/${id}`)).json()).scene.elements.filter((e) => !e.isDeleted && e.type === "freedraw");
confere(salvo.length === 1, `um traço livre salvo (${salvo.length}), strokeWidth ${salvo[0]?.strokeWidth}`);
// a comparação só vale se o editor guardou a onda desenhada: todos os pontos, com a altura toda
confere(salvo[0]?.points.length >= N && salvo[0]?.height > 110, `a onda inteira: ${salvo[0]?.points.length} pontos para ${N} passos, ${salvo[0]?.width.toFixed(0)}×${salvo[0]?.height.toFixed(0)}`);
const bearer = { Authorization: `Bearer ${token}` };
const svgText = await (await api("GET", `/api/v1/scenes/${id}/export`, undefined, bearer)).text();
const vb = /viewBox="([-\d.]+) ([-\d.]+) ([\d.]+) ([\d.]+)"/.exec(svgText);
confere(!!vb, `o SVG do servidor tem viewBox (${vb?.slice(1).join(" ")})`);
// PNG na escala do desenho (1 px por unidade), a mesma do editor a 100%
const pngBuf = await (await api("GET", `/api/v1/scenes/${id}/export?format=png&width=${Math.max(64, Math.round(Number(vb[3])))}`, undefined, bearer)).body();
writeFileSync(join(dir, `traco-livre-servidor-${FASE}.svg`), svgText);
writeFileSync(join(dir, `traco-livre-servidor-${FASE}-${eng}.png`), pngBuf);

// o editor: recorte da tela em volta do traço, em escala 1:1 com o desenho
const el = salvo[0];
const clipEd = { x: x0 - 30, y: y0 - 110, width: 460, height: 220 };
const edPng = await page.screenshot({ clip: clipEd });
writeFileSync(join(dir, `traco-livre-editor-${eng}.png`), edPng);

// a espessura média da tinta: pixels de tinta / comprimento da linha central (corte vertical de cada coluna)
const medir = async (src, nome) => {
  const p = await ctx.newPage();
  const r = await p.evaluate(async (s) => {
    const img = new Image(); img.src = s; await img.decode();
    const c = document.createElement("canvas"); c.width = img.width; c.height = img.height;
    const g = c.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0);
    const d = g.getImageData(0, 0, c.width, c.height).data;
    let ink = 0, cols = 0, minX = 1e9, maxX = -1;
    for (let x = 0; x < c.width; x++) {
      let col = 0;
      for (let y = 0; y < c.height; y++) { const i = (y * c.width + x) * 4; if (d[i] < 90 && d[i + 1] < 90 && d[i + 2] < 90) col++; }
      if (col) { ink += col; cols++; minX = Math.min(minX, x); maxX = Math.max(maxX, x); }
    }
    return { ink, cols, w: img.width, h: img.height };
  }, src);
  await p.close();
  console.log(`${nome}: ${r.w}x${r.h}, ${r.cols} colunas com tinta, ${(r.ink / r.cols).toFixed(2)} px de tinta por coluna`);
  return r.ink / r.cols;
};
const b64 = (buf, mime) => `data:${mime};base64,${Buffer.from(buf).toString("base64")}`;
const gEd = await medir(b64(edPng, "image/png"), "editor");
const gPng = await medir(b64(pngBuf, "image/png"), "servidor PNG");
const gSvg = await medir(b64(svgText, "image/svg+xml"), "servidor SVG");

const dif = (v) => Math.abs(v - gEd) / gEd;
console.log(`diferença para o editor: PNG ${(dif(gPng) * 100).toFixed(0)}%, SVG ${(dif(gSvg) * 100).toFixed(0)}%`);
confere(dif(gPng) <= 0.25, `PNG do servidor a até 25% da espessura do editor`);
confere(dif(gSvg) <= 0.25, `SVG do servidor a até 25% da espessura do editor`);

// a página lado a lado, nas duas larguras
for (const width of [1280, 390]) {
  const p = await ctx.newPage();
  await p.setViewportSize({ width, height: width < 500 ? 844 : 800 });
  const col = (t, src) => `<figure><figcaption>${t}</figcaption><img src="${src}"></figure>`;
  await p.setContent(`<style>body{margin:12px;font:13px sans-serif;background:#fff}main{display:flex;flex-wrap:wrap;gap:12px}figure{margin:0;border:1px solid #ccc;padding:6px}img{display:block;max-width:100%;height:auto}</style><main>${col("Editor", b64(edPng, "image/png"))}${col("Servidor (PNG)", b64(pngBuf, "image/png"))}${col("Servidor (SVG)", b64(svgText, "image/svg+xml"))}</main>`);
  await p.waitForTimeout(500);
  await p.screenshot({ path: join(dir, `traco-livre-lado-a-lado-${FASE}-${eng}-${width}.png`) });
  await p.close();
}

// o teclado com a janela "Exportar imagem" aberta e o traço selecionado: Delete, Tab e as setas não mexem no desenho;
// o Esc fecha a janela. Antes, a prévia da janela (o SVG do próprio editor) vai para a captura.
await page.setViewportSize({ width: 1280, height: 800 });
await page.mouse.click(1000, 120); // um vazio da tela
await page.keyboard.press("Control+a");
const antes = JSON.stringify(salvo.map((e) => [e.x, e.y, e.version]));
await page.getByRole("button", { name: "Menu" }).click();
await page.getByRole("menuitem", { name: /Exportar imagem/ }).click();
const janela = page.getByRole("dialog");
await janela.waitFor({ timeout: 5000 });
await page.waitForTimeout(600);
await page.screenshot({ path: join(dir, `traco-livre-exportar-${FASE}-${eng}-1280.png`) });
for (const k of ["Delete", "Backspace", "Tab", "ArrowLeft", "ArrowUp", "ArrowRight", "ArrowDown"]) { await page.keyboard.press(k); await page.waitForTimeout(150); }
await page.waitForTimeout(2500);
confere(await janela.count() === 1, "a janela continua aberta depois de Delete, Backspace, Tab e setas");
const depois = (await (await api("GET", `/api/scenes/${id}`)).json()).scene.elements.filter((e) => !e.isDeleted && e.type === "freedraw");
confere(depois.length === 1 && JSON.stringify(depois.map((e) => [e.x, e.y, e.version])) === antes, `o traço continua no lugar e não foi apagado (${depois.length} traço, x e y iguais)`);
await page.keyboard.press("Escape");
await page.waitForTimeout(400);
confere(await janela.count() === 0, "Esc fecha a janela");
// o fundo "Escuro" da exportação, a 1280 e 390 px: a prévia e o PNG baixado pintam o traço claro sobre fundo escuro, e o
// teclado com a janela aberta não mexe no desenho. A tinta é o que se afasta do fundo (cor do canto) em mais de 90 de luz.
const pintura = async (src) => {
  const p = await ctx.newPage();
  const r = await p.evaluate(async (s) => {
    const img = new Image(); img.src = s; await img.decode();
    const c = document.createElement("canvas"); c.width = img.width; c.height = img.height;
    const g = c.getContext("2d"); g.drawImage(img, 0, 0);
    const d = g.getImageData(0, 0, c.width, c.height).data;
    const luz = (i) => 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
    const canto = (Math.round(c.height / 2) * c.width + 4) * 4;
    const fundo = luz(canto);
    let claros = 0, maximo = 0;
    for (let i = 0; i < d.length; i += 4) { const l = luz(i); if (l - fundo > 90) claros++; maximo = Math.max(maximo, l); }
    return { w: c.width, h: c.height, fundo: Math.round(fundo), alfa: d[canto + 3], maximo: Math.round(maximo), claros };
  }, src);
  await p.close();
  return r;
};
const escuroOk = (r) => r.alfa === 255 && r.fundo < 60 && r.maximo > 170 && r.claros > 300;
for (const width of [1280, 390]) {
  await page.setViewportSize({ width, height: width < 500 ? 844 : 800 });
  await page.goto(`${base}/scene/${id}`);
  await page.waitForSelector("canvas", { timeout: 20000 });
  await page.waitForTimeout(1500);
  await page.mouse.click(width - 30, 160);
  await page.keyboard.press("Control+a");
  await page.waitForTimeout(400);
  const folha = page.locator("aside[data-panel]").getByRole("button", { name: "Fechar painel" });
  if (width < 500 && await folha.count()) await folha.first().click();
  await page.getByRole("button", { name: "Menu" }).click();
  await page.getByRole("menuitem", { name: /Exportar imagem/ }).click();
  await janela.waitFor({ timeout: 5000 });
  await janela.getByText("Escuro", { exact: true }).click();
  const previa = janela.locator('img[data-background="dark"]');
  await previa.waitFor({ timeout: 5000 });
  await page.waitForTimeout(600);
  const rp = await pintura(await previa.getAttribute("src"));
  confere(escuroOk(rp), `${width} px, fundo "Escuro", prévia: traço claro sobre fundo escuro (${JSON.stringify(rp)})`);
  await page.screenshot({ path: join(dir, `traco-livre-exportar-escuro-${FASE}-${eng}-${width}.png`) });
  const baixa = page.waitForEvent("download", { timeout: 20000 });
  await janela.getByRole("button", { name: "Exportar", exact: true }).click();
  const png = readFileSync(await (await baixa).path());
  const rd = await pintura(b64(png, "image/png"));
  confere(escuroOk(rd), `${width} px, fundo "Escuro", PNG baixado: traço claro sobre fundo escuro (${JSON.stringify(rd)})`);
  if (width === 1280) writeFileSync(join(dir, `traco-livre-baixado-escuro-${FASE}-${eng}.png`), png);
  if (await janela.count()) {
    const versao = async () => JSON.stringify((await (await api("GET", `/api/scenes/${id}`)).json()).scene.elements.filter((e) => !e.isDeleted && e.type === "freedraw").map((e) => [e.x, e.y, e.version]));
    const marca = await versao();
    for (const k of ["Delete", "Backspace", "Tab", "ArrowLeft", "ArrowUp", "ArrowRight", "ArrowDown"]) { await page.keyboard.press(k); await page.waitForTimeout(150); }
    await page.waitForTimeout(2500);
    confere(await janela.count() === 1 && await versao() === marca && marca !== "[]", `${width} px, fundo "Escuro": Delete, Backspace, Tab e setas não mexem no desenho e a janela fica`);
    await page.keyboard.press("Escape");
    await page.waitForTimeout(400);
    confere(await janela.count() === 0, `${width} px, fundo "Escuro": Esc fecha a janela`);
  } else console.log(`    ${width} px: a janela fechou depois de "Exportar"`);
}
await api("DELETE", `/api/scenes/${id}`);
await browser.close();
console.log(falhas ? `${falhas} falha(s)` : "tudo ok");
process.exit(falhas ? 1 : 0);
