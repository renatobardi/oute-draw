// #174 (restos do #168): as medições de #142, #143 e #145 num script só, com saída em texto para o log
// (`scripts/browser-check/medicoes.log`).
//   1. #142: pixels das quatro cores da legenda no canvas, claro → escuro → claro (clique no botão de tema)
//   2. #145: `title` do ícone na Biblioteca ("Inserir …") e a linha "Mais N ícones de nuvem"
//   3. #145: tamanho do PNG e do SVG que "Exportar imagem…" baixa (3 ícones de nuvem), e os `<image>` do SVG
//   4. #143: `title` do bloco de pessoas, se DRAW_PROXY (um app em DRAW_AUTH_MODE=proxy) estiver definido
// Largura 1280 e 390 px, nos dois temas onde cabe. Uso: node medicoes.mjs | tee medicoes.log
import { readFileSync } from "node:fs";

import { api, base, launch, log, open, openAs, widths } from "./lib.mjs";

const COLORS = ["#69625d", "#5f5853", "#aaa39d", "#beb7b1"];

/** Cria um desenho com o código dado e troca a cor da legenda de cada nó pela antiga (#69625d), como antes do #134. */
async function desenhoComLegendaAntiga(page) {
  const id = (await api(page, "POST", "/api/scenes", { title: "Legenda antiga", elements: [] })).body.id;
  await page.goto(`${base}/scene/${id}`);
  await abrirCodigo(page);
  await page.getByRole("textbox", { name: "Código do diagrama" }).fill('a [icone: cubo, legenda: primeira]\nb "Caixa" [legenda: segunda]\na > b');
  await page.getByRole("button", { name: "Aplicar" }).click();
  let got;
  for (let i = 0; i < 30; i++) {
    got = (await api(page, "GET", `/api/scenes/${id}`)).body.scene;
    if (got.elements.some((e) => e.customData?.dsl?.k === "ncaption")) break;
    await page.waitForTimeout(500);
  }
  let trocadas = 0;
  const elements = got.elements.map((e) => {
    if (e.customData?.dsl?.k === "ncaption") {
      trocadas++;
      return { ...e, strokeColor: "#69625d" };
    }
    return e;
  });
  const copia = (await api(page, "POST", "/api/scenes", { title: "Legenda antiga (cópia)", elements })).body.id;
  return { id: copia, trocadas };
}

async function abrirCodigo(page) {
  const direto = page.getByRole("button", { name: "Código do diagrama" });
  if (await direto.isVisible()) return direto.click();
  await page.getByRole("button", { name: "Menu" }).click();
  await page.getByRole("menuitem", { name: "Código do diagrama" }).click();
}

/** Quantos pixels do canvas de fundo têm cada cor exata. */
const contar = (page) =>
  page.evaluate((colors) => {
    const want = colors.map((h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)]);
    const out = Object.fromEntries(colors.map((c) => [c, 0]));
    for (const c of document.querySelectorAll("canvas.static")) {
      const d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
      for (let i = 0; i < d.length; i += 4) {
        if (d[i + 3] !== 255) continue;
        for (let k = 0; k < want.length; k++) if (d[i] === want[k][0] && d[i + 1] === want[k][1] && d[i + 2] === want[k][2]) out[colors[k]]++;
      }
    }
    return out;
  }, COLORS);

const b = await launch();
let falhas = 0;
const expect = (cond, m) => {
  log(cond ? "ok   " : "FALHA", m);
  if (!cond) falhas++;
};

