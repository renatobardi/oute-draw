// #533: a página do link (`/s/{token}`). Em cada largura, com o link "pode ver" e o "pode editar", "Apresentar" num desenho
// sem slides mostra um aviso, e o aviso não pode cobrir o de somente leitura nem o zoom. O aviso é aberto e fechado só pelo
// teclado, e as teclas que mexeriam num desenho não mudam o que está salvo.
// Uso: DRAW_URL=… BROWSER=chromium node scripts/browser-check/link-so-leitura.mjs
import { api, base, engine, launch, log, open } from "./lib.mjs";

let falhas = 0;
const confere = (ok, texto, visto = "") => {
  if (!ok) falhas++;
  log(`${ok ? "ok" : "FALHA"}: ${texto}${ok || !visto ? "" : ` (${visto})`}`);
};

const forma = (id, extra) => ({ id, strokeColor: "#1e1e1e", backgroundColor: "transparent", fillStyle: "solid", strokeWidth: 2, strokeStyle: "solid", roughness: 0, opacity: 100, angle: 0, seed: 1, version: 1, versionNonce: 1, isDeleted: false, groupIds: [], frameId: null, locked: false, ...extra });
const caixa = (id, x) => forma(id, { type: "rectangle", x, y: 0, width: 160, height: 80, boundElements: [{ type: "arrow", id: "seta" }] });
/** Duas caixas e uma seta rotulada: o desenho das capturas da página do link (PR 524). */
const desenho = [
  caixa("a", 0),
  caixa("b", 400),
  forma("seta", { type: "arrow", x: 164, y: 40, width: 232, height: 0, points: [[0, 0], [232, 0]], startArrowhead: null, endArrowhead: "arrow", boundElements: [{ type: "text", id: "rotulo" }] }),
  forma("rotulo", { type: "text", x: 254, y: 27.5, width: 52, height: 25, text: "clique", originalText: "clique", fontSize: 20, fontFamily: 2, textAlign: "center", verticalAlign: "middle", containerId: "seta", lineHeight: 1.25 }),
];

const AVISO = "Este desenho não tem slides para apresentar.";
const cruza = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
const mostra = (r) => `x ${Math.round(r.x)}–${Math.round(r.x + r.width)}, y ${Math.round(r.y)}–${Math.round(r.y + r.height)}`;

/** A página do link aberta, com o canvas pronto. O convidado que pode editar diz o nome antes. */
async function abrir(page, token) {
  await page.goto(`${base}/s/${token}`);
  const nome = page.getByRole("textbox", { name: "Seu nome" });
  const zoom = page.getByRole("button", { name: "Aproximar" });
  await nome.or(zoom).first().waitFor({ timeout: 60_000 });
  if (await nome.isVisible()) {
    await nome.fill("Convidada");
    await page.getByRole("button", { name: "Entrar", exact: true }).click();
  }
  await zoom.waitFor({ timeout: 60_000 });
  await page.waitForTimeout(1500);
}

/** Tab até o controle com esse nome, e Enter. Falso se o Tab não chegar lá. */
async function peloTeclado(page, nome) {
  for (let i = 0; i < 60; i++) {
    if ((await page.evaluate(() => document.activeElement?.getAttribute("aria-label"))) === nome) {
      await page.keyboard.press("Enter");
      return true;
    }
    await page.keyboard.press("Tab");
  }
  return false;
}

const b = await launch();
const ana = await open(b, { width: 1280, theme: "claro" });
await ana.page.goto(base);
const criado = await api(ana.page, "POST", "/api/scenes", { title: "seta rotulada", elements: desenho });
confere(criado.status === 201, "o desenho é criado", JSON.stringify(criado));
const id = criado.body.id;
const salvo = async () => JSON.stringify((await api(ana.page, "GET", `/api/scenes/${id}`)).body.scene.elements);

for (const mode of ["view", "edit"]) {
  const { token } = (await api(ana.page, "POST", `/api/scenes/${id}/shares`, { mode })).body;
  for (const width of [390, 640, 768, 1024, 1100, 1280]) {
    log(`\n== ${engine}, ${width} px, link ${mode === "view" ? "pode ver" : "pode editar"}`);
    const { ctx, page } = await open(b, { width, theme: "claro" });
    await abrir(page, token);
    const antes = await salvo();
    confere(await peloTeclado(page, "Apresentar em tela cheia"), "Tab chega a Apresentar, e Enter o aciona");
    const aviso = page.getByRole("status").filter({ hasText: AVISO });
    await aviso.waitFor({ timeout: 10_000 });
    const a = await aviso.boundingBox();
    confere(a.x >= 0 && a.x + a.width <= width, "o aviso cabe na largura", mostra(a));
    const zoom = await page.getByRole("button", { name: "Aproximar" }).locator("xpath=ancestor::*[@data-fit-cover='bottom'][1]/*[1]").boundingBox();
    confere(!cruza(a, zoom), "o aviso não cobre o zoom", `aviso ${mostra(a)}; zoom ${mostra(zoom)}`);
    const leitura = page.getByText("Este link permite só visualizar.");
    if (mode === "view") {
      const l = await leitura.boundingBox();
      confere(!cruza(a, l), "o aviso não cobre o de somente leitura", `aviso ${mostra(a)}; somente leitura ${mostra(l)}`);
    } else confere((await leitura.count()) === 0, "quem pode editar não vê o aviso de somente leitura");
    confere(await peloTeclado(page, "Fechar aviso"), "Tab chega a Fechar aviso, e Enter o aciona");
    await aviso.waitFor({ state: "detached", timeout: 5000 }).then(() => confere(true, "o aviso fecha"), () => confere(false, "o aviso fecha"));
    for (const tecla of ["Delete", "Backspace", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Escape"]) await page.keyboard.press(tecla);
    await page.waitForTimeout(1500);
    confere((await salvo()) === antes, "Delete, Backspace, setas e Esc não mudam o desenho salvo");
    await ctx.close();
  }
}
await b.close();
log(`\n${falhas} falha(s)`);
process.exit(falhas ? 1 : 0);
