// #428 (papéis "pessoa" e "ia"): exercita no navegador, contra o app local, o que a tela faz.
//   1. Painel "Propriedades", seção Papel: oito papéis; escolher Pessoa e IA muda o papel no desenho salvo e a cor pintada.
//   2. Painel "Estilo do diagrama": cada estilo do time mostra oito pontos de cor.
//   3. Configurações > Estilo do time: oito linhas de cor; uma paleta salva com seis papéis abre (as duas novas na cor
//      padrão) e salva sem erro.
//   4. Código: `papel: pessoa` e `papel: ia` desenham com as cores novas.
//   5. Teclado com o painel Propriedades aberto e foco no papel: Delete, Backspace, Esc, Tab e setas não mudam o desenho salvo.
//   6. De 768 a 1100 px, com o painel aberto e fechado.
// Dados de teste só: o repositório é público. Uso:
//   PLAYWRIGHT_CORE=… DRAW_URL=… DRAW_PR=<n> [BROWSER=firefox|chromium|webkit] [PLAYWRIGHT_EXECUTABLE=…] node papeis-pessoa-ia.mjs [antes|depois]
import { api, base, launch, log, open, shot, themes, widths } from "./lib.mjs";
import { esperarSalvo } from "./salvo.mjs";

const eng = process.env.BROWSER ?? "firefox";
const PR = Number(process.env.DRAW_PR ?? 0);
const fase = process.argv[2] ?? "depois";
const tagEng = eng === "firefox" ? "" : `${eng}-`;
const expect = (cond, m) => {
  log(cond ? "ok   " : "FALHA", m);
  if (!cond) process.exitCode = 1;
};

const CODE = `cliente "Cliente" [papel: externo]
revisora "Revisora" [papel: pessoa]
agente "Agente" [papel: ia]
api "API" [papel: servico]
cliente > revisora : pede
revisora > agente : delega
agente > api : chama`;
const CODE_ANTES = CODE.replace("[papel: pessoa]", "[papel: destaque]").replace("[papel: ia]", "[papel: mensageria]");
const so = (process.env.DRAW_SO ?? "editor,config,larguras").split(",");
const b = await launch();

async function abrirCodigo(page) {
  const direto = page.getByRole("button", { name: "Código do diagrama" });
  if (await direto.isVisible()) return direto.click();
  await page.getByRole("button", { name: "Menu" }).click();
  await page.getByRole("menuitem", { name: "Código do diagrama" }).click();
}
const cena = async (page, id) => (await api(page, "GET", `/api/scenes/${id}`)).body.scene.elements.filter((e) => !e.isDeleted);
async function esperar(page, id, quer) {
  for (let i = 0; i < 24; i++) {
    const els = await cena(page, id);
    if (quer(els)) return els;
    await page.waitForTimeout(500);
  }
  return cena(page, id);
}
const nos = (els) => els.filter((e) => e.customData?.dsl?.k === "node");
const papeis = (els) => Object.fromEntries(nos(els).map((e) => [e.id.replace("dsl-n-", ""), e.customData?.role ?? e.customData?.dsl?.eff]));
const pos = (els) => JSON.stringify(els.map((e) => [e.id, e.x, e.y, e.width, e.height]));
async function desenho(width, theme) {
  const { ctx, page: p } = await open(b, { width, theme });
  const { body } = await api(p, "POST", "/api/scenes", { title: "Teste dos papéis pessoa e IA", elements: [] });
  await p.goto(`${base}/scene/${body.id}`);
  await abrirCodigo(p);
  await p.getByRole("textbox", { name: "Código do diagrama" }).fill(fase === "antes" ? CODE_ANTES : CODE);
  await p.getByRole("button", { name: "Aplicar" }).click();
  await esperar(p, body.id, (els) => nos(els).length === 4);
  const fechar = p.locator("aside[data-panel]").getByRole("button", { name: "Fechar painel" });
  if (await fechar.count()) await fechar.first().click();
  await p.waitForTimeout(800);
  return { ctx, page: p, id: body.id };
}
const caber = async (page) => {
  await page.getByRole("button", { name: "Caber na tela" }).click();
  await page.waitForTimeout(600);
};
async function painelEstilo(page) {
  const aside = page.getByRole("complementary", { name: "Estilo do diagrama" });
  if (!(await aside.isVisible())) await page.getByRole("button", { name: "Estilo do diagrama" }).first().click();
  await aside.waitFor();
  return aside;
}
const nome = (tela, tema, estado, w) => `${tela}-${tagEng}${tema}-${estado}-${fase}-${w}`;

