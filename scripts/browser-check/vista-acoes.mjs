// #447: as ações da tela do editor que o PR muda, uma a uma, no app local: o campo Vista do painel de código (trocar, ver o código e
// o desenho mudarem, e o campo desligado na sequência), o "Aplicar" de um código que já traz `estilo vista`, o aviso de blocos demais
// (mais de 15) no painel de código e, no painel "Estilo do diagrama", a linha Vista de 768 a 1100 px com o painel aberto e fechado
// (a linha tem de estar à vista e receber o clique, sem nada por cima). Cada janela diz como fecha: o painel de código fecha pelo
// botão "Fechar painel"; Esc e clique fora não o fecham (é um painel ao lado do desenho, não uma janela sobre ele).
// Uso: DRAW_PR=<n> BROWSER=chromium|webkit|firefox node vista-acoes.mjs   (DRAW_LARGURA para uma largura só)
import { api, base, launch, log, open, shot } from "./lib.mjs";

const PR = Number(process.env.DRAW_PR ?? 0);
const LARGURAS = process.env.DRAW_LARGURA ? [Number(process.env.DRAW_LARGURA)] : [1280, 390, 768, 900, 1100];
let falhas = 0;
const confere = (ok, texto, extra = "") => {
  if (!ok) falhas++;
  log(`${ok ? "ok" : "FALHA"}: ${texto}${extra ? ` (${extra})` : ""}`);
};

const SIMPLES = `a "Entrada" [icone: usuario]
b "Serviço" [icone: servidor]
c "Banco" [icone: banco, papel: dados]
a > b > c
`;
const MUITOS = `estilo vista: isometrica\n${Array.from({ length: 16 }, (_, i) => `n${i} "No ${i}"`).join("\n")}\n${Array.from({ length: 15 }, (_, i) => `n${i} > n${i + 1}`).join("\n")}\n`;

