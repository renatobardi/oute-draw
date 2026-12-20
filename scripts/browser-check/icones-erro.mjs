// #174 (restos do #166): exercita no Firefox os três ramos de erro do download da figura de um ícone do time.
//   1. inserir da Biblioteca: aviso "Não foi possível baixar esse ícone." (Editor.tsx, insertIcon)
//   2. painel Código com ícone do time: "Não foi possível montar o desenho com este código." (CodePanel.tsx, apply)
//   3. trocar o estilo de um nó sem a figura no arquivo: repinta mesmo assim (Editor.tsx, changeStyle)
// O download falha porque o script aborta `GET /api/icons/*/png`; o resto do app responde normalmente.
// Precisa do app local com 200 ícones `time-000`..`time-199` (modo dev) e de DRAW_URL. Uso: node icones-erro.mjs
import { execSync } from "node:child_process";
import { api, base, launch, log, open, shot, themes, widths } from "./lib.mjs";

const PR = Number(process.env.DRAW_PR ?? 0);
const pngURL = /\/api\/icons\/[^/]+\/png$/;
const fail = (m) => {
  log("FALHOU:", m);
  process.exitCode = 1;
};
const expect = (cond, m) => {
  log(cond ? "ok   " : "FALHA", m);
  if (!cond) fail(m);
};

// O log diz em que commit rodou e se a árvore estava limpa (um commit só de log não muda o código).
const head = execSync("git rev-parse --short HEAD", { encoding: "utf8" }).trim();
const sujo = execSync("git status --porcelain -- web internal scripts/browser-check/icones-erro.mjs", { encoding: "utf8" }).trim() !== "";
log(`commit: ${head}${sujo ? " (com alterações não commitadas)" : " (árvore limpa)"}`);

const b = await launch();

/** Cria um desenho vazio e devolve o id. */
async function novoDesenho(page, title, elements = []) {
  const r = await api(page, "POST", "/api/scenes", { title, elements });
  return r.body.id;
}

/** Insere `slug` pela Biblioteca (com rede), espera salvar e cria outro desenho igual, mas sem `fileId` no nó do ícone do time: o caso em que o `changeStyle` precisa baixar a figura. */
async function desenhoSemFigura(page, slug) {
  const id = await novoDesenho(page, "Sem figura no arquivo");
  await page.goto(`${base}/scene/${id}`);
  // Um diagrama de código (o painel "Estilo do diagrama" só existe com ele) e, ao lado, o ícone da Biblioteca.
  await abrirCodigo(page);
  await page.getByRole("textbox", { name: "Código do diagrama" }).fill('a "Gateway" [icone: servidor]\nb "Banco" [icone: banco]\na > b : SQL');
  await page.getByRole("button", { name: "Aplicar" }).click();
  await esperaElementos(page, id, (e) => e.customData?.dsl?.icon === "banco");
  // A 390 px o painel é uma folha embaixo e cobre o botão da Biblioteca: fecha antes.
  const fechar = page.locator("aside[data-panel]").getByRole("button", { name: "Fechar painel" });
  if (await fechar.count()) await fechar.first().click();
  await page.getByRole("button", { name: "Biblioteca" }).click();
  await page.getByPlaceholder("Buscar formas e ícones").fill(slug);
  await page.getByTitle(`Inserir ${slug}`).click();
  await esperaElementos(page, id, (e) => e.customData?.icon === `team:${slug}`);
  const got = await api(page, "GET", `/api/scenes/${id}`);
  let comFigura = 0;
  const elements = got.body.scene.elements.map((el) => {
    if (el.customData?.icon === `team:${slug}` && typeof el.fileId === "string") {
      comFigura++;
      const { fileId, ...rest } = el;
      return rest;
    }
    return el;
  });
  expect(comFigura > 0, `o desenho de origem tinha ${comFigura} nó(s) de ícone do time com figura no arquivo`);
  return novoDesenho(page, "Sem figura no arquivo (cópia)", elements);
}

/** Espera o desenho salvo ter elementos que casam com `quer` (o editor salva depois de uns segundos). */
async function esperaElementos(page, id, quer) {
  for (let i = 0; i < 20; i++) {
    const r = await api(page, "GET", `/api/scenes/${id}`);
    const n = r.body.scene.elements.filter((e) => !e.isDeleted && quer(e)).length;
    if (n > 0) return n;
    await page.waitForTimeout(750);
  }
  return 0;
}

/** Os textos dos avisos soltos na tela (a faixa "Toast" do app e a do motor de canvas). */
async function avisosDoApp(page) {
  return page.evaluate(() => [...document.querySelectorAll("[role=status],[role=alert],.Toast,.toast")].map((e) => e.textContent.trim()).filter(Boolean));
}

async function abrirCodigo(page) {
  const direto = page.getByRole("button", { name: "Código do diagrama" });
  if (await direto.isVisible()) return direto.click();
  await page.getByRole("button", { name: "Menu" }).click();
  await page.getByRole("menuitem", { name: "Código do diagrama" }).click();
}

