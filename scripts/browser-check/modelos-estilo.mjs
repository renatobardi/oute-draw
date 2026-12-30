// #415 (os seis modelos de antes no sistema de estilo), no navegador, contra o app local:
//  1. "Novo desenho" e a etapa de estilo (Arquitetura e Modelo de dados), a 1280 e 390 px;
//  2. cada um dos seis cria o desenho; capturas a 1280 e 390 px;
//  3. (depois) "Estilo do diagrama" > Cor "Forte" e "Contorno": a pintura muda, nada se move, e Ctrl+Z volta;
//  4. (depois) arrastar uma caixa leva o texto e a seta (seta presa, texto preso e grupo), medido no desenho salvo;
//  5. (depois) os botões de "Novo desenho", como ele fecha e o teclado com ele aberto;
//  6. (depois) o cartão do canvas vazio ("Usar um modelo", pede o app com a chave de IA posta, mesmo falsa) põe cada um dos seis;
//  7. (depois) o painel de estilo num desenho à mão, a 390 px e de 768 a 1100 px;
//  8. (depois) redimensionar uma caixa leva o texto e a seta presa;
//  9. (depois) o painel de código de Arquitetura e Fluxo recém-criados, "Em branco" e "Desenhar";
// 10. os seis e "Novo desenho" no tema escuro (`DRAW_FASE=antes` contra um app de antes do #544);
// 11. pintura misturada num desenho à mão: nenhuma cor marcada, e "Pastel" repinta (`antes` contra o #544);
// 12. (depois) Sequência: descer além do fim da linha, reabrir, mensagem movida com desvio e duas pessoas ao mesmo tempo.
// Uso: PLAYWRIGHT_CORE=… DRAW_URL=… DRAW_PR=<n> [BROWSER=firefox|chromium|webkit] [DRAW_FASE=antes|depois] [DRAW_SO=1,2,3] node modelos-estilo.mjs
// Dados de teste só: o repositório é público.
import { api, base, launch, log, open, shot } from "./lib.mjs";
import { TEXTOS } from "./modelos-estilo-textos.mjs";
import { box, group, node } from "../../web/src/models/build.ts";

const PR = Number(process.env.DRAW_PR ?? 0);
const FASE = process.env.DRAW_FASE ?? "depois";
const SO = (process.env.DRAW_SO ?? "1,2,3,4,5,6,7,8,9,10,11,12").split(",");
const SEIS = [
  ["Arquitetura", "arquitetura"], ["Fluxo", "fluxo"], ["Sequência", "sequencia"],
  ["Modelo de dados", "modelo-de-dados"], ["Roadmap", "roadmap"], ["Retro", "retro"],
];
let falhas = 0;
const confere = (ok, texto, extra = "") => {
  if (!ok) falhas++;
  log(`${ok ? "ok" : "FALHA"}: ${texto}${extra ? ` (${extra})` : ""}`);
};