const b = await launch();
for (const width of LARGURAS) {
  log(`--- ${width} px`);
  const { ctx, page } = await open(b, { width, theme: "claro" });
  const id = (await api(page, "POST", "/api/scenes", { title: "Vista, ações", elements: [] })).body.id;
  // O desenho salvo, quando `ate` (se vier) diz que chegou: o servidor grava um instante depois do gesto.
  const salvo = async (ate = () => true) => {
    let last = "";
    let igual = 0;
    let elements = [];
    for (let i = 0; i < 60 && !(igual >= 2 && ate(elements.filter((e) => !e.isDeleted))); i++) {
      elements = (await api(page, "GET", `/api/scenes/${id}`)).body.scene.elements;
      const now = JSON.stringify(elements.map((e) => [e.id, e.version]));
      igual = now === last ? igual + 1 : 0;
      last = now;
      await page.waitForTimeout(400);
    }
    return elements.filter((e) => !e.isDeleted);
  };
  const blocos = (els) => els.filter((e) => e.customData?.dsl?.k === "node" && e.customData.dsl.iso === 1).length;
  const nos = (els) => els.filter((e) => e.customData?.dsl?.k === "node").length;
  await page.goto(`${base}/scene/${id}`);
  const painelDeCodigo = async () => {
    if (await page.getByRole("button", { name: "Código do diagrama" }).isVisible()) await page.getByRole("button", { name: "Código do diagrama" }).click();
    else {
      await page.getByRole("button", { name: "Menu" }).click();
      await page.getByRole("menuitem", { name: "Código do diagrama" }).click();
    }
    await page.getByRole("textbox", { name: "Código do diagrama" }).waitFor();
  };
  const campoDoCodigo = () => page.getByRole("textbox", { name: "Código do diagrama" });
  const aplicar = async () => {
    await page.getByRole("button", { name: "Aplicar" }).click();
    await page.getByRole("button", { name: "Aplicar" }).waitFor({ timeout: 60000 });
  };
  const vistaCampo = () => page.getByRole("combobox", { name: /^Vista/ });

  // 1. Painel de código: o campo Vista troca a vista e o código; um "Aplicar" de código com a chave escrita também.
  await painelDeCodigo();
  await campoDoCodigo().fill(SIMPLES);
  await aplicar();
  let els = await salvo((l) => nos(l) === 3);
  confere(nos(els) === 3 && blocos(els) === 0, "código plano aplicado: 3 nós, nenhum bloco");
  confere((await vistaCampo().inputValue()) === "flat", "campo Vista mostra Plana");
  await vistaCampo().selectOption("isometric");
  await page.getByRole("button", { name: "Aplicar" }).waitFor({ timeout: 60000 });
  await page.waitForTimeout(1500);
  els = await salvo((l) => blocos(l) === 3);
  confere(blocos(els) === 3, "campo Vista → Isométrica: os 3 nós viraram blocos", `${blocos(els)} blocos`);
  confere(/^estilo vista: isometrica$/m.test(await campoDoCodigo().inputValue()), "campo Vista → Isométrica: o código ganhou `estilo vista: isometrica`");
  await shot(page, PR, `05-editor-vista-campo-codigo-isometrica-${width}`);
  await vistaCampo().selectOption("flat");
  await page.getByRole("button", { name: "Aplicar" }).waitFor({ timeout: 60000 });
  await page.waitForTimeout(1500);
  els = await salvo((l) => blocos(l) === 0 && nos(l) === 3);
  confere(blocos(els) === 0 && nos(els) === 3 && !els.some((e) => e.customData?.dsl?.k === "nside"), "campo Vista → Plana: sem blocos, os 3 nós como antes");
  await campoDoCodigo().fill(`estilo vista: isometrica\n${SIMPLES}`);
  await aplicar();
  els = await salvo((l) => blocos(l) === 3);
  confere(blocos(els) === 3, "Aplicar de um código com `estilo vista: isometrica`: 3 blocos");
  await campoDoCodigo().fill(`sequencia\n${SIMPLES.split("\n")[0]}\n${SIMPLES.split("\n")[1]}\na > b : oi\n`);
  await aplicar();
  confere(await vistaCampo().isDisabled(), "na sequência o campo Vista fica desligado");
  // No painel "Estilo do diagrama" (quando está à vista) a Isométrica também fica desligada, com a explicação.
  const estilo = page.getByRole("complementary", { name: "Estilo do diagrama" });
  if (await estilo.isVisible()) {
    await page.waitForTimeout(500);
    const iso = estilo.getByRole("radiogroup", { name: "Vista" }).getByRole("radio", { name: "Isométrica" });
    confere((await iso.isDisabled()) && /A sequência não tem vista isométrica/.test(await estilo.textContent()), "na sequência a Isométrica do painel Estilo do diagrama fica desligada, com a explicação");
  } else log("painel Estilo do diagrama fechado nesta largura: a Isométrica desligada da sequência não foi vista aí");
  await campoDoCodigo().fill(`estilo vista: isometrica\nsequencia\na\nb\na > b : oi\n`);
  await page.getByRole("button", { name: "Aplicar" }).click();
  await page.getByRole("button", { name: "Aplicar" }).waitFor({ timeout: 60000 });
  const erro = await page.getByRole("alert").textContent();
  confere(/Linha 1, coluna 15: A vista isométrica não vale na sequência/.test(erro ?? ""), "sequência com `estilo vista: isometrica` é recusada, com linha e coluna", erro?.slice(0, 90));

  // 2. Mais de 15 blocos: o painel mostra o aviso.
  await campoDoCodigo().fill(MUITOS);
  await aplicar();
  const avisos = await page.locator("ul.text-muted-foreground li").allTextContents();
  confere(avisos.some((t) => /16 blocos: acima de 15/.test(t)), "16 blocos: o painel de código mostra o aviso", avisos.join(" | ").slice(0, 120));
  await shot(page, PR, `05-editor-vista-aviso-blocos-${width}`);

  // 3. Como o painel de código fecha: botão; Esc e clique fora não o fecham.
  await page.keyboard.press("Escape");
  log(`observado: Esc com o painel de código aberto ${(await campoDoCodigo().isVisible()) ? "NÃO fecha" : "fecha"}`);
  if (await campoDoCodigo().isVisible()) {
    await page.mouse.click(width - 15, width < 500 ? 250 : 700);
    log(`observado: clique fora do painel de código ${(await campoDoCodigo().isVisible()) ? "NÃO fecha" : "fecha"}`);
  }
  const fechar = page.locator("aside[data-panel]").getByRole("button", { name: "Fechar painel" });
  if (await campoDoCodigo().isVisible()) {
    await fechar.first().click();
    await page.waitForTimeout(400);
  }
  confere(!(await campoDoCodigo().isVisible()), "botão Fechar painel: fecha (ou já estava fechado)");

  // 4. A linha Vista do painel "Estilo do diagrama": à vista e clicável, com o painel aberto e fechado (a 390 px e de 768 a 1100 px o painel abre por um botão).
  await page.keyboard.press("Escape");
  const painel = page.getByRole("complementary", { name: "Estilo do diagrama" });
  const botao = page.getByRole("button", { name: "Estilo do diagrama" });
  for (const estado of ["aberto", "fechado"]) {
    if (estado === "aberto" && !(await painel.isVisible()) && (await botao.isVisible())) await botao.click();
    if (estado === "fechado" && (await botao.isVisible()) && (await painel.isVisible())) await botao.click();
    await page.waitForTimeout(300);
    if (estado === "fechado" && !(await botao.isVisible())) continue; // painel sempre aberto nesta largura
    if (estado === "fechado") {
      confere(!(await painel.isVisible()), `${width} px, painel ${estado}: a linha Vista não aparece`);
      continue;
    }
    const radio = painel.getByRole("radiogroup", { name: "Vista" }).getByRole("radio", { name: "Plana" });
    const box = await radio.boundingBox();
    const topo = box ? await page.evaluate(([x, y]) => { const el = document.elementFromPoint(x, y); return el?.closest("[role=radio]")?.textContent ?? el?.tagName; }, [box.x + box.width / 2, box.y + box.height / 2]) : null;
    confere(!!box && box.x >= 0 && box.x + box.width <= width && topo === "Plana", `${width} px, painel ${estado}: a linha Vista cabe na tela e recebe o clique`, JSON.stringify([box && Math.round(box.x), box && Math.round(box.width), topo]));
    await shot(page, PR, `05-editor-vista-painel-${estado}-${width}`);
  }

  await api(page, "DELETE", `/api/scenes/${id}`);
  await ctx.close();
}
await b.close();
log(falhas ? `${falhas} falha(s)` : "tudo ok");
process.exit(falhas ? 1 : 0);
