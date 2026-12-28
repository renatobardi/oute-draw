// #385: a barra da apresentação, que ganhou dois botões, em larguras de 390 a 1280 px; e o fluxo de quem abre por link, que só tem o
// menu de contexto e a apresentação, no "Pode ver" e no "Pode editar". BROWSER escolhe o navegador.
import { CODIGO, doCodigo, elementos, espiar, pontos, zerar } from "./fluxo-lib.mjs";
import { api, base, engine, launch, log, open } from "./lib.mjs";

let falhas = 0;
const confere = (ok, texto, extra = "") => {
  if (!ok) falhas++;
  log(`${ok ? "ok" : "FALHA"}: [${engine}] ${texto}${extra !== "" ? ` (${extra})` : ""}`);
};
const browser = await launch();
const { ctx, page } = await open(browser, { width: 1280, theme: "claro" });
await espiar(ctx);
const els = await elementos(page, await doCodigo(page, "Larguras (teste)", CODIGO.ramo));
const [x1, y1] = [Math.min(...els.map((e) => e.x)) - 40, Math.min(...els.map((e) => e.y)) - 40];
const [w, h] = [Math.max(...els.map((e) => e.x + e.width)) + 40 - x1, Math.max(...els.map((e) => e.y + e.height)) + 40 - y1];
const frame = { id: "s1", type: "frame", x: x1, y: y1, width: w, height: h, name: "Um", version: 1, versionNonce: 1, strokeColor: "#78716c", opacity: 100, isDeleted: false };
const id = (await api(page, "POST", "/api/scenes", { title: "Larguras (teste)", elements: [frame, ...els.map((e) => ({ ...e, frameId: "s1" }))] })).body.id;
await page.goto(`${base}/scene/${id}`);
await page.waitForSelector(".engine-canvas canvas", { timeout: 30000 });
await page.waitForTimeout(2500);

// ------------------------------------------------------------ a barra da apresentação
for (const width of [1280, 1100, 1024, 900, 768, 390]) {
  await page.setViewportSize({ width, height: width < 500 ? 844 : 800 });
  await page.waitForTimeout(400);
  await page.getByRole("button", { name: "Menu", exact: true }).click();
  await page.getByRole("menuitem", { name: "Apresentar", exact: true }).click();
  await page.waitForTimeout(1200);
  const caixas = [];
  for (const nome of ["Laser", "Fluxo animado", "Pulso", "Sair · Esc", "Slide anterior", "Próximo slide"]) caixas.push([nome, await page.getByRole("button", { name: nome, exact: true }).boundingBox()]);
  const tela = await page.evaluate(() => [innerWidth, innerHeight]);
  const dentro = caixas.every(([, b]) => b && b.x >= 0 && b.y >= 0 && b.x + b.width <= tela[0] && b.y + b.height <= tela[1]);
  const cruza = caixas.flatMap(([n, a], i) => caixas.slice(i + 1).filter(([, b]) => a.x < b.x + b.width - 0.5 && b.x < a.x + a.width - 0.5 && a.y < b.y + b.height && b.y < a.y + a.height).map(([m]) => `${n}×${m}`));
  confere(dentro && !cruza.length, `${width}: os seis botões da apresentação estão na tela e não se cobrem`, `${cruza.join(" ")} ${caixas.slice(0, 4).map(([n, b]) => `${n} ${Math.round(b.x)}–${Math.round(b.x + b.width)}`).join(", ")}`);
  await page.getByRole("button", { name: "Sair · Esc" }).click();
  await page.waitForTimeout(600);
}

// ------------------------------------------------------------ quem abre por link
for (const mode of ["view", "edit"]) {
  const link = (await api(page, "POST", `/api/scenes/${id}/shares`, { mode })).body;
  for (const width of [1280, 390]) {
    const c = await browser.newContext({ viewport: { width, height: width < 500 ? 844 : 800 } });
    await espiar(c);
    const p = await c.newPage();
    const enviados = [];
    p.on("websocket", (ws) => ws.on("framesent", (f) => enviados.push(String(f.payload).slice(0, 100))));
    await p.goto(`${base}/s/${link.token}`);
    const entrar = p.getByRole("button", { name: /Entrar no desenho|Abrir|Continuar|Entrar/ });
    await Promise.race([p.waitForSelector(".engine-canvas canvas", { timeout: 30000 }), entrar.first().waitFor({ timeout: 30000 })]).catch(() => undefined);
    if (!(await p.locator(".engine-canvas canvas").count())) {
      const nome = p.getByRole("textbox").first();
      if (await nome.count()) await nome.fill("Visita");
      await entrar.first().click();
      await p.waitForSelector(".engine-canvas canvas", { timeout: 30000 });
    }
    await p.waitForTimeout(3000);
    const papel = await p.locator(".engine-canvas").boundingBox();
    // Longe das formas: o menu abre no papel vazio.
    await p.mouse.click(papel.x + papel.width / 2, papel.y + papel.height * 0.85, { button: "right" });
    const ligar = p.getByRole("menuitem", { name: "Ligar o fluxo animado", exact: true });
    await ligar.waitFor({ timeout: 5000 }).catch(() => undefined);
    if (!(await ligar.count())) {
      confere(false, `link ${mode} ${width}: o menu de contexto abre`);
      await c.close();
      continue;
    }
    await p.waitForTimeout(400);
    enviados.length = 0;
    await zerar(p);
    await ligar.click();
    await p.waitForTimeout(2500);
    confere((await pontos(p)).length > 20, `link ${mode} ${width}: ligar pelo menu de contexto anima`, `${(await pontos(p)).length} pontos`);
    confere(!enviados.some((m) => /"update"/.test(m)), `link ${mode} ${width}: nenhuma mudança do desenho é mandada`, enviados.join(" | "));
    await p.getByRole("button", { name: "Apresentar em tela cheia" }).click();
    await p.waitForTimeout(1200);
    await zerar(p);
    await p.waitForTimeout(1500);
    confere((await pontos(p)).length > 10, `link ${mode} ${width}: continua na apresentação`);
    await p.getByRole("button", { name: "Fluxo animado", exact: true }).click();
    await zerar(p);
    await p.waitForTimeout(500);
    confere((await pontos(p)).length === 0, `link ${mode} ${width}: o botão da apresentação desliga`);
    await c.close();
  }
}
await browser.close();
log(falhas ? `${falhas} falha(s)` : "tudo certo");
process.exit(falhas ? 1 : 0);
