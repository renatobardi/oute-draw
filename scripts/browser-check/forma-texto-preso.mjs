// #383: o que a prova das formas deixava de fora. Texto preso por contêiner (`containerId`) a um losango e a uma elipse,
// criado na tela (Enter com a forma selecionada, e duplo clique), que segue a forma ao mover e ao redimensionar; o
// teclado com uma janela aberta ("Exportar imagem" e "Atalhos"), sem mudar nada atrás dela; e as capturas de losango e
// elipse no tema escuro a 1280 e 390 px e a 768, 900 e 1100 px com o painel de código aberto e fechado.
// Uso: DRAW_PR=<n> [BROWSER=firefox|chromium|webkit] [DRAW_SO=texto,janela,capturas] node forma-texto-preso.mjs
// O WebKit sem tela junta movimentos de mouse seguidos: o arrasto espera dois quadros entre os pontos, e cada gesto é
// conferido no desenho salvo antes de medir o texto.
import { api, base, engine, launch, log, open, shot } from "./lib.mjs";

const PR = Number(process.env.DRAW_PR ?? 0);
const SO = (process.env.DRAW_SO ?? "texto,janela,capturas").split(",");
let falhas = 0;
const confere = (ok, texto, extra = "") => {
  if (!ok) falhas++;
  log(`${ok ? "ok" : "FALHA"}: ${texto}${extra ? ` (${extra})` : ""}`);
};

const quadros = (page) => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
const arrasta = async (page, [x1, y1], [x2, y2], passos = 6) => {
  await page.mouse.move(x1, y1);
  await quadros(page);
  await page.mouse.down();
  await quadros(page);
  for (let i = 1; i <= passos; i++) {
    await page.mouse.move(x1 + ((x2 - x1) * i) / passos, y1 + ((y2 - y1) * i) / passos);
    await quadros(page);
  }
  await page.mouse.up();
  await page.waitForTimeout(400);
};

/** O desenho salvo, depois de o editor parar de gravar (a gravação sai até ~2 s depois do gesto). */
const salvo = async (page, id) => {
  await page.waitForTimeout(2600);
  let last = "";
  let elements = [];
  for (let i = 0; i < 20; i++) {
    elements = (await api(page, "GET", `/api/scenes/${id}`)).body.scene.elements.filter((e) => !e.isDeleted);
    const now = retrato(elements);
    if (now === last) break;
    last = now;
    await page.waitForTimeout(600);
  }
  return elements;
};
const retrato = (els) => JSON.stringify(els.map((e) => [e.id, e.x, e.y, e.width, e.height, e.version]).sort());

const abrir = async (b, { width = 1280, theme = "claro", title }) => {
  const { ctx, page } = await open(b, { width, theme });
  // O `document` que falta no worker de recorte das fontes, ao abrir "Exportar imagem" no WebKit e no Firefox, é a #492:
  // fica no log e não conta como falha daqui.
  page.on("pageerror", (e) => {
    if (/document is not defined|variable: document/.test(e.message)) log(`info: erro de página já conhecido (#492): ${e.message.split("\n")[0].slice(0, 80)}`);
    else confere(false, "erro na página", e.message.slice(0, 160));
  });
  const id = (await api(page, "POST", "/api/scenes", { title, elements: [] })).body.id;
  await page.goto(`${base}/scene/${id}`);
  await page.locator("canvas").first().waitFor();
  await page.waitForTimeout(1500);
  return { ctx, page, id };
};

/** Texto preso: aponta para a forma, a forma o lista, e o centro dele está no centro da forma. */
const preso = (elements, formaId, texto, momento) => {
  const forma = elements.find((e) => e.id === formaId);
  const t = elements.find((e) => e.type === "text" && e.containerId === formaId);
  const listado = !!t && (forma.boundElements ?? []).some((x) => x.id === t.id);
  const dx = t ? t.x + t.width / 2 - forma.x - forma.width / 2 : NaN;
  const dy = t ? t.y + t.height / 2 - forma.y - forma.height / 2 : NaN;
  confere(listado && t.text.replace(/\n/g, "") === texto.replace(/\n/g, "") && Math.abs(dx) <= 2 && Math.abs(dy) <= 2, `${momento}: o texto preso à forma, no centro dela`, t ? `"${t.text.replace(/\n/g, "⏎")}" a ${dx.toFixed(1)},${dy.toFixed(1)} do centro; forma ${forma.width.toFixed(0)}×${forma.height.toFixed(0)} em ${forma.x.toFixed(0)},${forma.y.toFixed(0)}` : "nenhum texto com containerId da forma");
};

const b = await launch();
log(`== ${engine} ${b.version()}`);

