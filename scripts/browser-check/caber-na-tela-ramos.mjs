// #202 item 5 (achados do #194): o que o PR #201 deixou sem exercício. Dois blocos, nos dois temas:
//  A) "Caber na tela" pelo atalho `Shift 1` nos ramos que só tinham sido lidos no código: folha fechada, chamada de voz,
//     larguras de 391 a 760 px (com a folha aberta e fechada) e painel Propriedades à esquerda com um nó selecionado.
//     Cada ramo confere por pixel (mesmas regras do caber-na-tela.mjs) que os 3 nós aparecem inteiros, dentro do canvas e
//     fora da barra, do dock, da folha e da faixa da chamada.
//  B) As ações do dock de zoom e a Biblioteca: Afastar, Aproximar, 100 %, Desfazer, Refazer, Biblioteca (abrir e fechar).
// Uso: node caber-na-tela-ramos.mjs   (variáveis: DRAW_URL, DRAW_PR, DRAW_SHOTS, DRAW_TEMAS = claro,escuro)
import { api, base, launch, log, open, shot, themes as todosTemas } from "./lib.mjs";
import { covers, elements, H, nodes, W } from "./caber-lib.mjs";

const PR = Number(process.env.DRAW_PR ?? 0);
const themes = process.env.DRAW_TEMAS ? process.env.DRAW_TEMAS.split(",") : todosTemas;
const b = await launch();
// Microfone falso: o Firefox do Playwright não tem dispositivo, e a chamada pede o microfone ao entrar. Cada caso de chamada
// usa um Firefox só dele, fechado no fim: com a captura falsa ligada o navegador fica pesado e travava os casos seguintes.
const comMicrofone = () => launch({ firefoxUserPrefs: { "media.navigator.streams.fake": true, "media.navigator.permission.disabled": true } });
let falhas = 0;
const confere = (ok, msg) => {
  if (!ok) falhas++;
  log(`${ok ? "ok" : "FALHA"} ${msg}`);
};

const zoomDe = async (page) => Number.parseInt((await page.getByRole("button", { name: /^\d+%$/ }).textContent()).trim(), 10);

/** Faixa da chamada (fora do canvas, por cima dele): a caixa que une os botões dela, e uma função que a esconde para a leitura por cor. */
const faixaChamada = (page) =>
  page.evaluate(() => {
    const raiz = document.querySelector("[class*='z-[31]'].pointer-events-none");
    const botoes = raiz ? [...raiz.querySelectorAll("button")].map((e) => e.getBoundingClientRect()).filter((c) => c.width && c.height) : [];
    if (!botoes.length) return null;
    return { left: Math.min(...botoes.map((c) => c.left)), top: Math.min(...botoes.map((c) => c.top)), right: Math.max(...botoes.map((c) => c.right)), bottom: Math.max(...botoes.map((c) => c.bottom)) };
  });

/** Mede os 3 nós e devolve se estão inteiros, dentro do canvas e livres de qualquer cobertura (inclui a faixa da chamada). */
async function medir(page, extra = []) {
  const zoom = (await zoomDe(page)) / 100;
  const { out, canvas } = await covers(page);
  // As caixas já foram lidas: some o que é desenhado por cima do canvas (barra, painéis, seleção, faixa da chamada) para a leitura
  // por cor ver só os nós, que ficam no canvas `static`. Sem isso, as bolinhas do painel e os cantos da seleção contam como nós.
  await page.evaluate(() => {
    document.querySelectorAll("[data-fit-cover], [class*='z-[31]'].pointer-events-none").forEach((e) => (e.style.visibility = "hidden"));
    const i = document.querySelector("canvas.interactive");
    if (i) i.style.visibility = "hidden";
  });
  const png = await page.screenshot();
  const { faixas, topo, fundo } = await nodes(page, png);
  const inteiros = faixas.length === 3 && Math.abs(fundo - topo + 1 - H * zoom) <= 3 + zoom * 2 && faixas.every(([a, e]) => Math.abs(e - a + 1 - W * zoom) <= 3 + zoom * 2);
  const dentro = faixas.length > 0 && faixas[0][0] >= canvas.left + 8 && faixas.at(-1)[1] <= canvas.right - 8 && topo >= canvas.top + 8 && fundo <= canvas.bottom - 8;
  const box = faixas.length ? { left: faixas[0][0], right: faixas.at(-1)[1], top: topo, bottom: fundo } : null;
  const todas = [...out, ...extra];
  const cruza = box ? todas.filter((o) => o.left <= box.right && o.right >= box.left && o.top <= box.bottom && o.bottom >= box.top) : todas;
  return { zoom, faixas, inteiros, dentro, cruza, box };
}

/** Abre o desenho de teste e espera o editor. */
async function abrir(width, theme, navegador = b) {
  const { ctx, page } = await open(navegador, { width, theme });
  page.setDefaultTimeout(10000);
  const id = (await api(page, "POST", "/api/scenes", { title: "Ramos", elements })).body.id;
  await page.goto(`${base}/scene/${id}`);
  await page.getByRole("button", { name: "Caber na tela" }).waitFor();
  await page.waitForTimeout(1200);
  return { ctx, page, id };
}

