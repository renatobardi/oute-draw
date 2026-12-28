// #420: os nove modelos da entrega à operação e de IA, no app local.
//  1. cada modelo criado por "Novo desenho" (claro, a 1280 e a 390 px): o desenho aparece com nós e setas, sem erro na página;
//     captura de cada um em `docs/design/capturas/pr-<n>/`;
//  2. o código de cada modelo com `cor: pastel`, `forte` e `contorno` (colado em "Colar código"): captura a 1280 px.
// A conferência de que nenhuma seta passa sobre nó ou nome é por cálculo, em `web/src/models/setas.test.ts`; as capturas servem para olhar.
// Uso: PLAYWRIGHT_CORE=… DRAW_URL=… [BROWSER=firefox|chromium|webkit] [PLAYWRIGHT_EXECUTABLE=…] [DRAW_PR=n] [DRAW_SO=1,2] node modelos-entrega-ia.mjs
// Dados de teste só: o repositório é público.
import { mkdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";

const pw = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE ?? "playwright-core");
const eng = process.env.BROWSER ?? "firefox";
const scheme = "http"; // só a máquina local
const base = process.env.DRAW_URL ?? `${scheme}://127.0.0.1:8099`;
const PR = process.env.DRAW_PR ?? "0";
const so = (process.env.DRAW_SO ?? "1,2").split(",");
const dir = join(process.env.DRAW_SHOTS ?? "docs/design/capturas", `pr-${PR}`);
let falhas = 0;
const confere = (ok, t, extra = "") => { if (!ok) falhas++; console.log(`${ok ? "ok" : "FALHA"}: ${t}${extra ? ` (${extra})` : ""}`); };

const NOVE = [
  ["esteira-entrega", "Esteira de entrega"], ["ambientes-promocao", "Ambientes e promoção"], ["slo-alertas", "SLO e alertas"],
  ["recuperacao-desastre", "Recuperação de desastre"], ["descomissionamento", "Descomissionamento"], ["ciclo-aidlc", "Ciclo AI-DLC"],
  ["spec-codigo", "Do spec ao código"], ["agente-rag", "Agente com RAG"], ["lakehouse-medalhao", "Lakehouse medalhão"],
];
const codigoDe = (id) => {
  const src = readFileSync(new URL(`../../web/src/models/${id}.ts`, import.meta.url), "utf8");
  return src.slice(src.indexOf("code: `") + 7, src.lastIndexOf("`,\n};")).trim();
};

const b = await pw[eng].launch(process.env.PLAYWRIGHT_EXECUTABLE ? { executablePath: process.env.PLAYWRIGHT_EXECUTABLE } : {});
console.log(`== ${eng} ${b.version()}`);
const open = async (width = 1280) => {
  const ctx = await b.newContext({ viewport: { width, height: width < 500 ? 844 : 800 } });
  await ctx.addInitScript(() => localStorage.setItem("oute-draw-theme", "light"));
  const page = await ctx.newPage();
  page.on("pageerror", (e) => { falhas++; console.log("    erro na página:", e.message.slice(0, 160)); });
  return { ctx, page };
};
const shot = async (page, name) => { mkdirSync(dir, { recursive: true }); await page.screenshot({ path: join(dir, `${name}.png`) }); };
const abreDialogo = async (page) => {
  await page.goto(`${base}/`);
  await page.getByRole("button", { name: "Novo desenho" }).first().click();
  await page.locator("dialog[open]").waitFor();
};
const idDe = (page) => page.url().split("/scene/")[1]?.split(/[/?#]/)[0];
const elementos = async (ctx, id, ms = 15000) => {
  const fim = Date.now() + ms;
  let els = [];
  while (Date.now() < fim) {
    const j = await (await ctx.request.get(`${base}/api/scenes/${id}`)).json();
    els = (j.scene?.elements ?? j.elements ?? []).filter((e) => !e.isDeleted);
    if (els.length > 0) return els;
    await new Promise((r) => setTimeout(r, 400));
  }
  return els;
};

if (so.includes("1")) {
  console.log("-- 1. cada modelo por \"Novo desenho\"");
  for (const width of [1280, 390]) for (const [id, nome] of NOVE) {
    const { ctx, page } = await open(width);
    await abreDialogo(page);
    await page.getByRole("button", { name: new RegExp(`^${nome}`) }).click();
    await page.locator("canvas").first().waitFor({ timeout: 60000 });
    await page.waitForURL(/\/scene\//, { timeout: 60000 });
    const els = await elementos(ctx, idDe(page));
    const setas = els.filter((e) => e.type === "arrow").length;
    confere(els.length > 0 && setas > 0, `${width} px: "${nome}" desenha nós e setas`, `${els.length} elementos, ${setas} setas`);
    await page.keyboard.press("Shift+1"); // caber na tela
    await page.waitForTimeout(600);
    await shot(page, `05-editor-${id}-depois-${width}`);
    await ctx.close();
  }
}

if (so.includes("2")) {
  console.log("-- 2. os três ajustes de cor");
  for (const [id, nome] of NOVE) for (const [cor, rotulo] of [["pastel", "pastel"], ["forte", "forte"], ["contorno", "contorno"]]) {
    const { ctx, page } = await open(1280);
    await abreDialogo(page);
    await page.getByRole("button", { name: /Colar código/ }).click();
    const codigo = codigoDe(id).replace(/^estilo direcao: direita$/m, `estilo direcao: direita, cor: ${cor}`);
    confere(codigo.includes(`cor: ${cor}`), `${nome}: o código leva "cor: ${cor}"`);
    await page.locator("dialog[open] textarea").fill(codigo);
    await page.getByRole("button", { name: "Desenhar" }).click();
    await page.locator("canvas").first().waitFor({ timeout: 60000 });
    await page.waitForURL(/\/scene\//, { timeout: 60000 });
    const els = await elementos(ctx, idDe(page));
    confere(els.filter((e) => e.type === "arrow").length > 0, `${nome}, cor ${rotulo}: desenha`, `${els.length} elementos`);
    await page.keyboard.press("Shift+1");
    await page.waitForTimeout(600);
    await shot(page, `05-editor-${id}-${rotulo}-depois-1280`);
    await ctx.close();
  }
}

await b.close();
console.log(falhas ? `\n${falhas} falha(s)` : "\ntudo ok");
process.exit(falhas ? 1 : 0);