log("== 1. #142: pixels da legenda antiga ao trocar de tema");
for (const width of widths) {
  const { ctx, page } = await open(b, { width, theme: "claro" });
  const { id, trocadas } = await desenhoComLegendaAntiga(page);
  log(`${width}px: desenho ${trocadas} legenda(s) gravada(s) em #69625d`);
  await page.goto(`${base}/scene/${id}`);
  await page.getByRole("button", { name: "Biblioteca" }).waitFor();
  await page.waitForTimeout(2500);
  const botao = async () => {
    const direto = page.getByRole("button", { name: /^Tema (escuro|claro)$/ });
    if (await direto.isVisible()) return direto.click();
    await page.getByRole("button", { name: "Menu" }).click();
    await page.getByRole("menuitem", { name: /^Tema (escuro|claro)$/ }).click();
  };
  const estados = [];
  estados.push(["1. claro, aberto", await contar(page)]);
  await botao();
  await page.waitForTimeout(1500);
  estados.push(["2. escuro, depois do clique", await contar(page)]);
  await botao();
  await page.waitForTimeout(1500);
  estados.push(["3. claro, depois do segundo clique", await contar(page)]);
  log(`| estado (${width} px) | ${COLORS.join(" | ")} |`);
  for (const [nome, c] of estados) log(`| ${nome} | ${COLORS.map((k) => c[k]).join(" | ")} |`);
  const [a, e, c3] = estados.map((x) => x[1]);
  expect(a["#5f5853"] > 0 && a["#beb7b1"] === 0, `${width}px: aberto em claro, a legenda está em #5f5853 (${a["#5f5853"]}) e não em #beb7b1`);
  expect(e["#beb7b1"] > 0 && e["#5f5853"] === 0, `${width}px: em escuro, a legenda está em #beb7b1 (${e["#beb7b1"]}) e não em #5f5853`);
  expect(JSON.stringify(a) === JSON.stringify(c3), `${width}px: o segundo clique volta aos mesmos pixels do começo`);
  await ctx.close();
}

log("\n== 2. #145: title do ícone na Biblioteca e linha 'Mais N ícones de nuvem'");
{
  const { ctx, page } = await open(b, { width: 1280, theme: "claro" });
  const id = (await api(page, "POST", "/api/scenes", { title: "Biblioteca", elements: [] })).body.id;
  await page.goto(`${base}/scene/${id}`);
  await page.getByRole("button", { name: "Biblioteca" }).click();
  const busca = page.getByPlaceholder("Buscar formas e ícones");
  await busca.fill("a");
  await page.getByText(/^Mais \d+ ícones de nuvem/).waitFor();
  const mais = await page.getByText(/^Mais \d+ ícones de nuvem/).textContent();
  log(`busca "a": "${mais}"`);
  await busca.fill("lambda");
  const lambda = page.getByTitle("Inserir AWS Lambda").first();
  await lambda.waitFor();
  await lambda.hover();
  log(`busca "lambda": title do ícone = "${await lambda.getAttribute("title")}", :hover = ${await lambda.evaluate((el) => el.matches(":hover"))}`);
  expect((await lambda.getAttribute("title")) === "Inserir AWS Lambda", 'title = "Inserir AWS Lambda"');
  await ctx.close();
}

