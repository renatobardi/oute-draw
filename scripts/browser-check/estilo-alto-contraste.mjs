// #425 (estilo Alto contraste): exercita no navegador, contra o app local, o que a tela faz.
//   1. Painel "Estilo do diagrama": "Alto contraste" em "Estilos prontos" liga a paleta própria; os seis papéis
//      ficam com traço e trama diferentes (conferidos no desenho salvo), nada se move, e a escolha de Cor fica desligada.
//   2. Daltonismo: a tela com os filtros de protanopia, deuteranopia e tritanopia (matrizes de Machado, 2009) e em cinza.
//   3. Outro estilo pronto tira a paleta; um Ctrl+Z desfaz a troca inteira; reabrir o desenho o mostra marcado.
//   4. Teclado com o foco no painel: Delete, Backspace, Esc, Tab e setas não mudam o desenho.
//   5. Larguras de 768 a 1100 px, com o painel aberto e fechado (só no tema claro).
//   6. Com o Alto contraste ligado: Texto, o chip marcado de novo (volta ao estilo base), Estilo do time e cada botão do
//      cabeçalho; o teclado com "Compartilhar" aberto.
//   7. Traço e trama feitos à mão: o repintar de Cor os mantém (e o texto sobre a trama fica escuro), e sair do Alto
//      contraste devolve só o que ele deu.
//   8. Vista isométrica: trocar o papel do topo repinta as laterais, e o traço posto à mão fica.
// Dados de teste só: o repositório é público. Uso:
//   PLAYWRIGHT_CORE=… DRAW_URL=… DRAW_PR=<n> [BROWSER=firefox|chromium|webkit] [PLAYWRIGHT_EXECUTABLE=…] node estilo-alto-contraste.mjs [antes|depois|acoes|mao-antes|mao-depois|iso-antes|iso-depois]
import { mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";

import { api, base, log, open, shot, shots, themes, widths } from "./lib.mjs";

const require = createRequire(import.meta.url);
const pw = require(process.env.PLAYWRIGHT_CORE ?? "playwright-core");
const eng = process.env.BROWSER ?? "firefox";
const PR = Number(process.env.DRAW_PR ?? 0);
const fase = process.argv[2] ?? "depois";
const tagEng = eng === "firefox" ? "" : `${eng}-`;
const expect = (cond, m) => {
  log(cond ? "ok   " : "FALHA", m);
  if (!cond) process.exitCode = 1;
};

const CODE = `externo "Navegador" [papel: externo]
gateway "Gateway" [papel: servico]
seguro "Login" [papel: seguranca]
grupo "Dados e filas" papel: dados {
  banco "Banco" [papel: dados]
  fila "Fila" [papel: mensageria]
}
destaque "Painel" [papel: destaque]
externo > gateway : HTTPS
gateway > seguro
gateway > banco : SQL
gateway > fila
fila > destaque`;
const ESPERADO = {
  externo: ["solid", "solid"],
  servico: ["dashed", "solid"],
  seguranca: ["solid", "hachure"],
  dados: ["dotted", "solid"],
  mensageria: ["dashed", "cross-hatch"],
  destaque: ["dotted", "hachure"],
};
const MATRIZES = {
  protanopia: "0.152286 1.052583 -0.204868 0 0  0.114503 0.786281 0.099216 0 0  -0.003882 -0.048116 1.051998 0 0  0 0 0 1 0",
  deuteranopia: "0.367322 0.860646 -0.227968 0 0  0.280085 0.672501 0.047413 0 0  -0.011820 0.042940 0.968881 0 0  0 0 0 1 0",
  tritanopia: "1.255528 -0.076749 -0.178779 0 0  -0.078411 0.930809 0.147602 0 0  0.004733 0.691367 0.303900 0 0  0 0 0 1 0",
};

const b = await pw[eng].launch(process.env.PLAYWRIGHT_EXECUTABLE ? { executablePath: process.env.PLAYWRIGHT_EXECUTABLE } : {});

async function abrirCodigo(page) {
  const direto = page.getByRole("button", { name: "Código do diagrama" });
  if (await direto.isVisible()) return direto.click();
  await page.getByRole("button", { name: "Menu" }).click();
  await page.getByRole("menuitem", { name: "Código do diagrama" }).click();
}
async function cena(page, id) {
  return (await api(page, "GET", `/api/scenes/${id}`)).body.scene.elements.filter((e) => !e.isDeleted);
}
async function esperar(page, id, quer) {
  for (let i = 0; i < 24; i++) {
    const els = await cena(page, id);
    if (quer(els)) return els;
    await page.waitForTimeout(500);
  }
  return cena(page, id);
}
const nos = (els) => els.filter((e) => e.customData?.dsl?.k === "node");
const papel = (e) => e.customData?.role ?? e.customData?.dsl?.eff;
const pos = (els) => JSON.stringify(els.map((e) => [e.id, e.x, e.y, e.width, e.height]));
const trama = (els) => Object.fromEntries(nos(els).map((e) => [papel(e), [e.strokeStyle, e.fillStyle]]));

async function painel(page, width) {
  const aside = page.getByRole("complementary", { name: "Estilo do diagrama" });
  if (!(await aside.isVisible())) await page.getByRole("button", { name: "Estilo do diagrama" }).first().click();
  await aside.waitFor();
  return aside;
}
async function caber(page) {
  await page.getByRole("button", { name: "Caber na tela" }).click();
  await page.waitForTimeout(600);
}
async function desenho(width, theme) {
  const { ctx, page: p } = await open(b, { width, theme });
  const { body } = await api(p, "POST", "/api/scenes", { title: "Teste do Alto contraste", elements: [] });
  await p.goto(`${base}/scene/${body.id}`);
  await abrirCodigo(p);
  await p.getByRole("textbox", { name: "Código do diagrama" }).fill(CODE);
  await p.getByRole("button", { name: "Aplicar" }).click();
  await esperar(p, body.id, (els) => nos(els).length === 6);
  const fechar = p.locator("aside[data-panel]").getByRole("button", { name: "Fechar painel" });
  if (await fechar.count()) await fechar.first().click();
  await p.waitForTimeout(800);
  return { ctx, page: p, id: body.id };
}

const labels = (els) => els.filter((e) => e.type === "text" && e.customData?.dsl?.k === "nlabel");
const comum = (els) => nos(els).every((e) => e.strokeStyle === "solid" && e.fillStyle === "solid" && e.strokeWidth !== 2);
const comTrama = (els) => JSON.stringify(trama(els)) === JSON.stringify(ESPERADO) && nos(els).every((e) => e.strokeWidth === 2);
const marcado = async (page, nome) => (await page.getByRole("radio", { name: nome, exact: true }).getAttribute("aria-checked")) === "true";
const radio = (page, grupo, nome) => page.getByRole("radiogroup", { name: grupo }).getByRole("radio", { name: nome, exact: true });

// 6. O que a pessoa faz com o Alto contraste ligado.
async function acoes(width) {
  log(`\n== ${eng} ações ${width}`);
  const { ctx, page, id } = await desenho(width, "claro");
  await painel(page, width);
  const chip = page.getByRole("radio", { name: "Alto contraste" });
  await chip.click();
  await esperar(page, id, comTrama);

  // Texto: P, M e G repintam o tamanho, e o Alto contraste continua.
  for (const [nome, tamanho] of [["G", 17], ["P", 13], ["M", 15], ["G", 17]]) {
    await radio(page, "Texto", nome).click();
    const els = await esperar(page, id, (els) => labels(els).every((e) => e.fontSize === tamanho));
    expect(labels(els).every((e) => e.fontSize === tamanho) && comTrama(els) && (await marcado(page, "Alto contraste")), `Texto ${nome}: nomes com ${tamanho} px, tramas e chip continuam`);
  }

  // O chip marcado, com Texto e Acabamento trocados: o clique, Enter e Espaço voltam ao estilo base.
  const noBase = (els) => labels(els).every((e) => e.fontSize === 15) && nos(els).every((e) => e.roughness === 0) && comTrama(els);
  const trocado = (els) => labels(els).every((e) => e.fontSize === 17) && nos(els).every((e) => e.roughness === 1) && comTrama(els);
  for (const jeito of ["clique", "Enter", " "]) {
    await radio(page, "Texto", "G").click();
    await radio(page, "Acabamento", "Esboço").click();
    await esperar(page, id, trocado);
    expect(await marcado(page, "Alto contraste"), "com Texto G e Esboço, Alto contraste segue marcado");
    if (jeito === "clique") await chip.click();
    else {
      await chip.focus();
      await page.keyboard.press(jeito);
    }
    const els = await esperar(page, id, noBase);
    expect(noBase(els) && (await marcado(page, "Alto contraste")), `${jeito === " " ? "Espaço" : jeito} no chip marcado: volta a Texto M e Limpo, e o Alto contraste fica`);
  }
  // Com o foco que veio do clique, Espaço continua chegando ao canvas (é o "arrastar a tela"), que o cancela.
  const espaco = async () => {
    await page.evaluate(() => {
      window.__espaco = [];
      document.addEventListener("keydown", (e) => e.key === " " && window.__espaco.push(e.defaultPrevented), { once: true });
    });
    await page.keyboard.press(" ");
    await page.waitForTimeout(300);
    return page.evaluate(() => window.__espaco);
  };
  await chip.click();
  expect(JSON.stringify(await espaco()) === "[true]", "depois de um clique no chip, Espaço chega ao canvas");
  await chip.focus();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Shift+Tab");
  expect(JSON.stringify(await espaco()) === "[]", "com o foco do teclado no chip, Espaço não chega ao canvas");
  const quieto = JSON.stringify(await cena(page, id));
  await chip.click();
  await page.waitForTimeout(1500);
  expect(JSON.stringify(await cena(page, id)) === quieto, "no estilo base, clicar no chip marcado não muda nada");
  await radio(page, "Texto", "G").click();
  await esperar(page, id, (els) => labels(els).every((e) => e.fontSize === 17));
  await chip.click();
  await esperar(page, id, noBase);
  if (width >= 768) {
    await page.getByRole("button", { name: "Desfazer" }).click();
    const els = await esperar(page, id, (els) => labels(els).every((e) => e.fontSize === 17));
    expect(labels(els).every((e) => e.fontSize === 17) && comTrama(els), "um Desfazer volta ao Texto G, ainda no Alto contraste");
    await chip.click();
    await esperar(page, id, noBase);
  }

  // Estilo do time: escolher um tira o Alto contraste.
  for (const nome of ["Padrão do Draw", "Cliente de teste"]) {
    const estilo = page.getByRole("radiogroup", { name: "Estilo do time" }).getByRole("radio", { name: nome });
    await estilo.click();
    const els = await esperar(page, id, comum);
    expect(comum(els) && !(await marcado(page, "Alto contraste")) && !(await radio(page, "Cor", "Forte").isDisabled()), `Estilo do time "${nome}": tira o Alto contraste e a Cor volta`);
    await chip.click();
    await esperar(page, id, comTrama);
  }

  // Cabeçalho: cada botão à vista é clicado, e o que ele abre é fechado. O desenho salvo não muda.
  if (width < 768) await page.getByRole("button", { name: "Estilo do diagrama" }).first().click();
  const antes = JSON.stringify(await cena(page, id));
  const nomes = await page.locator("header button:visible").evaluateAll((bs) => bs.map((b) => b.getAttribute("aria-label") ?? b.textContent.trim()));
  log(`cabeçalho a ${width} px: ${nomes.join(" | ")}`);
  for (const nome of nomes.filter((n) => n !== "Voltar aos desenhos")) {
    const botao = page.locator("header").getByRole("button", { name: nome, exact: true }).or(page.locator("header").getByRole("tab", { name: nome, exact: true })).first();
    if (!(await botao.isVisible())) {
      expect(false, `${nome}: o botão sumiu depois do anterior`);
      continue;
    }
    await botao.click();
    await page.waitForTimeout(900);
    const abriu = await page.evaluate(() =>
      [...document.querySelectorAll('dialog[open], [role="dialog"], [role="menu"], aside[data-panel]')]
        .filter((e) => e.getClientRects().length)
        .map((e) => e.getAttribute("aria-label") ?? e.querySelector("h1,h2,h3")?.textContent ?? e.getAttribute("role") ?? e.tagName),
    );
    log(`      ${nome}: ${abriu.length ? `abriu ${abriu.join(", ")}` : "sem janela nem painel"}`);
    if (nome === "Compartilhar") {
      // O teclado com a janela aberta: nada atrás dela muda, e Esc a fecha.
      for (const key of ["Delete", "Backspace", "Tab", "Shift+Tab", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"]) await page.keyboard.press(key);
      await page.waitForTimeout(1200);
      expect(JSON.stringify(await cena(page, id)) === antes, "Compartilhar aberto: Delete, Backspace, Tab e setas não mudam o desenho");
    }
    await page.keyboard.press("Escape");
    await page.waitForTimeout(400);
    const fechar = page.locator("aside[data-panel]").getByRole("button", { name: "Fechar painel" });
    if (await fechar.count()) await fechar.first().click();
    // Os botões que trocam (tema, Documento) voltam.
    if (nome === "Documento") await page.getByRole("button", { name: "Desenho", exact: true }).or(page.getByRole("tab", { name: "Desenho" })).first().click();
    if (/tema/i.test(nome)) await page.locator("header").getByRole("button", { name: /tema/i }).first().click();
    await page.waitForTimeout(600);
    expect(JSON.stringify(await cena(page, id)) === antes, `${nome}: o desenho salvo não muda`);
  }
  await page.getByRole("button", { name: "Voltar aos desenhos" }).click();
  await page.waitForTimeout(1500);
  expect(!page.url().includes(id), "Voltar aos desenhos: sai do editor");
  expect(JSON.stringify(await cena(page, id)) === antes, "Voltar aos desenhos: o desenho salvo não muda");
  await page.goto(`${base}/scene/${id}`);
  await page.waitForTimeout(2000);
  await painel(page, width);
  expect((await marcado(page, "Alto contraste")) && comTrama(await cena(page, id)), "reaberto, segue no Alto contraste");
  await ctx.close();
}

// 7. Traço e trama feitos à mão, pela folha "Propriedades".
async function aMao(width, fase) {
  log(`\n== ${eng} à mão ${fase} ${width}`);
  const { ctx, page, id } = await desenho(width, "claro");
  const mudar = async (grupo, opcao) => {
    await page.mouse.click(width - 30, 200);
    await page.keyboard.press("Control+a");
    const folha = page.getByRole("complementary", { name: "Propriedades do elemento" });
    await folha.waitFor();
    await folha.getByRole("radiogroup", { name: grupo }).getByRole("radio", { name: opcao }).click();
    await page.waitForTimeout(700);
    await page.keyboard.press("Escape");
    await page.waitForTimeout(700);
  };
  const todos = (stroke, fill) => (els) => nos(els).every((e) => (!stroke || e.strokeStyle === stroke) && (!fill || e.fillStyle === fill));
  await caber(page);
  await mudar("Estilo do traço", "Tracejado");
  await mudar("Preenchimento", "Cruzado");
  const mao = await esperar(page, id, todos("dashed", "cross-hatch"));
  expect(todos("dashed", "cross-hatch")(mao), "à mão: todo nó com traço tracejado e trama cruzada");
  await painel(page, width);
  await radio(page, "Cor", "Forte").click();
  await page.waitForTimeout(2000);
  const forte = await cena(page, id);
  log(`      depois de Cor Forte: ${JSON.stringify(trama(forte))}`);
  if (width < 768) await page.getByRole("button", { name: "Estilo do diagrama" }).first().click();
  await caber(page);
  // Um clique no vazio tira a borda de seleção que sobra do grupo, e que se confundiria com o traço tracejado.
  await page.mouse.click(width - 30, 200);
  await page.waitForTimeout(500);
  await shot(page, PR, `05-editor-estilo-do-diagrama-trama-a-mao-${fase}-${width}`);
  if (fase === "antes") {
    expect(todos("solid", "solid")(forte), "antes da correção: Cor Forte apaga o traço e a trama feitos à mão");
    return ctx.close();
  }
  expect(todos("dashed", "cross-hatch")(forte), "Cor Forte mantém o traço tracejado e a trama cruzada");
  expect(labels(forte).every((e) => e.strokeColor === "#1c1917"), `sobre a trama, os nomes vão na tinta escura (${[...new Set(labels(forte).map((e) => e.strokeColor))]})`);

  // Trocados à mão durante o Alto contraste: ao sair, volta ao comum só o que é igual ao que ele deu. A trama cruzada,
  // posta antes de ligá-lo, fica em todos, até no papel que tem a mesma no Alto contraste.
  await painel(page, width);
  await page.getByRole("radio", { name: "Alto contraste" }).click();
  await esperar(page, id, comTrama);
  if (width < 768) await page.getByRole("button", { name: "Estilo do diagrama" }).first().click();
  await mudar("Estilo do traço", "Pontos");
  await esperar(page, id, todos("dotted"));
  await painel(page, width);
  await page.getByRole("radio", { name: "Padrão", exact: true }).click();
  const fora = await esperar(page, id, (els) => nos(els).every((e) => e.strokeWidth !== 2));
  const quer = Object.fromEntries(Object.entries(ESPERADO).map(([r, [stroke]]) => [r, [stroke === "dotted" ? "solid" : "dotted", "cross-hatch"]]));
  const ordem = (o) => JSON.stringify(Object.keys(o).sort().map((k) => [k, o[k]]));
  expect(ordem(trama(fora)) === ordem(quer), `sair do Alto contraste: o pontilhado fica onde ele não o deu, e a trama cruzada de antes fica em todos (${JSON.stringify(trama(fora))})`);
  await ctx.close();
}

// 8. Vista isométrica: o papel trocado só no topo, e o traço posto à mão.
async function isometrico(width, fase) {
  log(`\n== ${eng} isométrico ${fase} ${width}`);
  const { ctx, page } = await open(b, { width, theme: "claro" });
  const { body } = await api(page, "POST", "/api/scenes", { title: "Isométrico", elements: [] });
  await page.goto(`${base}/scene/${body.id}`);
  await abrirCodigo(page);
  await page.getByRole("textbox", { name: "Código do diagrama" }).fill(`estilo vista: isométrica\nservico "API" [papel: servico]`);
  await page.getByRole("button", { name: "Aplicar" }).click();
  const faces = (els) => els.filter((e) => ["node", "nside"].includes(e.customData?.dsl?.k));
  await esperar(page, body.id, (els) => faces(els).length === 3);
  await page.locator("aside[data-panel]").getByRole("button", { name: "Fechar painel" }).first().click();
  await page.waitForTimeout(800);
  await caber(page);
  await page.waitForTimeout(500);
  // A caixa do bloco na tela: onde há o azul do papel Serviço (o papel e a grade são cinza).
  const png = (await page.screenshot()).toString("base64");
  const caixa = await page.evaluate(async (src) => {
    const img = new Image();
    img.src = `data:image/png;base64,${src}`;
    await img.decode();
    const c = document.createElement("canvas");
    c.width = img.width;
    c.height = img.height;
    const g = c.getContext("2d");
    g.drawImage(img, 0, 0);
    const d = g.getImageData(0, 0, c.width, c.height).data;
    const margem = c.width > 500 ? [360, 40] : [0, 0];
    let [x0, y0, x1, y1] = [1e9, 1e9, 0, 0];
    for (let y = 90; y < c.height - 90; y++)
      for (let x = margem[0]; x < c.width - margem[1]; x++) {
        const i = 4 * (y * c.width + x);
        if (d[i + 2] - d[i] > 20) [x0, y0, x1, y1] = [Math.min(x0, x), Math.min(y0, y), Math.max(x1, x), Math.max(y1, y)];
      }
    return { x0, y0, x1, y1 };
  }, png);
  // Ctrl+clique escolhe só o topo, sem o grupo do bloco.
  await page.keyboard.down("Control");
  await page.mouse.click((caixa.x0 + caixa.x1) / 2, caixa.y0 + (caixa.y1 - caixa.y0) * 0.15);
  await page.keyboard.up("Control");
  const folha = page.getByRole("complementary", { name: "Propriedades do elemento" });
  await folha.waitFor();
  expect((await folha.locator("p").first().textContent())?.startsWith("1 "), "só o topo do bloco escolhido");
  await folha.getByRole("button", { name: "Segurança" }).click();
  await page.waitForTimeout(2500);
  const depois = faces(await cena(page, body.id));
  const iguais = new Set(depois.map((e) => e.strokeColor)).size === 1;
  expect(fase === "antes" ? !iguais : iguais, fase === "antes" ? "antes da correção: as laterais ficam com a cor do papel de antes" : "topo e laterais com a cor do papel novo");
  await page.keyboard.press("Escape");
  await page.waitForTimeout(800);
  await shot(page, PR, `05-editor-isometrico-papel-trocado-${fase}-${width}`);
  if (fase === "antes") return ctx.close();

  await page.mouse.click(width - 30, 200);
  await page.keyboard.press("Control+a");
  await folha.waitFor();
  await folha.getByRole("radiogroup", { name: "Estilo do traço" }).getByRole("radio", { name: "Pontos" }).click();
  await page.waitForTimeout(700);
  await page.keyboard.press("Escape");
  await page.waitForTimeout(700);
  const pontos = (els) => faces(els).length === 3 && faces(els).every((e) => e.strokeStyle === "dotted");
  expect(pontos(await esperar(page, body.id, pontos)), "à mão: topo e laterais pontilhados");
  await painel(page, width);
  await radio(page, "Cor", "Forte").click();
  await page.waitForTimeout(2000);
  expect(pontos(await cena(page, body.id)), "Cor Forte mantém o pontilhado no bloco isométrico");
  await ctx.close();
}

if (fase.startsWith("iso-")) {
  for (const width of widths) await isometrico(width, fase.slice(4));
  await b.close();
  process.exit();
}
if (fase.startsWith("mao-")) {
  for (const width of widths) await aMao(width, fase.slice(4));
  await b.close();
  process.exit();
}
if (fase !== "antes") {
  // Um segundo estilo do time só para as ações: ele acrescenta uma linha ao painel, e sai no fim.
  const { ctx, page } = await open(b, { width: 1280, theme: "claro" });
  const estilos = async () => (await api(page, "GET", "/api/team-styles")).body.styles;
  if (!(await estilos()).some((e) => e.name === "Cliente de teste")) await api(page, "POST", "/api/team-styles", { ...(await estilos())[0].style, name: "Cliente de teste" });
  for (const width of widths) await acoes(width);
  await api(page, "DELETE", `/api/team-styles/${(await estilos()).find((e) => e.name === "Cliente de teste").id}`);
  await ctx.close();
  for (const width of widths) await aMao(width, "depois");
  for (const width of widths) await isometrico(width, "depois");
}
if (fase === "acoes") {
  await b.close();
  process.exit();
}

for (const theme of themes) {
  for (const width of widths) {
    const tag = `${theme}-${width}`;
    log(`\n== ${eng} ${fase} ${tag}`);
    const { ctx, page, id } = await desenho(width, theme);
    const antes = await cena(page, id);
    const aside = await painel(page, width);
    await caber(page);
    await shot(page, PR, `05-editor-estilo-do-diagrama-${tagEng}${theme}-alto-contraste-antes-${width}`);
    if (fase === "antes") {
      expect((await page.getByRole("radio", { name: "Alto contraste" }).count()) === 0, "antes: o painel não tem Alto contraste");
      await ctx.close();
      continue;
    }

    // Ação 1: clicar em "Alto contraste".
    const chip = page.getByRole("radio", { name: "Alto contraste" });
    expect((await chip.getAttribute("aria-checked")) === "false", "Alto contraste começa desmarcado");
    await chip.click();
    const depois = await esperar(page, id, (els) => nos(els).every((e) => e.strokeWidth === 2));
    expect((await chip.getAttribute("aria-checked")) === "true", "Alto contraste fica marcado");
    expect(JSON.stringify(trama(depois)) === JSON.stringify(ESPERADO), `os seis papéis ganham traço e trama próprios: ${JSON.stringify(trama(depois))}`);
    expect(pos(depois.filter((e) => e.customData?.dsl?.k === "node" || e.customData?.dsl?.k === "group")) === pos(antes.filter((e) => e.customData?.dsl?.k === "node" || e.customData?.dsl?.k === "group")), "nenhum nó nem grupo se moveu nem mudou de tamanho");
    expect((await page.getByRole("radio", { name: "Forte" }).isDisabled()) && (await page.getByRole("radio", { name: "Contorno" }).isDisabled()), "a escolha de Cor fica desligada");
    expect((await page.getByText("O Alto contraste tem as próprias cores").count()) === 1, "e o painel diz por quê");
    expect(depois.filter((e) => e.type === "arrow" && e.customData?.dsl?.k === "edge").every((e) => e.strokeWidth === 1.5), "as setas ficam cheias e mais grossas");
    await page.waitForTimeout(500);
    await shot(page, PR, `05-editor-estilo-do-diagrama-${tagEng}${theme}-alto-contraste-depois-${width}`);

    // Daltonismo e cinza, só uma vez por navegador (claro, 1280): a captura passada pela matriz, pixel a pixel, em
    // RGB linear (é onde as matrizes de Machado valem). O filtro SVG sobre a página não pinta o canvas no Firefox.
    if (theme === "claro" && width === 1280) {
      for (const [nome, m] of [...Object.entries(MATRIZES), ["cinza", "0.2126 0.7152 0.0722 0 0  0.2126 0.7152 0.0722 0 0  0.2126 0.7152 0.0722 0 0  0 0 0 1 0"]]) {
        const png = await page.screenshot();
        const sim = await page.context().newPage();
        const out = await sim.evaluate(
          async ([src, matriz]) => {
            const img = new Image();
            img.src = src;
            await img.decode();
            const c = document.createElement("canvas");
            c.width = img.width;
            c.height = img.height;
            const g = c.getContext("2d");
            g.drawImage(img, 0, 0);
            const d = g.getImageData(0, 0, c.width, c.height);
            const k = matriz.trim().split(/\s+/).map(Number);
            const lin = (v) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
            const enc = (v) => Math.round(255 * Math.min(1, Math.max(0, v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055)));
            for (let i = 0; i < d.data.length; i += 4) {
              const [r, gg, bb] = [lin(d.data[i]), lin(d.data[i + 1]), lin(d.data[i + 2])];
              d.data[i] = enc(k[0] * r + k[1] * gg + k[2] * bb);
              d.data[i + 1] = enc(k[5] * r + k[6] * gg + k[7] * bb);
              d.data[i + 2] = enc(k[10] * r + k[11] * gg + k[12] * bb);
            }
            g.putImageData(d, 0, 0);
            return c.toDataURL("image/png");
          },
          [`data:image/png;base64,${png.toString("base64")}`, m],
        );
        await sim.close();
        const dir = join(shots, `pr-${PR}`);
        mkdirSync(dir, { recursive: true });
        writeFileSync(join(dir, `05-editor-estilo-do-diagrama-${nome}-depois-${width}.png`), Buffer.from(out.split(",")[1], "base64"));
        log(`captura: ${nome}`);
      }
    }

    // Em tela estreita o painel cobre o desenho: o botão da paleta o fecha, e o desenho aparece inteiro.
    if (width < 768) {
      await page.getByRole("button", { name: "Estilo do diagrama" }).first().click();
      await caber(page);
      await shot(page, PR, `05-editor-estilo-do-diagrama-${tagEng}${theme}-alto-contraste-fechado-depois-${width}`);
      await page.getByRole("button", { name: "Estilo do diagrama" }).first().click();
      await page.getByRole("complementary", { name: "Estilo do diagrama" }).waitFor();
    }

    // Ação 1b: Acabamento, Tipo e Conector com o Alto contraste ligado: a paleta e as tramas continuam.
    for (const [nome, quer, campo] of [["Esboço", (e) => e.roughness === 1, "roughness"], ["Mono", (e) => e.fontFamily === 3, "fontFamily"], ["Arco", (e) => e.type === "arrow", "arrow"]]) {
      await page.getByRole("radio", { name: nome, exact: true }).click();
      const el = await esperar(page, id, (els) => (campo === "arrow" ? true : nos(els).some(quer) || els.some((e) => e.type === "text" && quer(e))));
      await page.waitForTimeout(700);
      const agora = await cena(page, id);
      expect(JSON.stringify(trama(agora)) === JSON.stringify(ESPERADO) && nos(agora).every((e) => e.strokeWidth === 2), `${nome}: as tramas e o traço do Alto contraste continuam`);
      expect((await page.getByRole("radio", { name: "Alto contraste" }).getAttribute("aria-checked")) === "true", `${nome}: Alto contraste continua marcado`);
      expect(el.length > 0, `${nome}: aplicado`);
    }
    await shot(page, PR, `05-editor-estilo-do-diagrama-${tagEng}${theme}-alto-contraste-esboco-mono-arco-depois-${width}`);
    for (const nome of ["Limpo", "Inter", "Cotovelo"]) await page.getByRole("radio", { name: nome, exact: true }).click();
    await page.waitForTimeout(700);

    // Cabeçalho e rodapé: cada botão é clicado com o Alto contraste ligado e o desenho não muda.
    const antesBotoes = pos(await cena(page, id));
    for (const nome of ["Caber na tela", "Aproximar", "Afastar"]) {
      const bt = page.getByRole("button", { name: nome }).first();
      if (await bt.count()) await bt.click();
    }
    await page.waitForTimeout(500);
    expect(pos(await cena(page, id)) === antesBotoes, "zoom e Caber na tela não mudam o desenho salvo");

    // Ação 2: o teclado, com o foco no painel (não há janela sobre o desenho): nada muda no desenho.
    await chip.focus();
    for (const key of ["Delete", "Backspace", "Escape", "Tab", "Shift+Tab", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"]) await page.keyboard.press(key);
    await page.waitForTimeout(800);
    const teclado = await cena(page, id);
    expect(teclado.length === depois.length && pos(teclado) === pos(depois) && JSON.stringify(trama(teclado)) === JSON.stringify(ESPERADO), "Delete, Backspace, Esc, Tab e setas com o foco no painel não mudam o desenho");

    // Ação 3: reabrir o desenho o mostra marcado, com as mesmas tramas.
    await page.reload();
    await page.waitForTimeout(1500);
    await painel(page, width);
    expect((await page.getByRole("radio", { name: "Alto contraste" }).getAttribute("aria-checked")) === "true", "reaberto, o desenho mostra Alto contraste marcado");

    // Ação 4: outro estilo pronto tira a paleta e devolve o traço comum.
    await page.getByRole("radio", { name: "Padrão", exact: true }).click();
    const volta = await esperar(page, id, (els) => nos(els).every((e) => e.strokeWidth !== 2));
    expect(nos(volta).every((e) => e.strokeStyle === "solid" && e.fillStyle === "solid"), "Padrão tira o Alto contraste: tudo volta a traço contínuo e fundo sólido");
    expect((await page.getByRole("radio", { name: "Forte" }).isDisabled()) === false, "e a escolha de Cor volta");
    expect((await page.getByRole("radio", { name: "Alto contraste" }).getAttribute("aria-checked")) === "false", "Alto contraste fica desmarcado");

    // Ação 5: Ctrl+Z desfaz a troca inteira, de uma vez.
    await page.getByRole("radio", { name: "Alto contraste" }).click();
    await esperar(page, id, (els) => nos(els).every((e) => e.strokeWidth === 2));
    await page.mouse.click(width > 500 ? width / 2 : width / 2, 300);
    await page.keyboard.press("Control+z");
    const desfeito = await esperar(page, id, (els) => nos(els).every((e) => e.strokeWidth !== 2));
    expect(nos(desfeito).every((e) => e.strokeStyle === "solid" && e.fillStyle === "solid"), "Ctrl+Z desfaz o Alto contraste inteiro, de uma vez");
    await ctx.close();
  }
}

// De 768 a 1100 px, com o painel aberto e fechado (o painel não muda de tamanho; a nota nova entra nele).
if (fase === "depois") {
  for (const width of [768, 900, 1100]) {
    log(`\n== ${eng} larguras ${width}`);
    const { ctx, page, id } = await desenho(width, "claro");
    const aside = await painel(page, width);
    await page.getByRole("radio", { name: "Alto contraste" }).click();
    await esperar(page, id, (els) => nos(els).every((e) => e.strokeWidth === 2));
    await caber(page);
    await page.waitForTimeout(500);
    const caixa = await aside.boundingBox();
    const aberta = await page.evaluate(() => innerWidth);
    expect(caixa && caixa.x >= 0 && caixa.x + caixa.width <= aberta + 0.5, `${width} px: o painel aberto cabe na janela (${JSON.stringify(caixa)})`);
    await shot(page, PR, `05-editor-estilo-do-diagrama-alto-contraste-depois-${width}`);
    const botao = page.getByRole("button", { name: "Estilo do diagrama" }).first();
    if (await botao.isVisible()) {
      await botao.click();
      await page.waitForTimeout(300);
      await shot(page, PR, `05-editor-estilo-do-diagrama-${tagEng}claro-alto-contraste-fechado-depois-${width}`);
    } else log(`${width} px: sem botão de abrir; o painel fica aberto nesta largura`);
    await ctx.close();
  }
}
await b.close();
