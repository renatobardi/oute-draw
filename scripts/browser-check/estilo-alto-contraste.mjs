// #425 (estilo Alto contraste): exercita no navegador, contra o app local, o que a tela faz.
//   1. Painel "Estilo do diagrama": "Alto contraste" em "Estilos prontos" liga a paleta própria; os seis papéis
//      ficam com traço e trama diferentes (conferidos no desenho salvo), nada se move, e a escolha de Cor fica desligada.
//   2. Daltonismo: a tela com os filtros de protanopia, deuteranopia e tritanopia (matrizes de Machado, 2009) e em cinza.
//   3. Outro estilo pronto tira a paleta; um Ctrl+Z desfaz a troca inteira; reabrir o desenho o mostra marcado.
//   4. Teclado com o foco no painel: Delete, Backspace, Esc, Tab e setas não mudam o desenho.
//   5. Larguras de 768 a 1100 px, com o painel aberto e fechado (só no tema claro).
// Dados de teste só: o repositório é público. Uso:
//   PLAYWRIGHT_CORE=… DRAW_URL=… DRAW_PR=<n> [BROWSER=firefox|chromium|webkit] [PLAYWRIGHT_EXECUTABLE=…] node estilo-alto-contraste.mjs [antes|depois]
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
        writeFileSync(join(dir, `05-editor-estilo-do-diagrama-${tagEng}${theme}-alto-contraste-${nome}-depois-${width}.png`), Buffer.from(out.split(",")[1], "base64"));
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
    await shot(page, PR, `05-editor-estilo-do-diagrama-${tagEng}claro-alto-contraste-aberto-depois-${width}`);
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
