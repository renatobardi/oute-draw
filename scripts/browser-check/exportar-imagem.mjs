// #492: a janela "Exportar imagem" e o worker de recorte das fontes, nos três navegadores. O roteiro cria um desenho
// com texto nas três fontes, abre a janela a 1280 e a 390 px e confere: nenhum erro de página, nenhum worker de fontes
// que falhe ou morra, o worker subiu (o recorte que passa do prazo de 1 s da biblioteca é só aviso); PNG, SVG e PDF
// com o fundo Papel e Escuro saem legíveis (contraste por pixel; o PDF é pintado com o `pdftoppm`, quando há); o SVG
// leva as fontes recortadas; e, com a janela aberta e o desenho todo selecionado, Delete, Backspace, Tab, Shift+Tab e
// as setas não mexem no desenho, e o Esc fecha.
// Uso: DRAW_PR=<n> [BROWSER=webkit|chromium|firefox] [DRAW_FASE=antes|depois] node exportar-imagem.mjs
//  - DRAW_URL: app local em DRAW_AUTH_MODE=dev (de preferência com DRAW_CSP=enforce). Dados de teste só.
//  - DRAW_SAIDA: pasta onde os arquivos exportados ficam (padrão: a pasta temporária do sistema).
//  - `DRAW_FASE=antes` contra um app da `main` antes do #492: o esperado é falhar no recuo do worker.
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { api, base, engine, launch, open, shot } from "./lib.mjs";

const PR = Number(process.env.DRAW_PR ?? 0);
const FASE = process.env.DRAW_FASE ?? "depois";
const saida = process.env.DRAW_SAIDA ?? join(tmpdir(), "draw-exportar");
mkdirSync(saida, { recursive: true });

let falhas = 0;
const confere = (ok, texto) => { if (!ok) falhas++; console.log(`${ok ? "ok" : "FALHA"}: [${engine}] ${texto}`); };

const text = (id, y, fontFamily, value) => ({
  type: "text", id, x: 0, y, width: 420, height: 40, text: value, originalText: value, fontSize: 32, fontFamily,
  strokeColor: "#1e1e1e", opacity: 100, version: 1, versionNonce: 1, seed: 1, isDeleted: false,
});
const elements = [
  text("mao", 0, 5, "Manuscrita: ação e órgão"),
  text("normal", 70, 6, "Normal: ação e órgão"),
  text("mono", 140, 8, "mono: acao() { 0 == 1 }"),
  { type: "rectangle", id: "caixa", x: -30, y: -30, width: 520, height: 240, strokeColor: "#1e1e1e", backgroundColor: "transparent", strokeWidth: 2, roughness: 0, opacity: 100, version: 1, versionNonce: 1, seed: 1, isDeleted: false },
];

