// #382: o diagrama de sequência no editor. Aplica um código de sequência pelo painel "Código do diagrama",
// renomeia um participante no desenho (duplo clique), arrasta um participante e confere o código lido de volta:
// o nome novo entra, a ordem das mensagens fica, mover não muda o código e "Aplicar" refaz o layout. Também
// guarda o editor no tema escuro e, a 1280 px, o `.drawio` exportado pelo menu.
// Uso: BROWSER=firefox|chromium|webkit DRAW_PR=<n> node sequencia.mjs
//  - DRAW_URL: app local em DRAW_AUTH_MODE=dev. Dados de teste só: o repositório é público.
//  - DRAW_DRAWIO=<arquivo>: onde guardar o `.drawio` exportado.
import { readFileSync } from "node:fs";

import { api, base, engine, launch, log, open, shot, widths } from "./lib.mjs";

const PR = Number(process.env.DRAW_PR ?? 0);
const source = `sequencia
pessoa "Pessoa" [icone: usuario]
api "API" [icone: servidor]
pessoa > api : POST /pedido
api > api : valida
api --> pessoa : 201`;
const messages = source.split("\n").slice(3);

let falhas = 0;
const confere = (ok, texto, extra = "") => {
  if (!ok) falhas++;
  log(`${ok ? "ok" : "FALHA"}: ${texto}${extra ? ` (${extra})` : ""}`);
};

/** Espera o desenho salvo parar de mudar e devolve os elementos vivos. */
const salvo = async (page, id) => {
  let last = "";
  let igual = 0;
  let list = [];
  for (let i = 0; i < 40 && igual < 4; i++) {
    list = (await api(page, "GET", `/api/scenes/${id}`)).body.scene?.elements ?? [];
    const now = JSON.stringify(list.map((e) => [e.id, e.x, e.y, e.version]));
    igual = list.length && now === last ? igual + 1 : 0;
    last = now;
    await page.waitForTimeout(500);
  }
  return list.filter((e) => !e.isDeleted);
};

const abrir = async (page, id) => {
  await page.goto(`${base}/scene/${id}`);
  await page.locator("canvas").first().waitFor();
  await page.waitForTimeout(1500);
};

const campo = (page) => page.getByRole("textbox", { name: "Código do diagrama" });
const painel = async (page, width) => {
  if (width >= 1024) await page.getByRole("button", { name: "Código do diagrama" }).click();
  else {
    await page.getByRole("button", { name: /menu/i }).last().click();
    await page.getByRole("menuitem", { name: "Código do diagrama" }).click();
  }
  await campo(page).waitFor();
  await page.waitForTimeout(600);
};
const fecharPainel = async (page) => {
  await page.locator("aside[data-panel]").getByRole("button", { name: "Fechar painel" }).first().click();
  await page.waitForTimeout(400);
};