// (b) texto preso por contêiner: a forma desenhada com a ferramenta, o texto criado por Enter ou por duplo clique.
if (SO.includes("texto")) {
  for (const [tipo, tecla] of [["diamond", "d"], ["ellipse", "o"]]) {
    for (const modo of ["Enter", "duplo clique"]) {
      const rotulo = `${tipo}, ${modo}`;
      const s = await abrir(b, { title: `Texto preso ${rotulo}` });
      const { page } = s;
      await page.keyboard.press(tecla);
      await arrasta(page, [560, 280], [800, 440]);
      let els = await salvo(page, s.id);
      const forma = els.find((e) => e.type === tipo);
      confere(!!forma, `${rotulo}: a ferramenta desenhou a forma`, forma ? `${forma.width.toFixed(0)}×${forma.height.toFixed(0)}` : `${els.map((e) => e.type)}`);
      if (!forma) { await s.ctx.close(); continue; }
      const off = [560 - forma.x, 280 - forma.y]; // tela = cena + deslocamento (zoom 100%)
      const centro = (f) => [f.x + f.width / 2 + off[0], f.y + f.height / 2 + off[1]];
      if (modo === "Enter") await page.keyboard.press("Enter");
      else {
        await page.keyboard.press("Escape");
        await page.mouse.dblclick(...centro(forma));
      }
      const editor = page.locator("textarea.excalidraw-wysiwyg");
      await editor.waitFor({ timeout: 5000 }).catch(() => {});
      confere(await editor.isVisible(), `${rotulo}: o editor de texto abre`);
      await page.keyboard.type("Aprovado?");
      await page.keyboard.press("Escape");
      await page.keyboard.press("Escape");
      els = await salvo(page, s.id);
      preso(els, forma.id, "Aprovado?", `${rotulo}, criado`);
      await shot(page, PR, `05-editor-forma-claro-texto-preso-${tipo === "diamond" ? "losango" : "elipse"}-criado-1280`);

      // Mover: arrasta pelo centro (o texto preso seleciona a forma).
      const antes = els.find((e) => e.id === forma.id);
      const c = centro(antes);
      await page.mouse.click(...c);
      await page.waitForTimeout(400);
      await arrasta(page, c, [c[0] + 160, c[1] + 90]);
      els = await salvo(page, s.id);
      const movida = els.find((e) => e.id === forma.id);
      const andou = [movida.x - antes.x, movida.y - antes.y];
      confere(Math.abs(andou[0] - 160) < 3 && Math.abs(andou[1] - 90) < 3, `${rotulo}: o arrasto moveu a forma`, andou.map((v) => v.toFixed(0)).join(","));
      preso(els, forma.id, "Aprovado?", `${rotulo}, movido`);

      // Redimensionar pela alça do canto de baixo à direita.
      await page.keyboard.press("Escape");
      await page.mouse.click(...centro(movida));
      await page.waitForTimeout(400);
      const alca = [movida.x + movida.width + off[0] + 6, movida.y + movida.height + off[1] + 6];
      await arrasta(page, alca, [alca[0] + 100, alca[1] + 60]);
      els = await salvo(page, s.id);
      const maior = els.find((e) => e.id === forma.id);
      confere(maior.width > movida.width + 50 && maior.height > movida.height + 30, `${rotulo}: a alça redimensionou a forma`, `${movida.width.toFixed(0)}×${movida.height.toFixed(0)} → ${maior.width.toFixed(0)}×${maior.height.toFixed(0)}`);
      preso(els, forma.id, "Aprovado?", `${rotulo}, redimensionado`);
      await shot(page, PR, `05-editor-forma-claro-texto-preso-${tipo === "diamond" ? "losango" : "elipse"}-redimensionado-1280`);

      // Um Ctrl+Z desfaz o redimensionamento com o texto junto.
      await page.keyboard.press("Control+z");
      els = await salvo(page, s.id);
      const desfeito = els.find((e) => e.id === forma.id);
      confere(Math.abs(desfeito.width - movida.width) < 1 && Math.abs(desfeito.height - movida.height) < 1, `${rotulo}: Ctrl+Z volta o tamanho`, `${desfeito.width.toFixed(0)}×${desfeito.height.toFixed(0)}`);
      preso(els, forma.id, "Aprovado?", `${rotulo}, depois de desfazer`);

      await api(page, "DELETE", `/api/scenes/${s.id}`);
      await s.ctx.close();
    }
  }
}

const fluxo = `estilo direcao: baixo
inicio "Pedido recebido" [forma: terminal]
ok "Aprovado?" [forma: decisao]
fim "Concluído" [forma: terminal]
inicio > ok
ok > fim : sim
`;