/** Parte dos pixels com contraste de pelo menos 4,5:1 contra o fundo (o pixel a 8 px do canto). */
const tinta = async (browser, bytes, mime) => {
  const p = await browser.newPage();
  const r = await p.evaluate(async (src) => {
    const img = new Image();
    img.src = src;
    await img.decode();
    const c = document.createElement("canvas");
    c.width = img.width;
    c.height = img.height;
    const g = c.getContext("2d");
    g.drawImage(img, 0, 0);
    const d = g.getImageData(0, 0, c.width, c.height).data;
    const lum = (i) => [0, 1, 2].reduce((s, k) => {
      const v = d[i + k] / 255;
      return s + [0.2126, 0.7152, 0.0722][k] * (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
    }, 0);
    const bg = lum((8 * c.width + 8) * 4);
    let n = 0;
    for (let i = 0; i < d.length; i += 4) {
      const l = lum(i);
      if ((Math.max(l, bg) + 0.05) / (Math.min(l, bg) + 0.05) >= 4.5) n++;
    }
    return { w: img.width, h: img.height, fundo: bg, parte: n / (d.length / 4) };
  }, `data:${mime};base64,${bytes.toString("base64")}`);
  await p.close();
  return r;
};

const browser = await launch();
const full = {}; // tamanho das fontes inteiras, para comparar com o recorte

for (const width of [1280, 390]) {
  const { ctx, page } = await open(browser, { width, theme: "claro" });
  const erros = [];
  const recuos = []; // o worker não subiu ou morreu: é o defeito do #492
  let prazos = 0; // o prazo de 1 s da biblioteca (máquina carregada): ela segue na thread principal
  let respostas = 0;
  let workers = 0;
  page.on("pageerror", (e) => erros.push(String(e).slice(0, 200)));
  page.on("console", (m) => {
    if (/Idle worker has been released/.test(m.text())) respostas++;
    if (!/Failed to use workers/i.test(m.text())) return;
    if (/did not respond for \d+ms/.test(m.text())) prazos++;
    else recuos.push(m.text().slice(0, 200));
  });
  page.on("worker", (w) => { if (/subset-worker/.test(w.url())) workers++; });

  const criado = await api(page, "POST", "/api/scenes", { title: "Exportar imagem (teste)", elements });
  const id = criado.body.id;
  if (!full.draw) for (const [k, f] of [["draw", "draw-hand"], ["inter", "inter-latin-wght-normal"]]) full[k] = (await (await ctx.request.fetch(`${base}/fonts/${f}.woff2`)).body()).length;
  await page.goto(`${base}/scene/${id}`);
  await page.waitForSelector("canvas", { timeout: 20000 });
  await page.waitForTimeout(3000);
  // o WebKit do Playwright se apresenta como Mac, e o editor segue o que o navegador diz
  const mod = (await page.evaluate(() => /Mac/.test(navigator.platform))) ? "Meta" : "Control";
  await page.mouse.click(width - 20, 300);
  await page.keyboard.press(`${mod}+a`);
  const salvo = async () => JSON.stringify((await api(page, "GET", `/api/scenes/${id}`)).body.scene.elements.map((e) => [e.id, e.x, e.y, e.isDeleted]).sort());
  await page.waitForTimeout(2000);
  const antes = await salvo();

  const janela = page.getByRole("dialog");
  const abrir = async () => {
    await page.getByRole("button", { name: "Menu" }).click();
    await page.getByRole("menuitem", { name: /Exportar imagem/ }).click();
    await janela.waitFor();
    await janela.getByRole("img", { name: "Prévia da imagem exportada" }).waitFor({ timeout: 30000 });
    await page.waitForTimeout(800);
  };
  await abrir();
  confere(erros.length === 0, `${width}: abrir a janela sem erro de página ${erros.join(" | ")}`);
  confere(recuos.length === 0, `${width}: nenhum worker de fontes falhou ${recuos[0] ?? ""}`);
  await page.waitForTimeout(1500); // o worker ocioso é solto depois de 1 s, e a biblioteca diz
  // Com a máquina carregada, todos os recortes podem passar do prazo de 1 s da biblioteca: ela termina o worker e
  // recorta na página, sem erro. Isso é aviso; worker que não sobe ou morre segue falhando, na conferência acima.
  if (respostas === 0 && prazos > 0) console.log(`aviso: [${engine}] ${width}: o worker subiu (${workers}), mas os ${prazos} recortes passaram do prazo de 1 s e foram feitos na página`);
  else confere(workers > 0 && respostas > 0, `${width}: o worker de recorte subiu e respondeu (${workers} workers, ${respostas} soltos depois de responder)`);
  confere(await janela.getByRole("option", { name: /Seleção/ }).count() === 1, `${width}: o desenho está selecionado atrás da janela`);

  for (const fundo of ["Papel", "Escuro"]) {
    await janela.getByRole("radio", { name: fundo }).click();
    await page.waitForTimeout(1200);
    await shot(page, PR, `05-editor-exportar-${fundo.toLowerCase()}-${FASE}-${engine}-${width}`);
    if (width !== 1280) continue;
    for (const fmt of ["PNG", "SVG", "PDF"]) {
      await janela.getByRole("radio", { name: fmt }).click();
      await page.waitForTimeout(500);
      const [dl] = await Promise.all([page.waitForEvent("download", { timeout: 60000 }), janela.getByRole("button", { name: "Exportar", exact: true }).click()]);
      const file = join(saida, `${engine}-${FASE}-${fundo.toLowerCase()}.${fmt.toLowerCase()}`);
      await dl.saveAs(file);
      let bytes = readFileSync(file);
      let mime = fmt === "SVG" ? "image/svg+xml" : "image/png";
      if (fmt === "PDF") {
        confere(bytes.subarray(0, 5).toString() === "%PDF-", `${fundo} PDF: ${bytes.length} bytes, começa com %PDF-`);
        try {
          execFileSync("pdftoppm", ["-png", "-r", "96", "-singlefile", file, `${file}-pagina`]);
          bytes = readFileSync(`${file}-pagina.png`);
        } catch (e) {
          if (e.code !== "ENOENT") throw e;
          console.log(`aviso: sem pdftoppm, o PDF não foi pintado`);
          continue;
        }
      }
      const r = await tinta(browser, bytes, mime);
      const escuro = fundo === "Escuro" ? r.fundo < 0.1 : r.fundo > 0.8;
      confere(escuro && r.parte > 0.02, `${fundo} ${fmt}: ${r.w}x${r.h}, luminância do fundo ${r.fundo.toFixed(3)}, ${(r.parte * 100).toFixed(1)}% dos pixels com contraste ≥ 4,5`);
    }
  }

  if (width === 1280) {
    // o SVG sem rodapé (o rodapé leva a Inter inteira) tem de levar só o recorte das fontes
    await janela.getByRole("switch", { name: "Rodapé com título e data" }).click();
    await janela.getByRole("radio", { name: "Papel" }).click();
    await janela.getByRole("radio", { name: "SVG" }).click();
    await page.waitForTimeout(1500);
    const [dl] = await Promise.all([page.waitForEvent("download"), janela.getByRole("button", { name: "Exportar", exact: true }).click()]);
    const file = join(saida, `${engine}-${FASE}-sem-rodape.svg`);
    await dl.saveAs(file);
    const fontes = [...readFileSync(file, "utf8").matchAll(/data:font\/woff2;base64,([A-Za-z0-9+/=]+)/g)].map((m) => Buffer.from(m[1], "base64").length);
    const maior = Math.max(...fontes, 0);
    confere(fontes.length >= 3 && maior < full.inter, `SVG leva ${fontes.length} fontes recortadas (${fontes.join(", ")} bytes; a Inter inteira tem ${full.inter})`);
  }

  // o teclado com a janela aberta
  const teclas = ["Delete", "Backspace", "Tab", "Tab", "Shift+Tab", "ArrowLeft", "ArrowUp", "ArrowRight", "ArrowDown"];
  const foraDaJanela = [];
  for (const k of teclas) {
    await page.keyboard.press(k);
    await page.waitForTimeout(150);
    if (!(await page.evaluate(() => !!document.activeElement?.closest('dialog,[role="dialog"]')))) foraDaJanela.push(k);
  }
  await page.waitForTimeout(2500);
  confere(await janela.count() === 1, `${width}: a janela continua aberta depois de ${teclas.join(", ")}`);
  confere(foraDaJanela.length === 0, `${width}: o foco fica na janela ${foraDaJanela.join(", ")}`);
  confere((await salvo()) === antes, `${width}: nada atrás da janela foi apagado nem movido`);
  await page.keyboard.press("Escape");
  await page.waitForTimeout(400);
  confere(await janela.count() === 0, `${width}: Esc fecha a janela`);
  confere((await salvo()) === antes, `${width}: o desenho salvo segue igual depois do Esc`);
  await abrir();
  await page.mouse.click(4, 4);
  await page.waitForTimeout(400);
  confere(await janela.count() === 1, `${width}: o clique fora não fecha a janela (como antes)`);
  await janela.getByRole("button", { name: "Fechar" }).click();
  await page.waitForTimeout(400);
  confere(await janela.count() === 0, `${width}: o botão Fechar fecha a janela`);
  confere(erros.length === 0 && recuos.length === 0, `${width}: fim sem erro de página nem worker morto (${erros.length}, ${recuos.length})`);
  if (prazos) console.log(`aviso: [${engine}] ${width}: ${prazos} recortes passaram do prazo de 1 s da biblioteca e foram feitos na thread principal`);
  await api(page, "DELETE", `/api/scenes/${id}`);
  await ctx.close();
}
await browser.close();
console.log(falhas ? `${falhas} falha(s); arquivos em ${saida}` : `tudo ok; arquivos em ${saida}`);
process.exit(falhas ? 1 : 0);