for (const theme of !so.includes("editor") ? [] : (process.env.DRAW_TEMA ? [process.env.DRAW_TEMA] : themes)) {
  for (const width of (process.env.DRAW_LARGURA ? [Number(process.env.DRAW_LARGURA)] : widths)) {
    log(`\n== ${eng} ${fase} ${theme}-${width}`);
    const { ctx, page, id } = await desenho(width, theme);
    const inicial = await cena(page, id);
    if (fase === "depois") expect(JSON.stringify(papeis(inicial)) === JSON.stringify({ cliente: "externo", revisora: "pessoa", agente: "ia", api: "servico" }), `o código com papel: pessoa e papel: ia desenha os papéis: ${JSON.stringify(papeis(inicial))}`);

    // Painel Estilo do diagrama (sem nada selecionado): os pontos de cor de cada estilo do time.
    await painelEstilo(page);
    await caber(page);
    const grupo = page.getByRole("complementary", { name: "Estilo do diagrama" }).getByRole("radiogroup", { name: "Estilo do time", exact: true });
    await grupo.getByRole("radio").first().waitFor();
    await page.waitForTimeout(800);
    const pontos = await grupo.getByRole("radio").first().evaluate((el) => el.querySelectorAll("[class*='rounded-full']").length);
    log(`pontos de cor no primeiro estilo do time: ${pontos}`);
    if (fase === "depois") expect(pontos === 8, "cada estilo do time mostra oito pontos de cor");
    await shot(page, PR, nome("05-editor-estilo-do-diagrama", theme, "pontos", width));
    if (width < 768) await page.getByRole("button", { name: "Estilo do diagrama" }).first().click();

    // Selecionar tudo abre "Propriedades", com a seção Papel.
    await page.mouse.click(width / 2, 120);
    await page.keyboard.press("Control+a");
    const props = page.getByRole("complementary", { name: "Propriedades do elemento" });
    await props.waitFor();
    const chips = props.getByRole("button", { pressed: false }).filter({ hasText: /^(Externo|Serviço|Segurança|Dados|Mensageria|Destaque|Pessoa|IA)$/ });
    const rotulos = await props.locator("button[aria-pressed]").filter({ hasText: /^(Externo|Serviço|Segurança|Dados|Mensageria|Destaque|Pessoa|IA)$/ }).allInnerTexts();
    log(`papéis no painel: ${rotulos.join(", ")}`);
    expect(rotulos.length === (fase === "antes" ? 6 : 8), `o painel Propriedades lista ${fase === "antes" ? 6 : 8} papéis`);
    await shot(page, PR, nome("05-editor-propriedades-papel", theme, "aberto", width));
    void chips;

    // Ação: Pessoa, depois IA.
    if (fase === "depois") {
    const antes = await cena(page, id);
    await props.getByRole("button", { name: "Pessoa", exact: true }).click();
    let ce = await esperar(page, id, (els) => nos(els).every((e) => (e.customData?.role ?? e.customData?.dsl?.eff) === "pessoa"));
    expect(nos(ce).every((e) => (e.customData?.role ?? e.customData?.dsl?.eff) === "pessoa"), "Pessoa: todos os nós selecionados ficam com o papel pessoa");
    expect(pos(ce.filter((e) => e.customData?.dsl?.k === "node")) === pos(antes.filter((e) => e.customData?.dsl?.k === "node")), "e nenhum nó se moveu");
    expect((await props.getByRole("button", { name: "Pessoa", exact: true }).getAttribute("aria-pressed")) === "true", "o chip Pessoa fica marcado");
    await page.waitForTimeout(500);
    await shot(page, PR, nome("05-editor-propriedades-papel", theme, "pessoa", width));
    await props.getByRole("button", { name: "IA", exact: true }).click();
    ce = await esperar(page, id, (els) => nos(els).every((e) => (e.customData?.role ?? e.customData?.dsl?.eff) === "ia"));
    expect(nos(ce).every((e) => (e.customData?.role ?? e.customData?.dsl?.eff) === "ia"), "IA: todos os nós selecionados ficam com o papel ia");
    await page.waitForTimeout(500);
    await shot(page, PR, nome("05-editor-propriedades-papel", theme, "ia", width));
    const fillIA = [...new Set(nos(ce).map((e) => e.backgroundColor))];
    expect(fillIA.length === 1 && fillIA[0] === "#d9f0f2", `o fundo salvo é a cor do papel ia: ${fillIA}`);

    }

    // Teclado, com o foco no chip do papel (o painel está aberto, com tudo selecionado): o que cada tecla faz no desenho.
    // Delete e Backspace estão na lista: o painel de propriedades é de uma seleção, e a seleção é do desenho.
    // Cada leitura espera o salvamento (#553): o editor grava 1,2 s depois, e antes disso o servidor ainda tem o de antes.
    await esperarSalvo(page);
    const antesTeclas = await cena(page, id);
    const chip = props.locator("button[aria-pressed]").first();
    await chip.focus();
    expect(await chip.evaluate((el) => el === document.activeElement), "o foco está num chip do painel Propriedades antes das teclas");
    const feitas = [];
    for (const key of ["Delete", "Backspace", "Tab", "Shift+Tab", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Escape"]) {
      await page.keyboard.press(key);
      await esperarSalvo(page);
      const agora = await cena(page, id);
      if (agora.length !== antesTeclas.length || pos(agora) !== pos(antesTeclas)) {
        feitas.push(key);
        break;
      }
    }
    expect(feitas.length === 0, `teclado com o painel Propriedades aberto: ${feitas.length ? `mudou o desenho em ${feitas[0]}` : "Delete, Backspace, Tab, setas e Esc não mudaram o desenho"}`);
    log(`  (elementos antes ${antesTeclas.length}, depois ${(await cena(page, id)).length})`);
    await ctx.close();
  }
}

if (fase === "depois") {
  // Configurações > Estilo do time: oito linhas; uma paleta de seis papéis (salva antes da #428) abre e salva.
  for (const theme of !so.includes("config") ? [] : themes) {
    for (const width of widths) {
      log(`\n== ${eng} configurações ${theme}-${width}`);
      const { ctx, page } = await open(b, { width, theme });
      const atual = (await api(page, "GET", "/api/team-style")).body;
      const seis = { ...atual.style, name: "Estilo antigo de seis papéis", palette: Object.fromEntries(Object.entries(atual.style.palette).filter(([k]) => k !== "pessoa" && k !== "ia")) };
      const put = await api(page, "PUT", "/api/team-style", seis);
      expect(put.status === 200 && Object.keys(put.body.style.palette).length === 8, `PUT com seis papéis: ${put.status}, ${Object.keys(put.body?.style?.palette ?? {}).length} papéis guardados`);
      await page.goto(`${base}/?view=configuracoes`);
      await page.getByRole("heading", { name: "IA", exact: true }).waitFor();
      await page.getByRole("heading", { name: "Estilos do time" }).waitFor();
      await page.getByRole("heading", { name: "Estilos do time" }).scrollIntoViewIfNeeded();
      const linhas = await page.getByLabel(/^Nome da cor do papel /).count();
      expect(linhas === 8, `a tela de Estilo do time mostra ${linhas} linhas de cor`);
      for (const r of ["Pessoa", "IA"]) expect((await page.getByLabel(`Nome da cor do papel ${r}`).count()) === 1, `há a linha do papel ${r}`);
      expect((await page.getByLabel("Traço de Pessoa").inputValue()) === "#7a4fb5" && (await page.getByLabel("Suave de IA").inputValue()) === "#d9f0f2", "a paleta de seis abre com Pessoa e IA na cor padrão");
      await page.getByLabel("Nome da cor do papel Pessoa").scrollIntoViewIfNeeded();
      await page.getByLabel("Nome da cor do papel IA").scrollIntoViewIfNeeded();
      await page.waitForTimeout(300);
      await shot(page, PR, nome("03-workspace-estilo-do-time", theme, "oito-papeis", width));
      await page.getByLabel("Nome da cor do papel IA").fill("Agente");
      await page.getByRole("button", { name: "Salvar estilo" }).click();
      await page.getByText("Estilo salvo.").waitFor();
      const salvo = (await api(page, "GET", "/api/team-style")).body.style;
      expect(salvo.palette.ia.name === "Agente" && Object.keys(salvo.palette).length === 8, "salvar a paleta aberta funciona, sem erro, e guarda os oito papéis");
      await api(page, "PUT", "/api/team-style", { ...atual.style });
      await ctx.close();
    }
  }
  // De 768 a 1100 px, painel Propriedades aberto e fechado.
  for (const width of !so.includes("larguras") ? [] : [768, 900, 1100]) {
    log(`\n== ${eng} larguras ${width}`);
    const { ctx, page } = await desenho(width, "claro");
    await page.mouse.click(width / 2, 120);
    await page.keyboard.press("Control+a");
    const props = page.getByRole("complementary", { name: "Propriedades do elemento" });
    await props.waitFor();
    await page.waitForTimeout(400);
    const caixa = await props.boundingBox();
    const w = await page.evaluate(() => innerWidth);
    expect(caixa && caixa.x >= 0 && caixa.x + caixa.width <= w + 0.5, `${width} px: o painel Propriedades aberto cabe na janela (${JSON.stringify(caixa)})`);
    const ultimo = await props.getByRole("button", { name: "IA", exact: true }).boundingBox();
    expect(ultimo && ultimo.x >= 0 && ultimo.x + ultimo.width <= w + 0.5, `${width} px: o chip IA está inteiro na janela`);
    await shot(page, PR, `05-editor-propriedades-papel-${tagEng}claro-aberto-depois-${width}`);
    await page.keyboard.press("Escape");
    await page.waitForTimeout(400);
    log(`${width} px: depois de Esc o painel Propriedades ${(await props.count()) ? "continua" : "fechou"}`);
    await page.mouse.click(width / 2, 760);
    await page.waitForTimeout(400);
    log(`${width} px: depois de um clique no desenho vazio o painel Propriedades ${(await props.count()) ? "continua" : "fechou"}`);
    await shot(page, PR, `05-editor-propriedades-papel-${tagEng}claro-fechado-depois-${width}`);
    await ctx.close();
  }
}
await b.close();