log("\n== 3. #145: exportar 3 ícones de nuvem (PNG e SVG)");
for (const width of widths) {
  const { ctx, page } = await open(b, { width, theme: "claro" });
  const id = (await api(page, "POST", "/api/scenes", { title: "Exportar nuvens", elements: [] })).body.id;
  await page.goto(`${base}/scene/${id}`);
  await page.getByRole("button", { name: "Biblioteca" }).click();
  const busca = page.getByPlaceholder("Buscar formas e ícones");
  const legenda = page.getByPlaceholder("Opcional, do próximo ícone");
  for (const [texto, titulo, nome] of [["lambda", "Inserir AWS Lambda", "AWS"], ["function apps", "Inserir Azure Function Apps", "Azure"], ["bigquery", "Inserir Google Cloud BigQuery", "GCP"]]) {
    await busca.fill(texto);
    await legenda.fill(nome);
    await page.getByTitle(titulo).first().click();
    await page.waitForTimeout(1500);
  }
  const fechar = page.locator("aside[data-panel]").getByRole("button", { name: "Fechar painel" });
  if (await fechar.count()) await fechar.first().click();
  await page.getByRole("button", { name: "Menu" }).click();
  await page.getByRole("menuitem", { name: "Exportar imagem…" }).click();
  // Com algo selecionado o diálogo abre na "Seleção"; as medições valem para o quadro inteiro.
  const area = page.getByLabel("Área");
  if (await area.count()) await area.selectOption("board");
  for (const fmt of ["PNG", "SVG"]) {
    await page.getByRole("radiogroup", { name: "Formato" }).getByText(fmt, { exact: true }).click();
    await page.waitForTimeout(1200);
    const [down] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Exportar", exact: true }).click()]);
    const file = await down.path();
    const bytes = readFileSync(file);
    if (fmt === "PNG") {
      const sig = bytes.subarray(0, 8).toString("hex") === "89504e470d0a1a0a";
      const w = bytes.readUInt32BE(16), h = bytes.readUInt32BE(20);
      log(`${width}px PNG: ${down.suggestedFilename()}, ${bytes.length} bytes, ${w}×${h}, assinatura PNG ${sig ? "válida" : "INVÁLIDA"}`);
      expect(sig, `${width}px: o PNG tem assinatura válida`);
    } else {
      const text = bytes.toString("utf8");
      const imgs = (text.match(/<image /g) ?? []).length;
      const datas = (text.match(/href="data:image\/svg\+xml/g) ?? []).length;
      log(`${width}px SVG: ${down.suggestedFilename()}, ${bytes.length} bytes, ${imgs} <image>, ${datas} com data:image/svg+xml`);
      expect(imgs === 3, `${width}px: o SVG tem 3 <image> (${imgs})`);
    }
  }
  await ctx.close();
}

if (process.env.DRAW_PROXY) {
  const U = process.env.DRAW_PROXY;
  log(`\n== 4. #143: title do bloco de pessoas (app em modo proxy, ${U}; Ana no navegador, 5 pessoas em outros contextos)`);
  for (const width of widths) {
    const ana = await openAs(b, { width, theme: "claro", email: "ana@teste.local", name: "Ana" });
    const id = (await (await ana.ctx.request.post(`${U}/api/scenes`, { data: { title: "Plano de arquitetura do sistema", elements: [] } })).json()).id;
    const outros = [];
    for (const n of ["Bruno", "Carla", "Diego", "Elisa", "Fabio"]) {
      const o = await openAs(b, { width, theme: "claro", email: `${n.toLowerCase()}@teste.local`, name: n });
      await o.page.goto(`${U}/scene/${id}`);
      outros.push(o);
    }
    await ana.page.goto(`${U}/scene/${id}`);
    await ana.page.waitForTimeout(4000);
    const bloco = ana.page.locator("[title*='Bruno'][title*='Carla'][title*='Diego'][title*='Elisa'][title*='Fabio']");
    expect((await bloco.count()) === 1, `${width}px: um bloco de pessoas tem os 5 nomes no title`);
    log(`${width}px: title do bloco = "${await bloco.getAttribute("title")}" (ordem de chegada)`);
    await bloco.hover();
    log(`${width}px: texto do bloco = "${(await bloco.textContent()).trim()}", :hover = ${await bloco.evaluate((el) => el.matches(":hover"))}`);
    const cab = await ana.page.evaluate(() => {
      const h = document.querySelector("header");
      const t = document.querySelector("input[aria-label='Título do desenho']");
      return { estouro: h ? h.scrollWidth - h.clientWidth : null, tituloPx: t ? Math.round(t.getBoundingClientRect().width) : null };
    });
    log(`${width}px: cabeçalho: estouro ${cab.estouro} px, título com ${cab.tituloPx} px`);
    for (const o of outros) await o.ctx.close();
    await ana.ctx.close();
  }
} else {
  log("\n== 4. #143: não medido (defina DRAW_PROXY com a URL de um app em DRAW_AUTH_MODE=proxy)");
}
await b.close();
log(`\nfalhas: ${falhas}`);
process.exitCode = falhas ? 1 : 0;