/** Onde o ponto do desenho cai na tela: um desenho que cabe abre sem zoom, no meio do canvas (a 390 px ele começa abaixo das abas). */
const naTela = async (page, list, [x, y]) => {
  const c = await page.locator("canvas").first().boundingBox();
  const xs = list.flatMap((e) => (e.points ? e.points.map((p) => e.x + p[0]) : [e.x, e.x + e.width]));
  const ys = list.flatMap((e) => (e.points ? e.points.map((p) => e.y + p[1]) : [e.y, e.y + e.height]));
  const [cx, cy] = [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
  return [c.x + c.width / 2 + x - cx, c.y + c.height / 2 + y - cy];
};

const b = await launch();
for (const width of widths) {
  const { ctx, page } = await open(b, { width, theme: "claro" });
  const erros = [];
  page.on("pageerror", (e) => erros.push(e.message.slice(0, 160)));
  const id = (await api(page, "POST", "/api/scenes", { title: "Sequência de teste", elements: [] })).body.id;
  await abrir(page, id);

  // 1. Aplicar o código pelo painel.
  await painel(page, width);
  await campo(page).fill(source);
  await page.getByRole("button", { name: "Aplicar" }).click();
  let list = await salvo(page, id);
  const node = (nid) => list.find((e) => e.id === `dsl-n-${nid}`);
  confere(!!node("pessoa") && !!node("api"), `${width} px: os dois participantes estão no desenho salvo`, `${list.length} elementos`);
  confere(list.filter((e) => e.type === "arrow").length === 3, `${width} px: três mensagens`, `${list.filter((e) => e.type === "arrow").length}`);
  confere((await campo(page).inputValue()) === source, `${width} px: o código do painel é o aplicado`);
  await shot(page, PR, `05-editor-sequencia-aplicada-${engine}-${width}`);
  await fecharPainel(page);

  // 2. Renomear um participante no desenho.
  await abrir(page, id);
  const nome = list.find((e) => e.id === "dsl-n-api-label");
  await page.mouse.dblclick(...(await naTela(page, list, [nome.x + nome.width / 2, nome.y + nome.height / 2])));
  await page.waitForTimeout(500);
  await page.keyboard.press("Control+a");
  await page.keyboard.type("Loja");
  await page.keyboard.press("Escape");
  await page.waitForTimeout(500);
  list = await salvo(page, id);
  const novo = list.find((e) => e.id === "dsl-n-api-label");
  confere(novo?.text === "Loja", `${width} px: o nome no desenho salvo é o digitado`, JSON.stringify(novo?.text));
  await abrir(page, id);
  await painel(page, width);
  let lido = await campo(page).inputValue();
  log(`    código lido depois de renomear:\n${lido.split("\n").map((l) => `      ${l}`).join("\n")}`);
  confere(lido.startsWith("sequencia\n"), `${width} px: o código continua em modo de sequência`);
  confere(/^api "Loja" /m.test(lido), `${width} px: o participante tem o nome novo no código`);
  confere(lido.split("\n").filter((l) => />/.test(l)).join("\n") === messages.join("\n"), `${width} px: as mensagens e a ordem se mantêm`);
  await shot(page, PR, `05-editor-sequencia-renomeada-${engine}-${width}`);
  await fecharPainel(page);

  // 3. Mover um participante: o código não muda.
  await abrir(page, id);
  const antes = node("api");
  // Pelo canto de cima do quadrado, fora do ícone e do nome.
  const de = await naTela(page, list, [antes.x + 8, antes.y + 8]);
  await page.mouse.move(...de);
  await page.mouse.down();
  await page.mouse.move(de[0] - 10, de[1] - 40, { steps: 8 });
  await page.mouse.move(de[0] - 20, de[1] - 80, { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(800);
  list = await salvo(page, id);
  const depois = node("api");
  const [dx, dy] = [depois.x - antes.x, depois.y - antes.y];
  confere(Math.hypot(dx, dy) > 40, `${width} px: o participante andou`, `${dx.toFixed(0)},${dy.toFixed(0)} px`);
  const textoDepois = list.find((e) => e.id === "dsl-n-api-label");
  confere(Math.abs(textoDepois.x - nome.x - dx) < 20 && Math.abs(textoDepois.y - nome.y - dy) < 2, `${width} px: o nome foi junto`);
  await shot(page, PR, `05-editor-sequencia-movida-${engine}-${width}`);
  await painel(page, width);
  const lidoMovido = await campo(page).inputValue();
  confere(lidoMovido === lido, `${width} px: mover não muda o código`, lidoMovido === lido ? "" : JSON.stringify(lidoMovido));

  // 4. "Aplicar" refaz o layout: o participante volta à coluna.
  await page.getByRole("button", { name: "Aplicar" }).click();
  await page.waitForTimeout(1500);
  list = await salvo(page, id);
  confere(node("api").y === node("pessoa").y, `${width} px: "Aplicar" devolve o participante à linha do topo`, `y ${node("api").y} e ${node("pessoa").y}`);
  confere((await campo(page).inputValue()) === lido, `${width} px: o código depois de "Aplicar" é o mesmo`);
  confere(erros.length === 0, `${width} px: nenhum erro na página`, erros.join(" | "));
  await fecharPainel(page);
  await ctx.close();

  // 5. Tema escuro (o desenho como o "Aplicar" o deixou).
  const dark = await open(b, { width, theme: "escuro" });
  await abrir(dark.page, id);
  await shot(dark.page, PR, `05-editor-sequencia-escuro-${engine}-${width}`);

  // 6. Exportar para o draw.io, pelo menu.
  if (width >= 1024 && process.env.DRAW_DRAWIO) {
    await dark.page.getByRole("button", { name: /menu/i }).last().click();
    await dark.page.getByRole("menuitem", { name: "Outros formatos…" }).click();
    const download = dark.page.waitForEvent("download");
    const dialog = dark.page.getByRole("dialog");
    await dialog.getByText("draw.io").first().click();
    const confirmar = dialog.getByRole("button", { name: /^(Exportar|Baixar)/ });
    if (await confirmar.count()) await confirmar.first().click();
    await (await download).saveAs(process.env.DRAW_DRAWIO);
    const xml = readFileSync(process.env.DRAW_DRAWIO, "utf8");
    confere(xml.includes("Loja") && xml.includes("POST /pedido"), `o .drawio exportado tem o participante e a mensagem`, `${xml.length} bytes`);
  }
  await dark.ctx.close();
}
await b.close();
log(falhas ? `${falhas} falha(s)` : "tudo ok");
process.exit(falhas ? 1 : 0);