const b = await launch();
const nova = async (width) => {
  const x = await open(b, { width, theme: "claro" });
  x.page.on("pageerror", (e) => confere(false, "erro na página", e.message.slice(0, 160)));
  return x;
};
const dialogo = async (page) => {
  await page.goto(`${base}/`);
  await page.getByRole("button", { name: "Novo desenho" }).first().click();
  await page.locator("dialog[open]").waitFor();
  await page.waitForTimeout(1200);
};
const cartao = (page, nome) => page.locator("dialog[open] [role=group][aria-label=Modelos] button").filter({ has: page.getByText(nome, { exact: true }) });
const todos = async (page, id) => (await api(page, "GET", `/api/scenes/${id}`)).body.scene.elements.filter((e) => !e.isDeleted);
/** O desenho salvo, quando para de mudar. */
const salvo = async (page, id, pronto = (els) => els.length > 0) => {
  let last = "";
  let igual = 0;
  let els = [];
  for (let i = 0; i < 60 && !(igual >= 3 && pronto(els)); i++) {
    els = await todos(page, id);
    const now = JSON.stringify(els.map((e) => [e.id, e.x, e.y, e.version]));
    igual = now === last ? igual + 1 : 0;
    last = now;
    await page.waitForTimeout(400);
  }
  return els;
};
const idDe = (page) => page.url().split("/scene/")[1]?.split(/[/?#]/)[0];
const abrir = async (page, id) => {
  await page.goto(`${base}/scene/${id}`);
  await page.locator("canvas").first().waitFor();
  await page.waitForTimeout(1800);
};

const criados = {};
const criar = async (page, nome) => {
  await dialogo(page);
  await cartao(page, nome).click();
  await page.getByRole("button", { name: "Criar desenho" }).click();
  await page.waitForURL(/\/scene\//);
  const id = idDe(page);
  await salvo(page, id, (e) => e.length >= 5);
  return id;
};

if (SO.includes("1")) {
  log("-- 1. Novo desenho e a etapa de estilo");
  for (const width of [1280, 390]) {
    const { ctx, page } = await nova(width);
    await dialogo(page);
    await shot(page, PR, `03-workspace-novo-desenho-${FASE}-${width}`);
    for (const [nome, slug] of [["Arquitetura", "arquitetura"], ["Modelo de dados", "modelo-de-dados"]]) {
      await cartao(page, nome).click();
      await page.waitForTimeout(800);
      const forte = page.getByRole("button", { name: "Voltar aos modelos" });
      confere(await forte.isVisible(), `${width} px: "${nome}" abre a etapa de estilo`);
      log(`visto: ${width} px, ${nome}: ${(await page.locator("dialog[open] [role=status]").last().textContent()).trim()}`);
      await shot(page, PR, `03-workspace-novo-desenho-estilo-${slug}-${FASE}-${width}`);
      await forte.click();
      await page.waitForTimeout(500);
    }
    await ctx.close();
  }
}

// Desenho à mão, com formas que têm papel: a Retro de antes da grade (#444), coluna por coluna. Hoje os seis são código
// (#443, #444), e é este desenho que já está salvo na conta de quem usou o modelo antigo.
const coluna = (papel, titulo, x) => group([...node(papel, titulo, x, 0, 200, 56), box(papel, x, 56, 200, 264)]);
const criarAMao = async (page) => {
  const elements = [...coluna("dados", "Bom", 0), ...coluna("mensageria", "A melhorar", 224), ...coluna("destaque", "Ações", 448)].map((e) => ({ version: 1, versionNonce: 1, isDeleted: false, ...e }));
  const { body } = await api(page, "POST", "/api/scenes", { title: "Retro à mão", elements });
  await abrir(page, body.id);
  await salvo(page, body.id);
  return body.id;
};

if (SO.some((s) => ["2", "3", "4"].includes(s))) {
  log("-- 2. cada um dos seis cria o desenho");
  for (const [nome, slug] of SEIS) {
    const { ctx, page } = await nova(1280);
    const id = (criados[slug] = await criar(page, nome));
    await abrir(page, id);
    const els = await salvo(page, id);
    confere(els.length >= 5, `"${nome}": desenho criado`, `${els.length} elementos`);
    // "PK" e "FK" da tabela (#443) saem em Mono, de propósito.
    confere(els.filter((e) => e.type === "text" && !["gname", "gpill", "nkey"].includes(e.customData?.dsl?.k)).every((e) => FASE !== "depois" || e.fontFamily === 6), `"${nome}": textos em Inter (fora o nome do grupo e as marcas PK/FK)`);
    await shot(page, PR, `05-editor-${slug}-${FASE}-1280`);
    await page.setViewportSize({ width: 390, height: 844 });
    await abrir(page, id);
    await shot(page, PR, `05-editor-${slug}-${FASE}-390`);
    await ctx.close();
  }
}

const geometria = (els) => JSON.stringify(els.map((e) => [e.id, e.x, e.y, e.width, e.height, e.points]).sort());
const pintura = (els) => new Map(els.map((e) => [e.id, `${e.strokeColor} ${e.backgroundColor}`]));
const FORMAS = ["rectangle", "diamond", "ellipse"];

if (SO.includes("3") && FASE === "depois") {
  log("-- 3. Cor no painel de estilo");
  for (const [nome, slug] of SEIS) {
    const { ctx, page } = await nova(1280);
    const id = criados[slug];
    await abrir(page, id);
    const antes = await salvo(page, id);
    // A 1280 px o painel já está à vista, sem botão.
    const aside = page.getByRole("complementary", { name: "Estilo do diagrama" });
    await aside.waitFor();
    for (const cor of ["Forte", "Contorno"]) {
      await aside.getByRole("button", { name: cor, exact: true }).or(aside.getByRole("radio", { name: cor, exact: true })).first().click();
      await page.waitForTimeout(1500);
      const agora = await salvo(page, id);
      const formas = agora.filter((e) => FORMAS.includes(e.type) && !["epill", "gpill"].includes(e.customData?.dsl?.k));
      const p = pintura(antes);
      const mudou = formas.filter((e) => p.get(e.id) !== `${e.strokeColor} ${e.backgroundColor}`).length;
      confere(mudou === formas.length, `"${nome}", ${cor}: toda forma mudou de pintura`, `${mudou}/${formas.length}`);
      confere(geometria(agora) === geometria(antes), `"${nome}", ${cor}: nenhum elemento se moveu`);
      await shot(page, PR, `05-editor-${slug}-depois-cor-${cor.toLowerCase()}-1280`);
    }
    // Teclado com o painel aberto: o desenho não muda.
    const comPainel = geometria(await salvo(page, id));
    await aside.getByRole("button", { name: "Contorno", exact: true }).or(aside.getByRole("radio", { name: "Contorno", exact: true })).first().focus();
    for (const k of ["Delete", "Backspace", "Tab", "ArrowRight", "ArrowDown", "ArrowLeft", "ArrowUp", "Escape"]) await page.keyboard.press(k);
    await page.waitForTimeout(1500);
    confere(geometria(await salvo(page, id)) === comPainel, `"${nome}": Delete, Backspace, Tab, setas e Esc com o foco no painel não mudam o desenho`);
    await page.mouse.click(640, 700);
    await page.keyboard.press("Control+z");
    await page.keyboard.press("Control+z");
    await page.waitForTimeout(1500);
    const volta = await salvo(page, id);
    confere(JSON.stringify([...pintura(volta)].sort()) === JSON.stringify([...pintura(antes)].sort()), `"${nome}": dois Ctrl+Z voltam a pintura`);
    await ctx.close();
  }
}

/** Na abertura, o motor põe o meio do desenho no meio do canvas, a 100 %. */
const paraTela = async (page, els) => {
  const c = await page.locator("canvas").last().boundingBox();
  const xs = els.flatMap((e) => (e.points ? e.points.map((p) => e.x + p[0]) : [e.x, e.x + e.width]));
  const ys = els.flatMap((e) => (e.points ? e.points.map((p) => e.y + p[1]) : [e.y, e.y + e.height]));
  const meio = [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
  return (x, y) => [c.x + c.width / 2 + (x - meio[0]), c.y + c.height / 2 + (y - meio[1])];
};
/** Distância do ponto à borda da caixa (0: em cima dela). */
const daBorda = (el, [x, y]) => {
  if (el.type !== "rectangle") {
    // Losango e elipse: a distância do contorno, pelo raio que passa no ponto.
    const [rx, ry] = [el.width / 2, el.height / 2];
    const [u, v] = [(x - el.x - rx) / rx, (y - el.y - ry) / ry];
    const r = el.type === "diamond" ? Math.abs(u) + Math.abs(v) : Math.hypot(u, v);
    return Math.abs(1 - r) * Math.min(rx, ry);
  }
  const dx = Math.max(el.x - x, 0, x - el.x - el.width);
  const dy = Math.max(el.y - y, 0, y - el.y - el.height);
  if (dx || dy) return Math.hypot(dx, dy);
  return Math.min(x - el.x, el.x + el.width - x, y - el.y, el.y + el.height - y);
};
const DX = 40;
const DY = 90;

/** Arrasta a forma que tem `texto` (ou a que `acha` devolve) e confere quem foi junto. */
const arrasta = async (nome, slug, rotulo, acha) => {
  const { ctx, page } = await nova(1280);
  const id = await criar(page, nome);
  await abrir(page, id);
  const antes = await salvo(page, id);
  const alvo = acha(antes);
  const tela = await paraTela(page, antes);
  // Perto do canto: longe do texto e das setas.
  const [x, y] = alvo.type === "rectangle" ? tela(alvo.x + 16, alvo.y + 8) : tela(alvo.x + alvo.width / 2, alvo.y + alvo.height * 0.2);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + DX, y + DY, { steps: 12 });
  await page.mouse.up();
  await page.waitForTimeout(1200);
  const depois = await salvo(page, id);
  const porId = new Map(depois.map((e) => [e.id, e]));
  const andou = (e) => [porId.get(e.id).x - e.x, porId.get(e.id).y - e.y];
  const moveu = antes.filter((e) => e.type !== "arrow" && Math.hypot(...andou(e)) > 1);
  const [mx, my] = andou(alvo);
  confere(Math.hypot(mx, my) > 50, `${rotulo}: a caixa arrastada andou`, `${mx.toFixed(0)}, ${my.toFixed(0)}`);
  // Grupo: quem divide o grupo mais de fora com o alvo anda igual.
  const grupo = alvo.groupIds?.at(-1);
  if (grupo) {
    const irmaos = antes.filter((e) => e.groupIds?.includes(grupo) && e.type !== "arrow");
    confere(irmaos.every((e) => Math.abs(andou(e)[0] - mx) <= 2 && Math.abs(andou(e)[1] - my) <= 2), `${rotulo}: o grupo andou junto`, `${irmaos.length} elementos`);
  }
  const presos = antes.filter((e) => e.type === "text" && moveu.some((m) => m.id === e.containerId));
  confere(presos.every((e) => Math.abs(andou(e)[0] - mx) <= 2 && Math.abs(andou(e)[1] - my) <= 2), `${rotulo}: o texto preso andou junto`, presos.map((e) => e.text).join(", ") || "sem texto preso nas caixas movidas");
  for (const seta of depois.filter((e) => e.type === "arrow" && (e.startBinding || e.endBinding))) {
    const pontas = [[seta.startBinding, seta.points[0]], [seta.endBinding, seta.points.at(-1)]];
    const d = pontas.map(([bind, p]) => daBorda(porId.get(bind.elementId), [seta.x + p[0], seta.y + p[1]]));
    const ligada = pontas.some(([bind]) => moveu.some((m) => m.id === bind.elementId));
    if (ligada) confere(d.every((v) => v <= 12), `${rotulo}: a seta presa segue nas duas formas`, `pontas a ${d.map((v) => v.toFixed(1)).join(" e ")} px da borda`);
  }
  await shot(page, PR, `05-editor-${slug}-depois-movido-1280`);
  if (antes.some((e) => e.customData?.dsl?.k === "life")) await sequencia(page, id, rotulo, antes, depois, alvo, mx);
  await ctx.close();
};

const pontas = (els) =>
  els
    .filter((e) => e.customData?.dsl?.k === "msg")
    .map((e) => ({ id: e.id, de: e.customData.dsl.from, para: e.customData.dsl.to, a: e.x + e.points[0][0], b: e.x + e.points.at(-1)[0], y: e.y }));
/** Cada mensagem tem a pílula e o nome no meio dela. */
const nomesNoMeio = (els) =>
  pontas(els).every((m) => {
    const parts = els.filter((e) => ["epill", "elabel"].includes(e.customData?.dsl?.k) && e.customData.dsl.edge === m.id);
    return parts.length === 2 && parts.every((p) => Math.abs(p.x + p.width / 2 - (m.a + m.b) / 2) <= 3);
  });
const sequencia = async (page, id, rotulo, antes, depois, alvo, mx) => {
  const quem = alvo.customData.dsl.id;
  const vida = (els) => els.find((e) => e.customData?.dsl?.k === "life" && e.customData.dsl.id === quem);
  confere(Math.abs(vida(depois).x - vida(antes).x - mx) <= 2, `${rotulo}: a linha de vida andou junto`, `${(vida(depois).x - vida(antes).x).toFixed(0)} px`);
  const certas = pontas(depois).every((m, i) => {
    const v = pontas(antes)[i];
    return Math.abs(m.a - v.a - (m.de === quem ? mx : 0)) <= 2 && Math.abs(m.b - v.b - (m.para === quem ? mx : 0)) <= 2 && m.y === v.y;
  });
  confere(certas, `${rotulo}: só as pontas do participante andaram, e a ordem das mensagens ficou`);
  confere(nomesNoMeio(depois), `${rotulo}: o nome de cada mensagem segue no meio dela`);
  await page.keyboard.press("Control+z");
  await page.waitForTimeout(1500);
  const volta = await salvo(page, id);
  confere(Math.abs(vida(volta).x - vida(antes).x) <= 1 && pontas(volta).every((m, i) => Math.abs(m.a - pontas(antes)[i].a) <= 1 && Math.abs(m.b - pontas(antes)[i].b) <= 1) && nomesNoMeio(volta), `${rotulo}: um Ctrl+Z volta participante, linha, mensagens e nomes`);
  await page.keyboard.press("Control+Shift+z");
  await page.waitForTimeout(1500);
  const refeito = await salvo(page, id);
  confere(Math.abs(vida(refeito).x - vida(antes).x - mx) <= 2 && nomesNoMeio(refeito), `${rotulo}: Ctrl+Shift+Z refaz`);
  // Outra ação depois do arrasto, desfeita, não leva linha e mensagens de volta.
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: /^Retângulo/ }).first().click();
  await page.mouse.move(1000, 600);
  await page.mouse.down();
  await page.mouse.move(1080, 660, { steps: 6 });
  await page.mouse.up();
  await page.waitForTimeout(1200);
  confere((await salvo(page, id)).length === refeito.length + 1, `${rotulo}: o retângulo de teste entrou`);
  await page.keyboard.press("Control+z");
  await page.waitForTimeout(1500);
  const outra = await salvo(page, id);
  confere(outra.length === refeito.length, `${rotulo}: o retângulo de teste foi desfeito`, `${outra.length} elementos`);
  confere(Math.abs(vida(outra).x - vida(refeito).x) <= 1 && pontas(outra).every((m, i) => Math.abs(m.a - pontas(refeito)[i].a) <= 1 && Math.abs(m.b - pontas(refeito)[i].b) <= 1) && nomesNoMeio(outra), `${rotulo}: desfazer um retângulo desenhado depois não devolve linha nem mensagens`);
  const agora = outra.find((e) => e.id === alvo.id);
  await abrir(page, id);
  await page.mouse.click(...(await paraTela(page, outra))(agora.x + 16, agora.y + 8));
  // Setas do teclado, com o participante selecionado.
  for (let i = 0; i < 4; i++) await page.keyboard.press("Shift+ArrowRight");
  await page.waitForTimeout(1500);
  const teclado = await salvo(page, id);
  const passo = teclado.find((e) => e.id === alvo.id).x - refeito.find((e) => e.id === alvo.id).x;
  confere(passo > 0 && Math.abs(vida(teclado).x - vida(refeito).x - passo) <= 1 && nomesNoMeio(teclado), `${rotulo}: pelas setas do teclado a linha e as mensagens também vão`, `${passo} px`);
};

const comTexto = (texto) => (els) => {
  const t = els.find((e) => e.type === "text" && e.text === texto);
  const id = t.containerId ?? `dsl-n-${t.customData?.dsl?.id}`;
  return els.find((e) => e.id === id);
};

if (SO.includes("4") && FASE === "depois") {
  log("-- 4. mover uma caixa leva o texto e a seta");
  await arrasta("Arquitetura", "arquitetura", "Arquitetura, Banco (seta presa e texto)", comTexto(TEXTOS.architecture.banco));
  await arrasta("Arquitetura", "arquitetura-grupo", "Arquitetura, Aplicação (no quadro Servidor)", comTexto(TEXTOS.architecture.aplicacao));
  await arrasta("Fluxo", "fluxo", "Fluxo, losango", comTexto(TEXTOS.flow.decisao));
  await arrasta("Sequência", "sequencia", "Sequência, participante API", comTexto(TEXTOS.sequence.participante));
  await arrasta("Modelo de dados", "modelo-de-dados", "Modelo de dados, tabela Usuário (grupo e seta)", comTexto(TEXTOS["data-model"].entidade));
  await arrasta("Roadmap", "roadmap", `Roadmap, cartão ${TEXTOS.roadmap.cartao} (grupo)`, comTexto(TEXTOS.roadmap.cartao));
  await arrasta("Retro", "retro", `Retro, cartão ${TEXTOS.retro.cartao} (grupo)`, comTexto(TEXTOS.retro.cartao));
}

if (SO.includes("5") && FASE === "depois") {
  log("-- 5. botões de Novo desenho, como fecha e teclado");
  for (const width of [1280, 390]) {
    const { ctx, page } = await nova(width);
    await dialogo(page);
    const d = page.locator("dialog[open]");
    log(`visto: ${width} px, "Descrever para a IA" ${(await d.getByRole("button", { name: /Descrever para a IA/ }).isDisabled()) ? "desligado (sem chave)" : "ligado"}`);
    await d.getByRole("button", { name: /Colar código/ }).click();
    confere(await d.locator("textarea").isVisible(), `${width} px: "Colar código" abre o campo`);
    await d.getByRole("button", { name: /Colar código/ }).click();
    confere(!(await d.locator("textarea").isVisible()), `${width} px: "Colar código" de novo fecha o campo`);
    await d.getByLabel("Buscar modelo").fill("retro");
    confere((await cartao(page, "Retro").count()) === 1 && (await cartao(page, "Fluxo").count()) === 0, `${width} px: a busca filtra os modelos`);
    await d.getByLabel("Buscar modelo").fill("");
    await d.getByRole("group", { name: "Etapa" }).getByRole("button", { name: /^Desenhar/ }).click();
    confere((await cartao(page, "Arquitetura").count()) === 1 && (await cartao(page, "Retro").count()) === 0, `${width} px: a etapa "Desenhar" filtra`);
    await d.getByRole("group", { name: "Etapa" }).getByRole("button", { name: /^Tod/ }).click();
    await cartao(page, "Fluxo").click();
    await d.getByRole("button", { name: "Apresentação", exact: true }).click();
    confere((await d.getByRole("button", { name: "Apresentação", exact: true }).getAttribute("aria-pressed")) === "true", `${width} px: a etapa de estilo do Fluxo aceita "Apresentação"`);
    await d.getByRole("button", { name: "Estilo do time" }).click();
    await d.getByRole("button", { name: "Voltar aos modelos" }).click();
    confere((await cartao(page, "Fluxo").count()) === 1, `${width} px: "Voltar aos modelos" volta`);
    await d.getByRole("button", { name: "Cancelar" }).click();
    await page.waitForTimeout(400);
    confere((await page.locator("dialog[open]").count()) === 0, `${width} px: "Cancelar" fecha`);
    for (const como of ["botão X", "Esc", "clique fora"]) {
      await dialogo(page);
      if (como === "Esc") await page.keyboard.press("Escape");
      else if (como === "clique fora") await page.mouse.click(3, 3);
      else await page.locator("dialog[open]").getByRole("button", { name: /^Fechar/ }).first().click({ timeout: 3000 }).catch(() => log("    sem botão X"));
      await page.waitForTimeout(500);
      log(`visto: ${width} px, ${como}: a janela ${(await page.locator("dialog[open]").count()) ? "continua aberta" : "fechou"}`);
    }
    await dialogo(page);
    await cartao(page, "Arquitetura").click();
    await d.getByRole("button", { name: "Apresentação", exact: true }).click();
    await d.getByRole("button", { name: "Criar desenho" }).click();
    await page.waitForURL(/\/scene\//);
    const els = await salvo(page, idDe(page), (e) => e.length >= 10);
    confere(els.some((e) => e.type === "rectangle" && e.backgroundColor === "#1f6cb0"), `${width} px: Arquitetura com "Apresentação" nasce com a Aplicação em cor cheia`);
    const lista = async () => JSON.stringify((await api(page, "GET", "/api/scenes")).body.map((s) => [s.id, s.title]).sort());
    const antes = await lista();
    await dialogo(page);
    for (const k of ["Control+a", "Delete", "Backspace", "Tab", "ArrowRight", "ArrowDown", "ArrowLeft", "ArrowUp"]) await page.keyboard.press(k);
    await page.waitForTimeout(800);
    confere((await page.locator("dialog[open]").count()) === 1 && (await lista()) === antes, `${width} px: teclado com a janela aberta não muda os desenhos`);
    await ctx.close();
  }
}

if (SO.includes("6") && FASE === "depois") {
  log("-- 6. cartão do canvas vazio");
  for (const width of [1280, 390]) {
    for (const [nome, slug] of SEIS) {
      const { ctx, page } = await nova(width);
      const { id } = (await api(page, "POST", "/api/scenes", { title: `Vazio ${slug}` })).body;
      await abrir(page, id);
      await page.getByRole("button", { name: /Usar um modelo/ }).click();
      await page.getByRole("button", { name: /Ver todos/ }).click();
      await page.locator("[role=group][aria-label=Modelos] button").filter({ has: page.getByText(nome, { exact: true }) }).click();
      const els = await salvo(page, id, (e) => e.length >= 5);
      confere(els.length >= 5, `${width} px: o cartão põe "${nome}" no desenho`, `${els.length} elementos`);
      if (slug === "retro") await shot(page, PR, `04-canvas-novo-modelo-retro-depois-${width}`);
      await ctx.close();
    }
  }
}

if (SO.includes("7") && FASE === "depois") {
  log("-- 7. o painel de estilo num desenho à mão: 390 px e de 768 a 1100 px");
  const { ctx, page } = await nova(1280);
  const id = await criarAMao(page);
  for (const width of [390, 768, 900, 1100]) {
    await page.setViewportSize({ width, height: width < 500 ? 844 : 800 });
    await abrir(page, id);
    const aside = page.getByRole("complementary", { name: "Estilo do diagrama" });
    if (width < 768) await page.getByRole("button", { name: "Estilo do diagrama" }).first().click();
    await aside.waitFor();
    const caixa = await aside.boundingBox();
    confere(caixa.x >= 0 && caixa.x + caixa.width <= width, `${width} px: o painel cabe na largura`);
    confere((await aside.getByRole("radiogroup").count()) === 1, `${width} px: só a linha Cor`);
    await aside.getByRole("radio", { name: "Forte", exact: true }).click();
    await page.waitForTimeout(1500);
    confere((await salvo(page, id)).some((e) => e.type === "rectangle" && e.backgroundColor === e.strokeColor), `${width} px: "Forte" pinta`);
    await shot(page, PR, `05-editor-estilo-do-diagrama-depois-${width}`);
    await aside.getByRole("radio", { name: "Pastel", exact: true }).click();
    await page.waitForTimeout(1500);
    confere((await salvo(page, id)).every((e) => e.type !== "rectangle" || e.backgroundColor !== e.strokeColor), `${width} px: "Pastel" volta`);
    if (width >= 768) {
      // Com o painel da direita (comentários) aberto.
      await page.getByRole("button", { name: /^Comentários/ }).first().click();
      await page.waitForTimeout(800);
      confere(await aside.isVisible(), `${width} px: com Comentários aberto o painel de estilo segue à vista`);
      await shot(page, PR, `05-editor-estilo-do-diagrama-comentarios-depois-${width}`);
      await page.getByRole("button", { name: /^Comentários/ }).first().click();
    }
  }
  await ctx.close();
}

if (SO.includes("8") && FASE === "depois") {
  log("-- 8. redimensionar uma caixa com texto e seta presos");
  const casos = [
    // O modelo de dados fica de fora (#553): a tabela (#443) não tem texto preso a uma caixa, o nome fica no cabeçalho.
    // Na grade (#444) o cartão e o nome são um grupo: o clique pega os dois.
    ["Retro", "retro", TEXTOS.retro.cartao, false],
    ["Roadmap", "roadmap", TEXTOS.roadmap.outro, false],
    // No diagrama por código o nó e o nome são um grupo: o clique pega os dois.
    ["Fluxo", "fluxo", TEXTOS.flow.passo, false],
  ];
  for (const [nome, slug, texto, sozinha] of casos) {
    const { ctx, page } = await nova(1280);
    const id = await criar(page, nome);
    await abrir(page, id);
    const antes = await salvo(page, id);
    const alvo = comTexto(texto)(antes);
    const tela = await paraTela(page, antes);
    if (sozinha) await page.keyboard.down("Control");
    await page.mouse.click(...tela(alvo.x + 16, alvo.y + 8));
    if (sozinha) await page.keyboard.up("Control");
    await page.waitForTimeout(800);
    // A alça do canto de baixo à direita fica um pouco fora da seleção.
    let depois = antes;
    for (const fora of [8, 4, 12]) {
      const [x, y] = tela(alvo.x + alvo.width + fora, alvo.y + alvo.height + fora);
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + 60, y + 40, { steps: 12 });
      await page.mouse.up();
      await page.waitForTimeout(1200);
      depois = await salvo(page, id);
      if (depois.find((e) => e.id === alvo.id).width > alvo.width + 20) break;
      await page.keyboard.press("Control+z");
      await page.waitForTimeout(600);
    }
    const agora = depois.find((e) => e.id === alvo.id);
    confere(agora.width > alvo.width + 20 && agora.height > alvo.height + 20, `${nome}: a caixa "${texto}" cresceu`, `${alvo.width.toFixed(0)}x${alvo.height.toFixed(0)} → ${agora.width.toFixed(0)}x${agora.height.toFixed(0)}`);
    const t = depois.find((e) => e.type === "text" && e.text === texto);
    const meio = [t.x + t.width / 2 - agora.x - agora.width / 2, t.y + t.height / 2 - agora.y - agora.height / 2];
    confere(Math.abs(meio[0]) <= 3 && Math.abs(meio[1]) <= 3, `${nome}: o texto segue no meio da caixa`, `desvio ${meio.map((v) => v.toFixed(1)).join(", ")} px`);
    for (const seta of depois.filter((e) => e.type === "arrow")) {
      for (const [bind, p] of [[seta.startBinding, seta.points[0]], [seta.endBinding, seta.points.at(-1)]]) {
        if (bind?.elementId !== alvo.id) continue;
        const d = daBorda(agora, [seta.x + p[0], seta.y + p[1]]);
        confere(d <= 12, `${nome}: a seta presa segue na borda`, `${d.toFixed(1)} px`);
      }
    }
    await shot(page, PR, `05-editor-${slug}-claro-depois-redimensionado-1280`);
    await ctx.close();
  }
}

if (SO.includes("9") && FASE === "depois") {
  log("-- 9. o painel de código de quem acabou de criar Arquitetura ou Fluxo; Em branco; Desenhar");
  for (const width of [1280, 390]) {
    for (const [nome, slug] of [["Arquitetura", "arquitetura"], ["Fluxo", "fluxo"]]) {
      const { ctx, page } = await nova(width);
      const id = await criar(page, nome);
      await page.waitForTimeout(2000);
      const campo = page.locator('textarea[aria-label="Código do diagrama"]');
      if (width <= 760) {
        // Até 760 px o painel monta o desenho escondido e fecha no fim (#567).
        confere(!(await campo.isVisible()), `${width} px: ${nome} recém-criado não deixa o painel "Código do diagrama" por cima do desenho`);
        await shot(page, PR, `05-editor-codigo-claro-${slug}-recem-criado-${width}`);
      } else {
        confere(await campo.isVisible(), `${width} px: ${nome} recém-criado abre o painel "Código do diagrama"`);
        const [c, f] = [await page.getByRole("complementary", { name: "Código do diagrama" }).or(page.locator("aside").filter({ has: campo })).first().boundingBox(), await page.locator("canvas").last().boundingBox()];
        log(`visto: ${width} px, painel em x=${c.x.toFixed(0)} y=${c.y.toFixed(0)}, ${c.width.toFixed(0)}x${c.height.toFixed(0)}; canvas ${f.width.toFixed(0)}x${f.height.toFixed(0)}`);
        await shot(page, PR, `05-editor-codigo-claro-${slug}-recem-criado-${width}`);
        await page.getByRole("button", { name: "Fechar painel" }).click();
        await page.waitForTimeout(800);
        confere(!(await campo.isVisible()), `${width} px: ${nome}, "Fechar painel" fecha`);
        await shot(page, PR, `05-editor-codigo-claro-${slug}-fechado-${width}`);
      }
      await ctx.close();
    }
    const { ctx, page } = await nova(width);
    await dialogo(page);
    await page.locator("dialog[open]").getByRole("button", { name: /Em branco/ }).click();
    await page.waitForURL(/\/scene\//);
    await page.locator("canvas").first().waitFor();
    await page.waitForTimeout(1200);
    confere((await todos(page, idDe(page))).length === 0, `${width} px: "Em branco" abre o editor com o papel vazio`);
    await dialogo(page);
    await page.locator("dialog[open]").getByRole("button", { name: /Colar código/ }).click();
    await page.locator("dialog[open] textarea").fill('a "Cliente"\nb "Loja"\na > b');
    await page.locator("dialog[open]").getByRole("button", { name: "Desenhar", exact: true }).click();
    await page.waitForURL(/\/scene\//);
    const els = await salvo(page, idDe(page), (e) => e.some((x) => x.text === "Loja"));
    confere(els.some((e) => e.text === "Cliente") && els.some((e) => e.type === "arrow"), `${width} px: "Desenhar" cria o desenho do código colado`, `${els.length} elementos`);
    await ctx.close();
  }
}

if (SO.includes("10")) {
  log(`-- 10. tema escuro (${FASE})`);
  for (const width of [1280, 390]) {
    const { ctx, page } = await open(b, { width, theme: "escuro" });
    await dialogo(page);
    await shot(page, PR, `03-workspace-novo-desenho-escuro-${FASE}-${width}`);
    for (const [nome, slug] of SEIS) {
      const id = await criar(page, nome);
      await abrir(page, id);
      await shot(page, PR, `05-editor-${slug}-escuro-${FASE}-${width}`);
      const aside = page.getByRole("complementary", { name: "Estilo do diagrama" });
      if (FASE === "depois" && width > 768) {
        await aside.getByRole("radio", { name: "Forte", exact: true }).click();
        await page.waitForTimeout(1500);
        await shot(page, PR, `05-editor-${slug}-escuro-depois-cor-forte-${width}`);
      }
    }
    await ctx.close();
  }
}

if (SO.includes("11")) {
  log(`-- 11. desenho à mão com pintura misturada (${FASE})`);
  for (const width of [1280, 390]) {
    // A mistura é feita a 1280 px (a folha Propriedades muda na tela estreita) e vista na largura pedida.
    const { ctx, page } = await nova(1280);
    const id = await criarAMao(page);
    const aside = page.getByRole("complementary", { name: "Estilo do diagrama" });
    const abrirPainel = async () => {
      if (page.viewportSize().width < 768 && !(await aside.isVisible())) await page.getByRole("button", { name: "Estilo do diagrama" }).first().click();
      await aside.waitFor();
    };
    // Mistura: num desenho em "Forte", uma forma sozinha (Ctrl+clique) troca de papel e nasce com a pintura suave.
    await abrirPainel();
    await aside.getByRole("radio", { name: "Forte", exact: true }).click();
    await page.waitForTimeout(1500);
    const forte = await salvo(page, id);
    const alvo = forte.find((e) => e.type === "rectangle");
    await abrir(page, id);
    const tela = await paraTela(page, forte);
    await page.keyboard.down("Control");
    await page.mouse.click(...tela(alvo.x + 16, alvo.y + 8));
    await page.keyboard.up("Control");
    await page.waitForTimeout(800);
    await page.getByRole("button", { name: "Segurança", exact: true }).or(page.getByRole("radio", { name: "Segurança", exact: true })).first().click();
    await page.waitForTimeout(1500);
    await page.setViewportSize({ width, height: width < 500 ? 844 : 800 });
    await abrir(page, id);
    await abrirPainel();
    const marcadas = await aside.getByRole("radio", { checked: true }).allTextContents();
    const pintadas = await salvo(page, id);
    const misto = !pintadas.filter((e) => e.type === "rectangle").every((e) => e.strokeColor === e.backgroundColor);
    confere(misto, `${width} px: a pintura ficou misturada`);
    if (FASE === "depois") confere(marcadas.length === 0, `${width} px: nenhuma cor marcada`, marcadas.join(","));
    else log(`visto: ${width} px, marcada: ${marcadas.join(",") || "nenhuma"}`);
    await shot(page, PR, `05-editor-estilo-do-diagrama-claro-${FASE}-misto-${width}`);
    await aside.getByRole("radio", { name: "Pastel", exact: true }).click();
    await page.waitForTimeout(1500);
    const depois = await salvo(page, id);
    const todasPastel = depois.filter((e) => e.type === "rectangle").every((e) => e.strokeColor !== e.backgroundColor);
    if (FASE === "depois") confere(todasPastel && (await aside.getByRole("radio", { checked: true }).allTextContents()).join() === "Pastel", `${width} px: clicar em "Pastel" repinta tudo e o marca`);
    else log(`visto: ${width} px, depois de clicar em "Pastel": ${todasPastel ? "tudo pastel" : "nada mudou"}`);
    await ctx.close();
  }
}

if (SO.includes("12") && FASE === "depois") {
  log("-- 12. Sequência: além do fim da linha, reabrir, mensagem com desvio e duas pessoas");
  const vida = (els, q) => els.find((e) => e.customData?.dsl?.k === "life" && e.customData.dsl.id === q);
  const estado = (els) => JSON.stringify([...els.filter((e) => e.customData?.dsl?.k === "life").map((e) => [e.id, e.x, e.y, e.height].map((v) => (typeof v === "number" ? Math.round(v) : v))), ...pontas(els).map((m) => [m.id, Math.round(m.a), Math.round(m.b), Math.round(m.y)])].sort());
  const quadrado = (els, q) => els.find((e) => e.id === `dsl-n-${q}`);
  const puxa = async (page, els, q, dx, dy, soltar = true) => {
    const tela = await paraTela(page, els);
    const t = quadrado(els, q);
    const [x, y] = tela(t.x + 6, t.y + 6);
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + dx, y + dy, { steps: 12 });
    if (!soltar) return;
    await page.mouse.up();
    await page.waitForTimeout(1500);
  };
  const { ctx, page } = await nova(1280);
  const id = await criar(page, "Sequência");
  await abrir(page, id);
  const antes = await salvo(page, id);
  const fundo = vida(antes, "api").height;
  await puxa(page, antes, "api", 30, fundo + 60);
  const baixo = await salvo(page, id);
  confere(vida(baixo, "api").height === 16, "além do fim: a linha fica no mínimo", `era ${fundo}, ficou ${vida(baixo, "api").height}`);
  await page.keyboard.press("Control+z");
  await page.waitForTimeout(1500);
  const volta = await salvo(page, id);
  confere(estado(volta) === estado(antes), "além do fim: um Ctrl+Z volta linhas e mensagens como eram", `linha da API ${vida(volta, "api").height}`);
  await page.keyboard.press("Control+Shift+z");
  await page.waitForTimeout(1500);
  confere(estado(await salvo(page, id)) === estado(baixo), "além do fim: Ctrl+Shift+Z refaz");
  // Solto embaixo, salvo e reaberto: sem histórico, o participante sobe e a linha recupera o comprimento.
  await abrir(page, id);
  const reaberto = await salvo(page, id);
  await puxa(page, reaberto, "api", -30, -(fundo + 60));
  const subiu = await salvo(page, id);
  const dif = Math.abs(vida(subiu, "api").height - fundo);
  confere(dif <= 1 && Math.abs(vida(subiu, "api").x - vida(antes, "api").x) <= 1, "além do fim, depois de reabrir: subir devolve o comprimento da linha", `era ${fundo}, ficou ${vida(subiu, "api").height}`);

  // Mensagem arrastada à mão para outra altura, com um desvio para o lado.
  await abrir(page, id);
  const msg = pontas(subiu)[0];
  const tela = await paraTela(page, subiu);
  // Pela pílula do nome: ela, o texto e a seta são um grupo no canvas.
  const pilula = subiu.find((e) => e.customData?.dsl?.k === "epill" && e.customData.dsl.edge === msg.id);
  const [mx, my] = tela(pilula.x + 3, pilula.y + 3);
  await page.mouse.move(mx, my);
  await page.mouse.down();
  await page.mouse.move(mx + 4, my + 16, { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(1500);
  const desviada = await salvo(page, id);
  const m1 = pontas(desviada)[0];
  confere(Math.abs(m1.a - msg.a - 4) <= 2 && m1.y !== msg.y, "a mensagem foi movida à mão, com desvio", `${(m1.a - msg.a).toFixed(0)}, ${(m1.y - msg.y).toFixed(0)} px`);
  await page.keyboard.press("Escape");
  await abrir(page, id);
  await puxa(page, desviada, "api", 80, 0);
  const levada = await salvo(page, id);
  const passo = quadrado(levada, "api").x - quadrado(desviada, "api").x;
  confere(Math.abs(pontas(levada)[0].b - m1.b - passo) <= 2 && Math.abs(pontas(levada)[0].a - m1.a) <= 2, "a mensagem desviada segue o participante dela", `${(pontas(levada)[0].b - m1.b).toFixed(0)} de ${passo.toFixed(0)} px`);
  await ctx.close();

  // Duas páginas no mesmo desenho: A segura a API, B arrasta o Banco, A solta.
  const a = await nova(1280);
  const sid = await criar(a.page, "Sequência");
  await abrir(a.page, sid);
  const z = await salvo(a.page, sid);
  const bb = await nova(1280);
  await abrir(bb.page, sid);
  await puxa(a.page, z, "api", 40, 0, false);
  await puxa(bb.page, z, "banco", 60, 0);
  await a.page.bringToFront();
  await a.page.waitForTimeout(1500);
  // Mais um movimento com o botão preso: o arrasto de A continua de onde estava.
  const t = quadrado(z, "api");
  const [ax, ay] = (await paraTela(a.page, z))(t.x + 6, t.y + 6);
  await a.page.mouse.move(ax + 41, ay, { steps: 3 });
  await a.page.mouse.up();
  await a.page.waitForTimeout(4000);
  const fim = await salvo(a.page, sid);
  const centro = (q) => vida(fim, q).x;
  confere(pontas(fim).every((m) => Math.abs(m.a - centro(m.de)) <= 2 && Math.abs(m.b - centro(m.para)) <= 2), "duas pessoas: toda ponta termina na linha do seu participante", JSON.stringify(pontas(fim).map((m) => [Math.round(m.a - centro(m.de)), Math.round(m.b - centro(m.para))])));
  confere(centro("api") - vida(z, "api").x > 20 && centro("banco") - vida(z, "banco").x > 40, "duas pessoas: os dois movimentos valeram", `API ${(centro("api") - vida(z, "api").x).toFixed(0)}, Banco ${(centro("banco") - vida(z, "banco").x).toFixed(0)} px`);
  const versoes = JSON.stringify(fim.map((e) => e.version));
  await a.page.waitForTimeout(5000);
  confere(JSON.stringify((await todos(a.page, sid)).map((e) => e.version)) === versoes, "duas pessoas: o desenho para de mudar (sem laço de escrita)");
  await a.ctx.close();
  await bb.ctx.close();
}

await b.close();
log(falhas ? `\n${falhas} falha(s)` : "\ntudo ok");
process.exit(falhas ? 1 : 0);
