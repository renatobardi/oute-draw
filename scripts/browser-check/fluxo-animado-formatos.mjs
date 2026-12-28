// #385: PNG, SVG sem a opção, PDF e PPTX saem iguais aos de antes. O mesmo desenho, com slides, é exportado pelos dois apps (DRAW_ANTES,
// construído da `main` de antes, e DRAW_URL), com o fluxo animado LIGADO no de agora. Compara o PNG e o SVG byte a byte, as imagens de
// dentro do PDF e do PPTX, e a imagem incorporada sem a opção. Os dois apps usam o mesmo banco.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { CODIGO, doCodigo, elementos } from "./fluxo-lib.mjs";
import { api, base, engine, launch, log, open } from "./lib.mjs";

const { unzipSync } = createRequire(new URL("../../web/package.json", import.meta.url))("fflate");
const antes = process.env.DRAW_ANTES;
const saida = process.env.DRAW_SAIDA ?? tmpdir();
let falhas = 0;
const confere = (ok, texto, extra = "") => {
  if (!ok) falhas++;
  log(`${ok ? "ok" : "FALHA"}: [${engine}] ${texto}${extra !== "" ? ` (${extra})` : ""}`);
};
const soma = (b) => createHash("sha256").update(b).digest("hex").slice(0, 16);
/** As imagens de um PDF do jsPDF: os trechos `stream`, sem o cabeçalho, que leva a data. */
const doPdf = (b) => {
  const s = b.toString("latin1");
  return [...s.matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g)].map((m) => soma(Buffer.from(m[1], "latin1")));
};
/** O PPTX sem o que leva data (`docProps`). */
const doPptx = (b) => Object.entries(unzipSync(new Uint8Array(b))).filter(([n]) => !n.startsWith("docProps/")).map(([n, d]) => `${n}:${soma(d)}`).sort();

const browser = await launch();
const { page } = await open(browser, { width: 1280, theme: "claro" });
const els = await elementos(page, await doCodigo(page, "Formatos (teste)", CODIGO.ramo));
const [x1, y1] = [Math.min(...els.map((e) => e.x)) - 40, Math.min(...els.map((e) => e.y)) - 40];
const [w, h] = [Math.max(...els.map((e) => e.x + e.width)) + 40 - x1, Math.max(...els.map((e) => e.y + e.height)) + 40 - y1];
const slide = (id, x, largura) => ({ id, type: "frame", x, y: y1, width: largura, height: h, name: id, version: 1, versionNonce: 1, strokeColor: "#78716c", opacity: 100, isDeleted: false });
// Um slide com o desenho e um vazio ao lado: o segundo é outra página do PDF e do PPTX.
const id = (await api(page, "POST", "/api/scenes", { title: "Formatos (teste)", elements: [slide("s1", x1, w), slide("s2", x1 + w + 60, 400), ...els.map((e) => ({ ...e, frameId: "s1" }))] })).body.id;
const token = (await api(page, "POST", `/api/scenes/${id}/embeds`)).body.token;

const exportar = async (url, nome, ligar) => {
  await page.goto(`${url}/scene/${id}`);
  await page.waitForSelector(".engine-canvas canvas", { timeout: 30000 });
  await page.waitForTimeout(3000);
  const menu = async (item) => {
    await page.getByRole("button", { name: "Menu", exact: true }).click();
    await page.getByRole("menuitem", { name: item, exact: true }).click();
  };
  if (ligar) {
    await menu("Ligar o fluxo animado");
    await page.locator("[data-motion]").waitFor({ state: "attached" });
  }
  const baixar = async (clicar, ext) => {
    const [dl] = await Promise.all([page.waitForEvent("download", { timeout: 60000 }), clicar()]);
    const file = join(saida, `${engine}-${nome}.${ext}`);
    await dl.saveAs(file);
    return readFileSync(file);
  };
  const out = {};
  await menu("Exportar imagem…");
  const janela = page.getByRole("dialog");
  for (const f of ["PNG", "SVG", "PDF"]) {
    await janela.getByRole("radio", { name: f }).click();
    if (ligar && f === "SVG") {
      // Liga e desliga o interruptor: o arquivo parado não guarda nada dele.
      await janela.getByRole("switch", { name: "Fluxo animado" }).click();
      await page.waitForTimeout(800);
      await janela.getByRole("switch", { name: "Fluxo animado" }).click();
    }
    await janela.getByRole("img", { name: "Prévia da imagem exportada" }).waitFor({ timeout: 30000 });
    await page.waitForTimeout(1000);
    out[f] = await baixar(() => janela.getByRole("button", { name: "Exportar", exact: true }).click(), f.toLowerCase());
  }
  await page.keyboard.press("Escape");
  await menu("Slides");
  await page.waitForTimeout(1500);
  out.slidesPdf = await baixar(() => page.getByRole("button", { name: "PDF", exact: true }).click(), "slides.pdf");
  await page.waitForTimeout(500);
  out.pptx = await baixar(() => page.getByRole("button", { name: "PPTX", exact: true }).click(), "pptx");
  out.imagem = await (await page.context().request.fetch(`${url}/api/public/s/${token}/embed.svg`)).body();
  return out;
};
const a = await exportar(antes, "antes", false);
const b = await exportar(base, "agora", true);
for (const f of ["PNG", "SVG"]) confere(a[f].equals(b[f]), `${f}: byte a byte igual`, `${a[f].length} e ${b[f].length} bytes`);
for (const [f, ler] of [["PDF", doPdf], ["slidesPdf", doPdf], ["pptx", doPptx]]) {
  const [x, y] = [ler(a[f]), ler(b[f])];
  confere(x.length > 0 && JSON.stringify(x) === JSON.stringify(y), `${f}: o conteúdo é igual`, `${x.length} partes`);
}
confere(a.imagem.equals(b.imagem), "imagem incorporada sem a opção: byte a byte igual", `${a.imagem.length} bytes`);
const velho = await page.context().request.fetch(`${antes}/api/public/s/${token}/embed.svg?animated=1`);
confere(velho.status() === 200 && (await velho.body()).equals(a.imagem), "o binário anterior responde a `?animated=1` com a imagem parada", `${velho.status()} ${velho.headers()["content-type"]} ETag ${velho.headers().etag}`);
await browser.close();
log(falhas ? `${falhas} falha(s)` : "tudo certo");
process.exit(falhas ? 1 : 0);