/** Tira o desenho do lugar: rola o canvas (roda sem Ctrl, numa faixa livre da borda direita) e aproxima com o atalho do editor.
 *  Não usa Ctrl + roda: o Firefox o toma como zoom da página, que fica gravado para o site e estraga os casos seguintes. */
async function bagunçar(page, width) {
  await page.mouse.move(width - 12, 300);
  await page.mouse.wheel(300, 200);
  await page.mouse.click(width - 12, 300);
  await page.keyboard.press("Control+Equal");
  await page.waitForTimeout(500);
}

async function atalho(page) {
  await page.mouse.click(page.viewportSize().width - 24, 140); // foco no canvas
  await page.keyboard.press("Escape");
  await page.keyboard.press("Shift+Digit1");
  await page.waitForTimeout(1200);
}

for (const theme of themes) {
  // ---------------------------------------------------------------- A) os ramos do Shift 1
  const so = process.env.DRAW_SO ? new RegExp(process.env.DRAW_SO) : null; // para depurar: só os casos cujo nome casa
  const casos = [
    { nome: "folha-fechada", width: 390 },
    { nome: "folha-fechada", width: 1280 },
    ...[391, 500, 600, 760].flatMap((width) => [{ nome: "folha-fechada", width }, { nome: "folha-aberta", width }]),
    { nome: "folha-aberta", width: 761 },
    { nome: "chamada", width: 390 },
    { nome: "chamada", width: 1280 },
    { nome: "propriedades", width: 1280 },
    { nome: "propriedades", width: 390 }, // a 390 px o painel é folha embaixo (#205)
  ];
  for (const c of casos.filter((x) => !so || so.test(`${x.nome}-${x.width}`))) {
    const tag = `${theme}-${c.nome}-${c.width}`;
    const proprio = c.nome === "chamada" ? await comMicrofone() : null;
    const { ctx, page, id } = await abrir(c.width, theme, proprio ?? b);
    try {
      let extra = [];
      if (c.nome === "folha-aberta") {
        await page.getByRole("button", { name: "Biblioteca" }).click();
        await page.waitForTimeout(600);
      }
      if (c.nome === "chamada") {
        await page.getByRole("button", { name: /Chamada de voz|Entrar na chamada/ }).first().click().catch(async () => {
          await page.getByRole("button", { name: "Menu" }).click();
          await page.getByRole("menuitem", { name: "Entrar na chamada" }).click();
        });
        await page.getByRole("dialog").getByRole("button", { name: "Entrar na chamada" }).click(); // o aviso do endereço IP (#298)
        await page.getByRole("button", { name: /Sair da chamada/ }).first().waitFor({ timeout: 8000 });
        await page.waitForTimeout(800);
      }
      const z0 = await zoomDe(page);
      await bagunçar(page, c.width);
      const z1 = await zoomDe(page);
      if (c.nome === "propriedades") {
        // Seleciona tudo depois de mexer no zoom (o clique do `bagunçar` limpa a seleção) e aperta o atalho sem clicar nem dar Esc: o painel segue aberto.
        await page.keyboard.press("Control+a");
        await page.getByRole("complementary", { name: "Propriedades do elemento" }).waitFor({ timeout: 4000 });
        await page.waitForTimeout(400);
        await page.keyboard.press("Shift+Digit1");
        await page.waitForTimeout(1200);
        confere(await page.getByRole("complementary", { name: "Propriedades do elemento" }).isVisible(), `A ${tag}: o painel Propriedades segue aberto na hora de medir`);
      } else await atalho(page);
      log(`  ${c.nome}-${c.width}: zoom ${z0}% → ${z1}% (rolar e Ctrl+=) → ${await zoomDe(page)}% (Shift 1)`);
      if (c.nome === "chamada") {
        const f = await faixaChamada(page);
        if (f) extra = [{ ...f, nome: "faixa-da-chamada", lado: "chamada" }];
        log(`  ${tag}: faixa da chamada ${f ? JSON.stringify(f) : "não achada"}`);
        confere(f !== null, `A ${tag}: a faixa da chamada foi achada`);
        await shot(page, PR, `05-editor-${theme}-caber-na-tela-chamada-depois-${c.width}`);
      }
      if (c.nome !== "chamada") await shot(page, PR, `05-editor-${theme}-caber-na-tela-${c.nome}-depois-${c.width}`); // antes de `medir`, que esconde as coberturas
      const m = await medir(page, extra);
      const bom = m.inteiros && m.dentro && m.cruza.length === 0;
      // Achado conhecido: conta como ocorrência, não como falha do script (a issue acompanha); se passar, o script avisa.
      if (c.achado) log(`${bom ? "PASSOU (feche a issue #" + c.achado + ")" : "ACHADO #" + c.achado} A ${tag}: zoom ${m.zoom * 100}%; nós ${m.faixas.length}`);
      else confere(bom, `A ${tag}: zoom ${m.zoom * 100}%; nós ${m.faixas.length} (larguras ${m.faixas.map(([a, e]) => e - a + 1).join("/")}); caixa ${m.box ? JSON.stringify(m.box) : "—"}; cobertos por ${m.cruza.map((o) => o.nome).join(",") || "nada"}`);
    } catch (e) {
      confere(false, `A ${tag}: ${e.message.split("\n")[0]}`);
    }
    await ctx.request.delete(`${base}/api/scenes/${id}`).catch(() => undefined);
    await ctx.close();
    await proprio?.close();
  }

  if (so) continue;
  // ---------------------------------------------------------------- B) as ações do dock e a Biblioteca
  for (const width of [1280, 390]) {
    const tag = `${theme}-${width}`;
    const { ctx, page, id } = await abrir(width, theme);
    let passo = "abrir";
    try {
      const z0 = await zoomDe(page);
      await page.getByRole("button", { name: "Afastar" }).click();
      await page.waitForTimeout(300);
      const zAfastar = await zoomDe(page);
      confere(zAfastar < z0, `B ${tag}: Afastar: ${z0}% → ${zAfastar}%`);
      await shot(page, PR, `05-editor-${theme}-dock-afastar-depois-${width}`);
      passo = "aproximar";
      await page.getByRole("button", { name: "Aproximar" }).click();
      await page.getByRole("button", { name: "Aproximar" }).click();
      await page.waitForTimeout(300);
      const zAproximar = await zoomDe(page);
      confere(zAproximar > zAfastar, `B ${tag}: Aproximar (2 cliques): ${zAfastar}% → ${zAproximar}%`);
      passo = "zoom 100%";
      await page.getByRole("button", { name: "Zoom 100%" }).or(page.getByTitle("Zoom 100%")).click();
      await page.waitForTimeout(300);
      confere((await zoomDe(page)) === 100, `B ${tag}: o botão do valor volta a 100% (estava em ${zAproximar}%)`);

      passo = "apagar";
      // Desfazer e Refazer: apaga um nó (Delete) e volta atrás.
      await page.getByRole("button", { name: "Caber na tela" }).click();
      await page.waitForTimeout(900);
      const antes = (await nodes(page, await page.screenshot())).faixas.length;
      await page.mouse.click(width - 24, 140);
      await page.keyboard.press("Control+a");
      await page.keyboard.press("Delete");
      await page.waitForTimeout(600);
      const apagado = (await nodes(page, await page.screenshot())).faixas.length;
      passo = "desfazer";
      await page.getByRole("button", { name: "Desfazer" }).click();
      await page.mouse.click(width - 24, 140); // sem a seleção de volta: os cantos dela são de cor viva
      await page.waitForTimeout(600);
      const desfeito = (await nodes(page, await page.screenshot())).faixas.length;
      await shot(page, PR, `05-editor-${theme}-dock-desfazer-depois-${width}`);
      passo = "refazer";
      await page.getByRole("button", { name: "Refazer" }).click();
      await page.mouse.click(width - 24, 140);
      await page.waitForTimeout(600);
      const refeito = (await nodes(page, await page.screenshot())).faixas.length;
      confere(antes === 3 && apagado === 0 && desfeito === 3 && refeito === 0, `B ${tag}: nós à vista: antes ${antes}, depois de apagar ${apagado}, Desfazer ${desfeito}, Refazer ${refeito}`);
      passo = "desfazer de novo";
      await page.getByRole("button", { name: "Desfazer" }).click(); // deixa os 3 nós para a Biblioteca
      // O Desfazer devolve a seleção; a 390 px o painel Propriedades é folha embaixo (#205) e cobre a barra: tira a seleção.
      await page.mouse.click(width - 24, 140);
      await page.waitForTimeout(300);

      // Biblioteca: abre a folha com o painel e fecha com o mesmo botão.
      passo = "abrir a Biblioteca";
      await page.getByRole("button", { name: "Biblioteca" }).click();
      await page.waitForTimeout(700);
      const aberta = await page.locator("aside[data-panel]").count();
      await shot(page, PR, `05-editor-${theme}-dock-biblioteca-depois-${width}`);
      const biblioteca = await page.getByRole("button", { name: "Biblioteca" }).getAttribute("aria-pressed");
      passo = "fechar a Biblioteca";
      // A 390 px a folha cobre a barra: ela fecha pelo botão do próprio painel; a 1280 px, pelo mesmo botão da barra.
      if (width < 761) await page.getByRole("button", { name: "Fechar painel" }).click();
      else await page.getByRole("button", { name: "Biblioteca" }).click();
      await page.waitForTimeout(500);
      const fechada = await page.locator("aside[data-panel]").count();
      confere(aberta === 1 && biblioteca === "true" && fechada === 0, `B ${tag}: Biblioteca: abre o painel (${aberta}, aria-pressed ${biblioteca}) e fecha (${fechada})`);
    } catch (e) {
      confere(false, `B ${tag}: no passo "${passo}": ${e.message.split("\n").slice(0, 6).join(" | ")}`);
    }
    await ctx.request.delete(`${base}/api/scenes/${id}`).catch(() => undefined);
    await ctx.close();
  }
}
await b.close();
log(falhas ? `${falhas} FALHA(S)` : "todas as conferências ok");
process.exit(falhas ? 1 : 0);