const painelCodigo = async (page) => {
  const botao = page.getByRole("button", { name: "Código do diagrama" });
  if (await botao.isVisible()) await botao.click();
  else {
    await page.getByRole("button", { name: "Menu" }).click();
    await page.getByRole("menuitem", { name: "Código do diagrama" }).click();
  }
  await page.getByRole("textbox", { name: "Código do diagrama" }).waitFor();
};
const fecharPaineis = async (page) => {
  const f = page.locator("aside[data-panel]").getByRole("button", { name: "Fechar painel" });
  while (await f.first().isVisible().catch(() => false)) {
    await f.first().click();
    await page.waitForTimeout(300);
  }
};
const desenharFluxo = async (page) => {
  await painelCodigo(page);
  await page.getByRole("textbox", { name: "Código do diagrama" }).fill(fluxo);
  await page.getByRole("button", { name: "Aplicar" }).click();
  await page.getByRole("button", { name: "Aplicar" }).waitFor({ timeout: 60000 });
  await page.waitForTimeout(800);
  await fecharPaineis(page);
};
const caber = async (page) => {
  await page.evaluate(() => document.querySelector(".engine-canvas .excalidraw")?.focus());
  await page.keyboard.press("Shift+Digit1");
  await page.waitForTimeout(900);
};

// (a) o teclado com uma janela aberta: o diagrama inteiro selecionado, nada muda atrás da janela.
if (SO.includes("janela")) {
  for (const width of [1280, 390]) {
    for (const nome of ["Exportar imagem", "Atalhos"]) {
      const rotulo = `${width} px, janela "${nome}"`;
      const s = await abrir(b, { width, title: `Janela ${nome}` });
      const { page } = s;
      await desenharFluxo(page);
      await caber(page);
      await page.keyboard.press("Control+a");
      await page.waitForTimeout(400);
      await fecharPaineis(page); // a 390 px a folha "Propriedades" abre com a seleção
      const antes = await salvo(page, s.id);
      confere(antes.some((e) => e.type === "diamond") && antes.some((e) => e.type === "ellipse"), `${rotulo}: o desenho tem losango e elipse`);
      const dlg = page.getByRole("dialog", { name: nome === "Atalhos" ? "Atalhos" : /Exportar imagem/ });
      const abre = async () => {
        if (nome === "Atalhos") {
          await page.evaluate(() => document.querySelector(".engine-canvas .excalidraw")?.focus());
          await page.keyboard.press("?");
        } else {
          await page.getByRole("button", { name: "Menu" }).click();
          await page.getByRole("menuitem", { name: /Exportar imagem/ }).click();
        }
        await dlg.waitFor();
      };
      await abre();
      const teclas = ["Delete", "Backspace", "Tab", "Tab", "Shift+Tab", "ArrowRight", "ArrowDown", "ArrowLeft", "ArrowUp", "Shift+ArrowRight", "Shift+ArrowDown", "Delete"];
      for (const k of teclas) await page.keyboard.press(k);
      const depois = await salvo(page, s.id);
      confere(retrato(depois) === retrato(antes), `${rotulo}: ${[...new Set(teclas)].join(", ")} não mudam o desenho atrás dela`, `${antes.length} → ${depois.length} elementos`);
      confere(await dlg.isVisible(), `${rotulo}: segue aberta depois das teclas`);
      const foco = await dlg.evaluate((d) => d.contains(document.activeElement));
      confere(foco, `${rotulo}: o foco está dentro da janela`);
      await shot(page, PR, `05-editor-forma-claro-janela-${nome === "Atalhos" ? "atalhos" : "exportar"}-depois-${width}`);
      await page.keyboard.press("Escape");
      await page.waitForTimeout(400);
      confere(!(await dlg.isVisible()), `${rotulo}: Esc fecha`);
      const fim = await salvo(page, s.id);
      confere(retrato(fim) === retrato(antes), `${rotulo}: Esc não muda o desenho`);
      await api(page, "DELETE", `/api/scenes/${s.id}`);
      await s.ctx.close();
    }
  }
}

// (c) capturas no tema escuro.
if (SO.includes("capturas")) {
  for (const width of [1280, 1100, 900, 768, 390]) {
    const s = await abrir(b, { width, theme: "escuro", title: "Forma do nó, escuro" });
    const { page } = s;
    await desenharFluxo(page);
    await caber(page);
    const els = await salvo(page, s.id);
    confere(els.some((e) => e.type === "diamond") && els.filter((e) => e.type === "ellipse").length === 2, `${width} px, escuro: losango e duas elipses no desenho salvo`);
    await shot(page, PR, `05-editor-forma-escuro-fechado-${width}`);
    if ([1100, 900, 768].includes(width)) {
      await painelCodigo(page);
      await page.waitForTimeout(900);
      await caber(page); // com o painel aberto o desenho se ajusta à área que sobra
      await shot(page, PR, `05-editor-forma-escuro-aberto-${width}`);
      const painel = await page.locator("aside[data-panel]").first().boundingBox();
      log(`info: ${width} px: painel aberto em x=${painel.x.toFixed(0)}, largura ${painel.width.toFixed(0)} de ${width}`);
      await fecharPaineis(page);
      confere(!(await page.getByRole("textbox", { name: "Código do diagrama" }).isVisible()), `${width} px: o painel de código fecha pelo botão "Fechar painel"`);
    }
    await api(page, "DELETE", `/api/scenes/${s.id}`);
    await s.ctx.close();
  }
}

await b.close();
log(falhas ? `${falhas} falha(s)` : "tudo ok");
process.exit(falhas ? 1 : 0);
