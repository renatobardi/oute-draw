// #385: o fluxo animado no app, a 1280 e a 390 px. Confere, pelo que a camada pinta: a ordem das setas num ramo, num ciclo, numa
// sequência e numa raia; o pulso por três níveis ou mais, que termina, também num ciclo; que ligar não grava o desenho, não entra no
// desfazer nem manda mensagem ao vivo a quem está junto; que com movimento reduzido e com a aba oculta nada se move; a
// apresentação (ligar, desligar, pulso no clique); a janela "Exportar imagem" (SVG animado, teclado, como fecha) e a "Compartilhar".
// Uso: DRAW_PR=<n> [BROWSER=…] node fluxo-animado.mjs [largura] [claro|escuro]. `DRAW_FASE=antes` contra um app da `main` só guarda
// as capturas (com DRAW_MENU=x,y, o que a rodada de depois escreve, também a do menu de contexto). DRAW_SAIDA: pasta dos arquivos exportados.
import { mkdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { CODIGO as DEITADO, doCodigo, elementos, espiar, ordemVista, PASSOS, pontos, zerar } from "./fluxo-lib.mjs";
import { api, base, engine, launch, log, open, shot } from "./lib.mjs";
import { esperarSalvo } from "./salvo.mjs";

const PR = Number(process.env.DRAW_PR ?? 0);
const FASE = process.env.DRAW_FASE ?? "depois";
const width = Number(process.argv[2] ?? 1280);
const theme = process.argv[3] ?? "claro";
// Em pé na tela estreita: deitado, o ramo cairia a 10% de zoom, com nós de 4 px de altura.
const CODIGO = { ...DEITADO, ...(width < 500 ? { ramo: `estilo direcao: baixo\n${DEITADO.ramo}`, ciclo: `estilo direcao: baixo\n${DEITADO.ciclo}` } : {}) };
const saida = process.env.DRAW_SAIDA ?? join(tmpdir(), "draw-fluxo");
mkdirSync(saida, { recursive: true });
let falhas = 0;
const confere = (ok, texto, extra = "") => {
  if (!ok) falhas++;
  log(`${ok ? "ok" : "FALHA"}: [${engine} ${width} ${theme}] ${texto}${extra !== "" ? ` (${extra})` : ""}`);
};
const guarda = async (page, nome) => process.env.DRAW_SEM_CAPTURA || log("captura:", await shot(page, PR, `${nome}-${theme}-${FASE}-${width}`));

const browser = await launch();
const { ctx, page } = await open(browser, { width, theme });
await espiar(ctx);
const erros = [];
page.on("pageerror", (e) => erros.push(String(e).slice(0, 200)));
const enviados = [];
page.on("websocket", (ws) => ws.on("framesent", (f) => enviados.push(String(f.payload).slice(0, 120))));
const escritas = [];
page.on("request", (r) => r.method() !== "GET" && escritas.push(`${r.method()} ${new URL(r.url()).pathname}`));

const abrir = async (id, q = page) => {
  await q.goto(`${base}/scene/${id}`);
  await q.waitForSelector(".engine-canvas canvas", { timeout: 30000 });
  await q.waitForTimeout(2500);
  const caber = q.getByRole("button", { name: "Caber na tela" });
  await caber.click();
  await q.waitForTimeout(1200);
};
const menu = async (item) => {
  await page.getByRole("button", { name: "Menu", exact: true }).click();
  await page.getByRole("menuitem", { name: item, exact: true }).click();
};
const zoomDe = async () => Number((await page.getByTitle("Zoom 100%").innerText()).replace("%", "")) / 100;
const camada = page.locator("[data-motion]");
const chave = (s) => `${s.customData.dsl.from}>${s.customData.dsl.to}`;
const versoes = async (id) => {
  const s = (await api(page, "GET", `/api/scenes/${id}`)).body.scene;
  return JSON.stringify([s.version, s.updatedAt, s.elements.map((e) => [e.id, e.version, e.versionNonce])]);
};
/** Onde um ponto da cena está na tela, a partir do primeiro ponto pintado numa volta do fluxo. */
const naTela = (vistos, primeira, zoom) => ([x, y]) => {
  const [, x0, y0] = vistos[0];
  return [x0 + (x - primeira.x - primeira.points[0][0]) * zoom, y0 + (y - primeira.y - primeira.points[0][1]) * zoom];
};

// ------------------------------------------------------------ antes: só as telas
if (FASE === "antes") {
  const id = await doCodigo(page, "Fluxo animado (teste)", CODIGO.ramo);
  await abrir(id);
  await guarda(page, "05-editor-fluxo");
  await page.getByRole("button", { name: "Menu", exact: true }).click();
  await page.waitForTimeout(300);
  await guarda(page, "05-editor-menu");
  await page.keyboard.press("Escape");
  // O mesmo nó da rodada de depois, que diz onde ele está.
  if (process.env.DRAW_MENU) {
    await page.mouse.click(...process.env.DRAW_MENU.split(",").map(Number), { button: "right" });
    await page.waitForTimeout(600);
    await guarda(page, "05-editor-menu-de-contexto");
    await page.keyboard.press("Escape");
  }
}

const cenas = {};
if (FASE !== "antes") {
  // ------------------------------------------------------------ a ordem
  for (const [nome, code] of Object.entries(CODIGO)) {
    const id = (cenas[nome] = await doCodigo(page, `Fluxo ${nome} (teste)`, code));
    await abrir(id);
    const setas = (await elementos(page, id)).filter((e) => e.type === "arrow");
    const antes = await versoes(id);
    const primeira = setas.find((s) => PASSOS[nome][chave(s)] === 0);
    await zerar(page);
    await menu("Ligar o fluxo animado");
    const passos = Math.max(...Object.values(PASSOS[nome])) + 1;
    await page.waitForTimeout(350 + 700);
    if (nome === "ramo") await guarda(page, "05-editor-fluxo");
    await page.waitForTimeout(700 * passos + 600 + 700);
    const vistos = await pontos(page);
    const { quando, fim, fora } = ordemVista(vistos.filter(([t]) => t - vistos[0][0] < 700 * passos + 300), setas, primeira, await zoomDe());
    const certo = setas.every((s) => {
      const passo = PASSOS[nome][chave(s)];
      return quando.has(s.id) && quando.get(s.id) >= passo * 700 - 60 && fim.get(s.id) <= (passo + 1) * 700 + 60;
    });
    confere(certo, `${nome}: cada seta corre no passo dela`, setas.map((s) => `${chave(s)}: ${quando.get(s.id)}–${fim.get(s.id)} ms`).join("; "));
    confere(fora === 0, `${nome}: nenhum ponto fora das setas`, fora);
    confere(vistos.some(([t]) => t - vistos[0][0] > 700 * passos + 600), `${nome}: a volta recomeça`);
    await menu("Desligar o fluxo animado");
    await page.waitForTimeout(200);
    confere((await camada.count()) === 0, `${nome}: desligar tira a camada`);
    confere((await versoes(id)) === antes, `${nome}: o desenho salvo é o mesmo`);
  }

  // O menu principal, com os dois itens novos, cabe na tela.
  const id = cenas.ramo;
  await abrir(id);
  await page.getByRole("button", { name: "Menu", exact: true }).click();
  await page.waitForTimeout(300);
  await guarda(page, "05-editor-menu");
  const ultimo = await page.getByRole("menuitem").last().boundingBox();
  confere(ultimo.y + ultimo.height <= (width < 500 ? 844 : 800), "o último item do menu principal está na tela", Math.round(ultimo.y + ultimo.height));
  await page.keyboard.press("Escape");
  confere((await page.getByRole("menuitem").count()) === 0, "Esc fecha o menu principal");

  // ------------------------------------------------------------ nada gravado, nada ao vivo
  const outro = await open(browser, { width: 1280, theme });
  const recebidos = [];
  outro.page.on("websocket", (ws) => ws.on("framereceived", (f) => recebidos.push(String(f.payload).slice(0, 160))));
  await abrir(id);
  await abrir(id, outro.page);
  await page.waitForTimeout(3000);
  const antes = await versoes(id);
  const setas = (await elementos(page, id)).filter((e) => e.type === "arrow");
  // Pelo teclado: o mouse sobre o papel manda a posição do cursor a quem está junto, com ou sem o fluxo.
  await page.getByRole("button", { name: "Menu", exact: true }).click();
  const item = page.getByRole("menuitem", { name: "Ligar o fluxo animado", exact: true });
  await item.focus();
  await page.waitForTimeout(500);
  enviados.length = recebidos.length = escritas.length = 0;
  await zerar(page);
  await page.keyboard.press("Enter");
  await page.waitForTimeout(6000);
  const vistos = await pontos(page);
  confere(vistos.length > 40, "ligado pelo teclado (Enter no item do menu)", `${vistos.length} pontos em 6 s`);
  confere(enviados.length === 0 && recebidos.length === 0, "em 6 s ligado, nenhuma mensagem ao vivo sai nem chega", [...enviados, ...recebidos].join(" | "));
  confere(escritas.length === 0, "e nenhum pedido de escrita ao servidor", escritas.join(" "));
  confere((await versoes(id)) === antes, "a versão do desenho não muda");
  await page.keyboard.press(`${(await page.evaluate(() => /Mac/.test(navigator.platform))) ? "Meta" : "Control"}+z`);
  await page.waitForTimeout(1500);
  confere((await versoes(id)) === antes, "Ctrl+Z com o fluxo ligado não acha passo para desfazer");
  await outro.ctx.close();

  // ------------------------------------------------------------ movimento reduzido e aba oculta
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.waitForTimeout(300);
  await zerar(page);
  await page.waitForTimeout(1500);
  confere((await pontos(page)).length === 0 && (await camada.count()) === 0, "a preferência por menos movimento para o que já corria");
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.waitForTimeout(300);
  await page.evaluate(() => {
    Object.defineProperty(document, "hidden", { value: true, configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await page.waitForTimeout(200);
  await zerar(page);
  const quadros = await page.evaluate(() => window.__quadros);
  await page.waitForTimeout(1500);
  confere((await pontos(page)).length === 0 && (await page.evaluate(() => window.__quadros)) === quadros, "com a aba oculta nenhum quadro é pintado");
  await page.evaluate(() => {
    delete document.hidden;
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await page.waitForTimeout(1500);
  confere((await pontos(page)).length > 10, "ao voltar, continua");
  await menu("Desligar o fluxo animado");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await zerar(page);
  await menu("Ligar o fluxo animado");
  await page.waitForTimeout(500);
  confere(await page.getByText("O seu sistema pede menos movimento").isVisible(), "com movimento reduzido, ligar só avisa");
  confere((await camada.count()) === 0 && (await pontos(page)).length === 0, "e nada se move");
  if (theme === "claro") await guarda(page, "05-editor-fluxo-menos-movimento");
  await page.emulateMedia({ reducedMotion: "no-preference" });

  // ------------------------------------------------------------ o pulso pelo menu de contexto
  const pulso = async (nome, de, esperado) => {
    await abrir(cenas[nome]);
    const els = await elementos(page, cenas[nome]);
    const ss = els.filter((e) => e.type === "arrow");
    const zoom = await zoomDe();
    // Uma volta do fluxo liga a cena à tela.
    await zerar(page);
    await menu("Ligar o fluxo animado");
    await page.waitForTimeout(500);
    const leva = naTela(await pontos(page), ss.find((s) => PASSOS[nome][chave(s)] === 0), zoom);
    await menu("Desligar o fluxo animado");
    const no = els.find((e) => e.customData?.dsl?.k === "node" && e.customData.dsl.id === de);
    const box = await page.locator(".engine-canvas").boundingBox();
    const [x, y] = leva([no.x + no.width / 2, no.y + no.height / 2]);
    await page.mouse.click(box.x + x, box.y + y, { button: "right" });
    const daqui = page.getByRole("menuitem", { name: "Pulso a partir daqui", exact: true });
    await daqui.waitFor();
    await page.waitForTimeout(300);
    if (nome === "ramo") await guarda(page, "05-editor-menu-de-contexto");
    if (nome === "ramo") log(`menu de contexto aberto em DRAW_MENU=${Math.round(box.x + x)},${Math.round(box.y + y)}`);
    await zerar(page);
    await daqui.click();
    const passos = Math.max(...Object.values(esperado)) + 1;
    await page.waitForTimeout(700 * passos + 900);
    const v = await pontos(page);
    if (!v.length) return confere(false, `pulso de ${de} (${nome}): nada pintado`);
    const { quando } = ordemVista(v, ss, ss.find((s) => esperado[chave(s)] === 0), zoom);
    const certo = ss.every((s) => (chave(s) in esperado ? Math.abs((quando.get(s.id) ?? -1e9) - esperado[chave(s)] * 700) < 400 : !quando.has(s.id)));
    confere(certo, `pulso de ${de} (${nome}): ${passos} níveis, na ordem`, ss.map((s) => `${chave(s)}: ${quando.get(s.id) ?? "não corre"}`).join("; "));
    await zerar(page);
    await page.waitForTimeout(1500);
    confere((await pontos(page)).length === 0 && (await camada.count()) === 0, `pulso de ${de} (${nome}): terminou, não repete`);
    // O nó continua selecionado: o menu principal, ao alcance do teclado, dispara o mesmo pulso.
    await zerar(page);
    await menu("Pulso a partir da seleção");
    await page.waitForTimeout(700 * passos + 900);
    const doMenu = await pontos(page);
    const durou = doMenu.length ? doMenu.at(-1)[0] - doMenu[0][0] : 0;
    confere(durou > 700 * passos - 250 && durou < 700 * passos + 200, `pulso de ${de} (${nome}): igual pelo menu principal, com o nó selecionado`, `${Math.round(durou)} ms`);
  };
  await pulso("ramo", "porta", { "porta>api": 0, "api>fila": 1, "api>cache": 1, "fila>worker": 2, "worker>banco": 3 });
  await pulso("ciclo", "tenta", { "tenta>espera": 0, "tenta>fim": 0, "espera>tenta": 1 });

  // ------------------------------------------------------------ a janela Exportar imagem
  await abrir(cenas.ramo);
  await page.keyboard.press("Escape");
  const mod = (await page.evaluate(() => /Mac/.test(navigator.platform))) ? "Meta" : "Control";
  await page.mouse.click(width / 2, 640);
  await page.keyboard.press(`${mod}+a`);
  await page.waitForTimeout(1500);
  const guardado = await versoes(cenas.ramo);
  await menu("Exportar imagem…");
  const janela = page.getByRole("dialog");
  const previa = janela.getByRole("img", { name: "Prévia da imagem exportada" });
  await previa.waitFor({ timeout: 30000 });
  const chaveFluxo = janela.getByRole("switch", { name: "Fluxo animado" });
  confere((await chaveFluxo.count()) === 0, "exportar em PNG não oferece o fluxo animado");
  await janela.getByRole("radio", { name: "SVG" }).click();
  await chaveFluxo.waitFor();
  const baixar = async (nome) => {
    await previa.waitFor({ timeout: 30000 });
    await page.waitForTimeout(900);
    const [dl] = await Promise.all([page.waitForEvent("download", { timeout: 60000 }), janela.getByRole("button", { name: "Exportar", exact: true }).click()]);
    const file = join(saida, `${engine}-${width}-${nome}`);
    await dl.saveAs(file);
    return readFileSync(file, "utf8");
  };
  const parado = await baixar("parado.svg");
  await chaveFluxo.focus();
  await page.keyboard.press("Space");
  confere((await chaveFluxo.getAttribute("aria-checked")) === "true", "o interruptor liga com a barra de espaço");
  const animado = await baixar("animado.svg");
  const pontosNoSvg = (animado.match(/<animateMotion /g) ?? []).length;
  confere(!/animate|fluxo/.test(parado) && pontosNoSvg === 6, "SVG: parado sem o fluxo, um ponto por seta com ele", pontosNoSvg);
  confere(!/<script|href="(?!data:|#)|\son\w+=/i.test(animado) && !/url\((?!data:|#|&quot;data:|"data:)/.test(animado), "SVG animado: sem script nem endereço de fora");
  confere(animado.replace(/<style>@media \(prefers-reduced-motion[\s\S]*?<\/g><\/svg>/, "</svg>") === parado, "tirando os pontos, é o mesmo SVG");
  await guarda(page, "05-editor-exportar");
  for (const k of ["Delete", "Backspace", "Tab", "Shift+Tab", "ArrowLeft", "ArrowDown"]) await page.keyboard.press(k);
  await esperarSalvo(page);
  confere((await versoes(cenas.ramo)) === guardado, "com a janela aberta, Delete, Backspace, Tab e setas não mexem no desenho");
  await page.keyboard.press("Escape");
  await page.waitForTimeout(300);
  confere((await janela.count()) === 0, "Esc fecha a janela Exportar");
  await menu("Exportar imagem…");
  await janela.waitFor();
  await page.mouse.click(4, 400);
  await page.waitForTimeout(400);
  confere((await janela.count()) === 1, "clique fora não fecha a janela Exportar (como antes)");
  await janela.getByRole("button", { name: "Fechar" }).click();
  await page.waitForTimeout(300);
  confere((await janela.count()) === 0, "o botão Fechar fecha a janela Exportar");
}

// ------------------------------------------------------------ a janela Compartilhar
{
  const id = cenas.ramo ?? (await doCodigo(page, "Fluxo ramo (teste)", CODIGO.ramo));
  await api(page, "POST", `/api/scenes/${id}/embeds`);
  await abrir(id);
  if (FASE === "antes") {
    await menu("Exportar imagem…");
    const j = page.getByRole("dialog");
    await j.getByRole("img", { name: "Prévia da imagem exportada" }).waitFor({ timeout: 30000 });
    await j.getByRole("radio", { name: "SVG" }).click();
    await page.waitForTimeout(900);
    await guarda(page, "05-editor-exportar");
    await page.keyboard.press("Escape");
  }
  // Com o desenho todo selecionado atrás da janela: nenhuma tecla pode chegar nele.
  await page.mouse.click(width / 2, 740);
  await page.keyboard.press(`${(await page.evaluate(() => /Mac/.test(navigator.platform))) ? "Meta" : "Control"}+a`);
  await page.waitForTimeout(1500);
  const guardado = await versoes(id);
  await page.getByRole("button", { name: "Compartilhar" }).click();
  const janela = page.getByRole("dialog");
  const secao = janela.getByRole("region", { name: "Incorporar como imagem" });
  await secao.waitFor();
  await page.waitForTimeout(500);
  if (FASE !== "antes") {
    const endereco = () => secao.locator("[title*='embed.svg']").first().getAttribute("title");
    const antes = await endereco();
    await secao.getByRole("switch", { name: "Fluxo animado" }).click();
    confere(!antes.includes("?") && (await endereco()) === `${antes}?animated=1`, "Incorporar: o interruptor troca o endereço");
  }
  await secao.getByRole("button", { name: "Copiar HTML" }).first().scrollIntoViewIfNeeded();
  await secao.evaluate((s) => s.scrollIntoView({ block: "end" }));
  await page.waitForTimeout(200);
  await guarda(page, "05-editor-compartilhar");
  for (const k of ["Delete", "Backspace", "Tab", "Shift+Tab", "ArrowLeft", "ArrowDown"]) await page.keyboard.press(k);
  await esperarSalvo(page);
  confere((await versoes(id)) === guardado, "com Compartilhar aberta, Delete, Backspace, Tab e setas não mexem no desenho");
  await page.keyboard.press("Escape");
  await page.waitForTimeout(300);
  confere((await janela.count()) === 0, "Esc fecha a janela Compartilhar");
  await page.getByRole("button", { name: "Compartilhar" }).click();
  await janela.waitFor();
  await page.mouse.click(4, 400);
  await page.waitForTimeout(400);
  confere((await janela.count()) === 0, "clique fora fecha a janela Compartilhar (como antes)");
}

// ------------------------------------------------------------ a apresentação
{
  const els = await elementos(page, cenas.ramo ?? (await doCodigo(page, "Fluxo ramo (teste)", CODIGO.ramo)));
  const [x1, y1] = [Math.min(...els.map((e) => e.x)), Math.min(...els.map((e) => e.y))];
  const [x2, y2] = [Math.max(...els.map((e) => e.x + e.width)), Math.max(...els.map((e) => e.y + e.height))];
  const slide = (sid, x, name) => ({ id: sid, type: "frame", x, y: y1 - 40, width: x2 - x1 + 80, height: y2 - y1 + 80, name, version: 1, versionNonce: 1, strokeColor: "#78716c", opacity: 100, isDeleted: false });
  const longe = x2 - x1 + 400;
  const copia = els.map((e) => ({ ...e, id: `${e.id}-b`, x: e.x + longe, frameId: "s2", customData: undefined, groupIds: [], containerId: e.containerId ? `${e.containerId}-b` : null,
    boundElements: (e.boundElements ?? []).map((b) => ({ ...b, id: `${b.id}-b` })), startBinding: e.startBinding && { ...e.startBinding, elementId: `${e.startBinding.elementId}-b` }, endBinding: e.endBinding && { ...e.endBinding, elementId: `${e.endBinding.elementId}-b` } }));
  const id = (await api(page, "POST", "/api/scenes", { title: "Apresentar o fluxo (teste)", elements: [slide("s1", x1 - 40, "Um"), slide("s2", x1 - 40 + longe, "Dois"), ...els.map((e) => ({ ...e, frameId: "s1" })), ...copia] })).body.id;
  await abrir(id);
  await menu("Apresentar");
  await page.waitForTimeout(1500);
  if (FASE !== "antes") {
    const salvo = await versoes(id);
    const botao = page.getByRole("button", { name: "Fluxo animado", exact: true });
    await zerar(page);
    await botao.click();
    await page.waitForTimeout(950);
    await guarda(page, "05-editor-apresentando");
    await page.waitForTimeout(700 * 5);
    const v = await pontos(page);
    const { w, h } = await page.evaluate(() => ({ w: innerWidth, h: innerHeight }));
    confere(v.length > 100 && v.every(([, x, y]) => x > 0 && y > 0 && x < w && y < h), "apresentação: os pontos correm, todos dentro do slide", v.length);
    await page.keyboard.press("ArrowRight");
    await page.waitForTimeout(1200);
    await zerar(page);
    await page.waitForTimeout(1500);
    confere((await pontos(page)).length > 10, "apresentação: no slide seguinte o fluxo dele corre");
    await page.keyboard.press("ArrowLeft");
    await page.waitForTimeout(1200);
    await botao.click();
    // O pulso no clique: o Gateway do primeiro slide.
    await page.getByRole("button", { name: "Pulso", exact: true }).click();
    // A volta do primeiro slide liga a tela à cena: do começo da primeira seta ao fim da última.
    const setas = els.filter((e) => e.type === "arrow");
    const de = setas.find((e) => PASSOS.ramo[chave(e)] === 0);
    const ate = setas.find((e) => PASSOS.ramo[chave(e)] === 4);
    // Pelo lado em que o desenho é mais comprido: em pé, a distância na horizontal é zero.
    const eixo = width < 500 ? 1 : 0;
    const s = (Math.max(...v.map((p) => p[1 + eixo])) - v[0][1 + eixo]) / ([ate.x, ate.y][eixo] + ate.points.at(-1)[eixo] - [de.x, de.y][eixo]);
    const no = els.find((e) => e.customData?.dsl?.k === "node" && e.customData.dsl.id === "porta");
    await zerar(page);
    const alvo = [v[0][1] + (no.x + no.width / 2 - de.x) * s, v[0][2] + (no.y + no.height / 2 - de.y) * s];
    await page.mouse.click(...alvo);
    await page.waitForTimeout(700 * 4 + 800);
    const p = await pontos(page);
    const dura = p.length ? p.at(-1)[0] - p[0][0] : 0;
    confere(dura > 700 * 3.5 && dura < 700 * 4 + 200, "apresentação: clicar no nó dispara o pulso, por quatro níveis", `${Math.round(dura)} ms`);
    await zerar(page);
    await page.mouse.click(4, h / 2);
    await page.waitForTimeout(500);
    confere((await pontos(page)).length === 0, "apresentação: clicar fora de um nó não dispara nada");
    confere((await versoes(id)) === salvo, "apresentação: o desenho salvo é o mesmo");
  } else await guarda(page, "05-editor-apresentando");
  await page.keyboard.press("Escape");
  await page.waitForTimeout(600);
  confere((await page.getByRole("button", { name: "Laser", exact: true }).count()) <= 1 && (await page.getByRole("button", { name: "Slide anterior" }).count()) === 0, "Esc sai da apresentação");
}
confere(erros.length === 0, "sem erro de página", erros.join(" | "));
await browser.close();
log(falhas ? `${falhas} falha(s)` : "tudo certo");
process.exit(falhas ? 1 : 0);
