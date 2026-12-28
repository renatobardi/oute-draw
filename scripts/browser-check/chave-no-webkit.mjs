// #395, as duas conferências que sobraram, contra o app local. Nada no app muda.
//   1. Um nó com `[icone: chave]` no navegador de `BROWSER`: a figura gravada traz o ponto da chave na cor do papel, o
//      próprio navegador a pinta nessa cor (amostra no centro do ponto) e a captura mostra a chave no desenho.
//   2. O painel "Código do diagrama" e o clique fora dele: papel vazio, cabeçalho e barra de ferramentas.
// Dados de teste só: o repositório é público. Uso:
//   PLAYWRIGHT_CORE=… DRAW_URL=… DRAW_PR=<n> BROWSER=webkit|chromium|firefox node chave-no-webkit.mjs
import { api, base, engine, launch, log, open, shot } from "./lib.mjs";

const PR = Number(process.env.DRAW_PR ?? 0);
let falhas = 0;
const expect = (ok, m) => {
  log(ok ? "ok   " : "FALHA", m);
  if (!ok) falhas++;
};
// A cor do papel no tema claro (web/src/dsl/colors.ts): o traço.
const COR = { externo: "#69625d", seguranca: "#c13c36" };
const CODIGO = `a "Login" [icone: chave]
b "Cofre" [icone: chave, papel: seguranca]
a > b : usa`;

const b = await launch();
const cena = async (page, id) => ((await api(page, "GET", `/api/scenes/${id}`)).body.scene?.elements ?? []).filter((e) => !e.isDeleted);

for (const width of [1280, 390]) {
  log(`\n== ${engine} ${width} px`);
  const { ctx, page } = await open(b, { width, theme: "claro" });
  page.on("pageerror", (e) => expect(false, `erro na página: ${e.message.slice(0, 160)}`));
  const id = (await api(page, "POST", "/api/scenes", { title: "Chave", elements: [] })).body.id;
  await page.goto(`${base}/scene/${id}`);
  await page.locator("canvas").first().waitFor();
  const painel = page.locator("aside[data-panel]");
  const abrir = async () => {
    const direto = page.getByRole("button", { name: "Código do diagrama" });
    if (await direto.isVisible()) return direto.click();
    await page.getByRole("button", { name: "Menu" }).click();
    await page.getByRole("button", { name: "Código do diagrama" }).or(page.getByRole("menuitem", { name: "Código do diagrama" })).last().click();
  };
  await abrir();
  await page.getByRole("textbox", { name: "Código do diagrama" }).fill(CODIGO);
  await page.getByRole("button", { name: "Aplicar" }).click();
  let icones = [];
  for (let i = 0; i < 30 && icones.length < 2; i++) {
    await page.waitForTimeout(500);
    icones = (await cena(page, id)).filter((e) => e.type === "image");
  }
  expect(icones.length === 2, `o desenho salvo tem ${icones.length} figuras de ícone`);

  // 2. Clique fora do painel. A 390 px ele é uma folha embaixo: o "fora" é a parte de cima da tela.
  const pontos = [
    ["no papel vazio", width < 500 ? [250, 160] : [600, 700]],
    ["no cabeçalho (ao lado do título)", width < 500 ? [200, 30] : [600, 30]],
    ["na barra de ferramentas (entre os botões)", [15, width < 500 ? 120 : 75]],
  ];
  for (const [onde, [x, y]] of pontos) {
    expect((await painel.count()) === 1, `antes do clique ${onde}, o painel está aberto`);
    await page.mouse.click(x, y);
    await page.waitForTimeout(600);
    log(`     clique fora ${onde} (${x}, ${y}): o painel ${(await painel.count()) ? "continua aberto" : "fechou"}`);
    if (!(await painel.count())) await abrir();
  }
  await page.getByRole("button", { name: "Fechar painel" }).click();
  await page.waitForTimeout(500);
  expect((await painel.count()) === 0, "o botão \"Fechar painel\" fecha");

  // 1. A chave no desenho.
  if (width === 1280) {
    await page.getByRole("button", { name: "Caber na tela" }).click();
    await page.waitForTimeout(800);
    await shot(page, PR, `05-editor-chave-${engine}-${width}`);
    for (let i = 0; i < 3; i++) await page.getByRole("button", { name: "Aproximar" }).click();
    await page.waitForTimeout(1200);
    await shot(page, PR, `05-editor-chave-${engine}-zoom-${width}`);
    for (const [k, el] of (await cena(page, id)).filter((e) => e.type === "image").entries()) {
      const dono = (await cena(page, id)).find((n) => n.type !== "image" && n.customData?.dsl?.k === "node" && n.groupIds.some((g) => el.groupIds.includes(g)));
      const papel = dono?.customData?.role ?? dono?.customData?.dsl?.eff ?? (k === 0 ? "externo" : "seguranca");
      const r = await page.evaluate(async (url) => {
        const bruto = await (await fetch(url)).text();
        const svg = bruto.startsWith("data:") ? atob(bruto.split(",")[1]) : bruto;
        const ponto = /<circle[^>]*r="\.5"[^>]*>/.exec(svg)?.[0] ?? "";
        // Só o ponto, pintado por este navegador: amostra no centro dele.
        const soPonto = svg.replace(/<(path|line|rect)[^>]*\/>/g, "").replace(/\swidth="[^"]*"/, ' width="480"').replace(/\sheight="[^"]*"/, ' height="480"');
        const img = new Image();
        img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(soPonto)}`;
        await img.decode();
        const c = document.createElement("canvas");
        c.width = c.height = 480;
        const x = c.getContext("2d");
        x.drawImage(img, 0, 0, 480, 480);
        const [R, G, B, A] = x.getImageData(330, 150, 1, 1).data;
        return { ponto, pintado: A === 255 ? `#${[R, G, B].map((v) => v.toString(16).padStart(2, "0")).join("")}` : `alfa ${A}` };
      }, `${base}/api/scenes/${id}/files/${el.fileId}`);
      expect(r.ponto.includes(`fill="${COR[papel]}"`), `papel ${papel}: o ponto gravado é ${r.ponto}`);
      expect(r.pintado === COR[papel], `papel ${papel}: o ${engine} pinta o centro do ponto em ${r.pintado}`);
    }
  }
  await ctx.close();
}
await b.close();
log(falhas ? `\n${falhas} falha(s)` : "\ntudo ok");
process.exit(falhas ? 1 : 0);