for (const theme of themes) {
  for (const width of widths) {
    const tag = `${theme}-${width}`;
    log(`\n== ${tag}`);
    const { ctx, page } = await open(b, { width, theme });
    let falhando = false;
    const pedidos = { feitos: 0, abortados: 0 };
    await page.route(pngURL, (route) => {
      pedidos.feitos++;
      if (falhando) {
        pedidos.abortados++;
        return route.abort();
      }
      return route.continue();
    });

    // 1. inserir da Biblioteca
    const id1 = await novoDesenho(page, "Inserir ícone");
    await page.goto(`${base}/scene/${id1}`);
    await page.getByRole("button", { name: "Biblioteca" }).click();
    await page.getByPlaceholder("Buscar formas e ícones").fill("time-01");
    await page.getByTitle("Inserir time-012").waitFor();
    await page.waitForTimeout(800);
    falhando = true;
    const antes = pedidos.abortados;
    await page.getByTitle("Inserir time-012").click();
    const aviso = page.getByText("Não foi possível baixar esse ícone.");
    await aviso.waitFor({ timeout: 8000 });
    expect(pedidos.abortados > antes, `${tag} inserir: o pedido de PNG foi abortado (${pedidos.abortados - antes})`);
    expect(await aviso.isVisible(), `${tag} inserir: o aviso "Não foi possível baixar esse ícone." aparece`);
    // `isVisible` não vê o que cobre o aviso: confere o que está sob o centro dele.
    const aVista = await aviso.first().evaluate((el) => {
      const r = el.getBoundingClientRect();
      const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
      return !!top && (el.contains(top) || top.contains(el));
    });
    expect(aVista, `${tag} inserir: o aviso está à vista (nada o cobre)`);
    await shot(page, PR, `05-editor-biblioteca-${theme}-icone-erro-inserir-${width}`);
    // Retentativa: com a rede de volta, o mesmo clique insere o ícone.
    falhando = false;
    await page.getByTitle("Inserir time-012").click();
    const nos = await esperaElementos(page, id1, (e) => e.customData?.icon === "team:time-012");
    expect(nos >= 1, `${tag} inserir: depois do erro, nova tentativa com rede insere o ícone (${nos} elemento(s) com team:time-012)`);

    // 2. painel Código
    const id2 = await novoDesenho(page, "Código com ícone");
    await page.goto(`${base}/scene/${id2}`);
    await page.getByRole("button", { name: "Biblioteca" }).waitFor();
    await abrirCodigo(page);
    const area = page.getByRole("textbox", { name: "Código do diagrama" });
    await area.fill(`a "Gateway" [icone: time-021]\nb "Fila" [icone: time-022]\na > b : evento`);
    falhando = true;
    await page.getByRole("button", { name: "Aplicar" }).click();
    const msg = page.getByText("Não foi possível montar o desenho com este código.");
    await msg.waitFor({ timeout: 8000 });
    expect(await msg.isVisible(), `${tag} código: a mensagem "Não foi possível montar o desenho com este código." aparece`);
    await shot(page, PR, `05-editor-codigo-${theme}-icone-erro-${width}`);
    falhando = false;
    await page.getByRole("button", { name: "Aplicar" }).click();
    await msg.waitFor({ state: "detached", timeout: 8000 });
    await esperaElementos(page, id2, (e) => e.customData?.dsl?.icon === "team:time-022");
    const s2 = await api(page, "GET", `/api/scenes/${id2}`);
    const icones = new Set(s2.body.scene.elements.filter((e) => !e.isDeleted && e.customData?.dsl?.icon).map((e) => e.customData.dsl.icon));
    expect(icones.has("team:time-021") && icones.has("team:time-022"), `${tag} código: com a rede de volta, "Aplicar" desenha os dois ícones (${[...icones].join(", ")})`);

    // 3. trocar o estilo sem a figura no arquivo
    const id3 = await desenhoSemFigura(page, "time-031");
    await page.goto(`${base}/scene/${id3}`);
    await page.getByRole("button", { name: "Biblioteca" }).waitFor();
    await page.waitForTimeout(3500);
    const avisoAntes = await avisosDoApp(page);
    if (await page.getByRole("button", { name: "Estilo do diagrama" }).isVisible()) await page.getByRole("button", { name: "Estilo do diagrama" }).click();
    await shot(page, PR, `05-editor-estilo-${theme}-download-falho-antes-${width}`);
    falhando = true;
    const abortAntes = pedidos.abortados;
    await page.getByRole("radio", { name: "Contorno" }).click();
    await page.waitForTimeout(4000);
    expect(pedidos.abortados > abortAntes, `${tag} estilo: o download da figura foi tentado e abortado (${pedidos.abortados - abortAntes})`);
    const marcado = await page.getByRole("radio", { name: "Contorno" }).getAttribute("aria-checked");
    expect(marcado === "true", `${tag} estilo: "Contorno" ficou marcado (aria-checked=${marcado}): o desenho foi repintado`);
    const avisoDepois = await avisosDoApp(page);
    expect(!avisoDepois.some((t) => /baixar esse ícone|montar o desenho/.test(t)), `${tag} estilo: o app não mostra aviso de erro de download (repinta mesmo assim)`);
    // #192: sem a figura baixada o nó não ganha arquivo vazio, então nada tenta enviá-lo ("empty file").
    expect(!avisoDepois.some((t) => /enviar a imagem|empty file/.test(t)), `${tag} estilo: nenhum aviso "Não foi possível enviar a imagem" (${JSON.stringify(avisoDepois)})`);
    log(`${tag} estilo: avisos na tela antes do clique: ${JSON.stringify(avisoAntes)}; depois: ${JSON.stringify(avisoDepois)}`);
    await shot(page, PR, `05-editor-estilo-${theme}-download-falho-depois-${width}`);
    await ctx.close();
  }
}
await b.close();
