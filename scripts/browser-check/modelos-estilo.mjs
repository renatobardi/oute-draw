// #415 (os seis modelos de antes no sistema de estilo), no navegador, contra o app local:
//  1. "Novo desenho" e a etapa de estilo (Arquitetura e Modelo de dados), a 1280 e 390 px;
//  2. cada um dos seis cria o desenho; capturas a 1280 e 390 px;
//  3. (depois) "Estilo do diagrama" > Cor "Forte" e "Contorno": a pintura muda, nada se move, e Ctrl+Z volta;
//  4. (depois) arrastar uma caixa leva o texto e a seta (seta presa, texto preso e grupo), medido no desenho salvo;
//  5. (depois) os botões de "Novo desenho", como ele fecha e o teclado com ele aberto;
//  6. (depois) o cartão do canvas vazio ("Usar um modelo", pede o app com a chave de IA posta, mesmo falsa) põe cada um dos seis;
//  7. (depois) o painel de estilo num desenho à mão, a 390 px e de 768 a 1100 px.
// Uso: PLAYWRIGHT_CORE=… DRAW_URL=… DRAW_PR=<n> [BROWSER=firefox|chromium|webkit] [DRAW_FASE=antes|depois] [DRAW_SO=1,2,3] node modelos-estilo.mjs
// Dados de teste só: o repositório é público.
import { api, base, launch, log, open, shot } from "./lib.mjs";

const PR = Number(process.env.DRAW_PR ?? 0);
const FASE = process.env.DRAW_FASE ?? "depois";
const SO = (process.env.DRAW_SO ?? "1,2,3,4,5,6,7").split(",");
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

if (SO.some((s) => ["2", "3", "4"].includes(s))) {
  log("-- 2. cada um dos seis cria o desenho");
  for (const [nome, slug] of SEIS) {
    const { ctx, page } = await nova(1280);
    const id = (criados[slug] = await criar(page, nome));
    await abrir(page, id);
    const els = await salvo(page, id);
    confere(els.length >= 5, `"${nome}": desenho criado`, `${els.length} elementos`);
    confere(els.filter((e) => e.type === "text" && !["gname", "gpill"].includes(e.customData?.dsl?.k)).every((e) => FASE !== "depois" || e.fontFamily === 6), `"${nome}": textos em Inter (fora o nome do grupo)`);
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
  await ctx.close();
};

const comTexto = (texto) => (els) => {
  const t = els.find((e) => e.type === "text" && e.text === texto);
  const id = t.containerId ?? `dsl-n-${t.customData?.dsl?.id}`;
  return els.find((e) => e.id === id);
};

if (SO.includes("4") && FASE === "depois") {
  log("-- 4. mover uma caixa leva o texto e a seta");
  await arrasta("Arquitetura", "arquitetura", "Arquitetura, Banco (seta presa e texto)", comTexto("Banco de dados"));
  await arrasta("Arquitetura", "arquitetura-grupo", "Arquitetura, Aplicação (no quadro Servidor)", comTexto("Aplicação"));
  await arrasta("Fluxo", "fluxo", "Fluxo, losango", comTexto("Aprovado?"));
  await arrasta("Sequência", "sequencia", "Sequência, participante API", comTexto("API"));
  await arrasta("Modelo de dados", "modelo-de-dados", "Modelo de dados, Usuário (grupo, texto e seta)", comTexto("id · nome · e-mail"));
  await arrasta("Roadmap", "roadmap", "Roadmap, barra Descoberta", comTexto("Descoberta"));
  await arrasta("Retro", "retro", "Retro, coluna Bom (grupo)", comTexto("Bom"));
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
  const id = await criar(page, "Retro");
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

await b.close();
log(falhas ? `\n${falhas} falha(s)` : "\ntudo ok");
process.exit(falhas ? 1 : 0);
