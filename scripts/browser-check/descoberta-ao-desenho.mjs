// #419 (oito modelos da descoberta ao desenho): exercita no navegador, contra o app local, o que a tela faz.
//   1. "Novo desenho" lista os oito modelos novos além dos seis de antes; cada um cria o desenho com o título do modelo.
//   2. Cada modelo, nos três ajustes de cor (pastel, forte e contorno, pelo painel "Estilo do diagrama"): captura do desenho
//      todo (Shift 1) e, no desenho salvo, nenhuma seta passa por dentro de um nó que não é o dela e nenhuma ponta de seta
//      fica solta.
//   3. A janela "Novo desenho": rolagem a 390 px, Esc fecha sem criar desenho, Delete e setas não mudam nada atrás.
// Dados de teste só: o repositório é público. Uso:
//   PLAYWRIGHT_CORE=… DRAW_URL=… DRAW_PR=<n> [DRAW_SO=1,2,3] [DRAW_MODELOS=upstream,casos,…] [DRAW_FASE=antes|depois] [BROWSER=firefox|chromium|webkit] [PLAYWRIGHT_EXECUTABLE=…] node descoberta-ao-desenho.mjs
import { mkdirSync } from "node:fs";
import { join } from "node:path";

import { api, base, launch, log, open, shots } from "./lib.mjs";

const PR = Number(process.env.DRAW_PR ?? 0);
const so = (process.env.DRAW_SO ?? "1,2,3").split(",");
const eng = process.env.BROWSER ?? "firefox";
const FASE = process.env.DRAW_FASE ?? "depois";
const tag = eng === "firefox" ? "" : `${eng}-`;
let falhas = 0;
// A captura leva até 90 s: com o canvas pintando, a de 30 s do Playwright estourava no Chromium.
const shot = async (page, pr, name) => {
  const dir = join(shots, `pr-${pr}`);
  mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: join(dir, `${name}.png`), timeout: 90000 });
};
const confere = (ok, t, extra = "") => {
  if (!ok) falhas++;
  log(`${ok ? "ok" : "FALHA"}: ${t}${extra ? ` (${extra})` : ""}`);
};

const NOVOS = [
  ["Upstream e downstream", "upstream", "Descobrir"],
  ["Casos de uso", "casos", "Requisitos"],
  ["Fluxo de telas", "telas", "Requisitos"],
  ["Dependências entre times", "times", "Planejar"],
  ["C4 nível 1 · Contexto", "c4-contexto", "Desenhar"],
  ["C4 nível 2 · Contêineres", "c4-conteineres", "Desenhar"],
  ["Fluxo de dados", "dados", "Desenhar"],
  ["Modelo de ameaças", "ameacas", "Decidir e proteger"],
];
const ANTIGOS = ["Arquitetura", "Fluxo", "Sequência", "Modelo de dados", "Roadmap", "Retro"];
const COR = [["Pastel", "pastel"], ["Forte", "forte"], ["Contorno", "contorno"]];

const b = await launch();
const idDe = (page) => page.url().split("/scene/")[1]?.split(/[/?#]/)[0];
// Escolhe o modelo pela busca da galeria (#418), sem acento e em minúsculas, e cria o desenho ("Criar desenho": modelo primeiro, estilo depois).
const semAcento = (t) => t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const escolhe = async (page, nome) => {
  await page.getByLabel("Buscar modelo").fill(semAcento(nome));
  await page.getByRole("group", { name: "Modelos" }).getByRole("button", { name: new RegExp(`^${nome}`) }).first().click();
  await page.getByRole("button", { name: "Criar desenho" }).click();
};
const abre = async (width = 1280, theme = "claro") => {
  const { ctx, page } = await open(b, { width, theme });
  page.setDefaultTimeout(150000); // máquina cheia: o padrão de 30 s estoura
  page.on("pageerror", (e) => log("    erro na página:", e.message.slice(0, 160)));
  await page.goto(`${base}/`);
  await page.getByRole("button", { name: "Novo desenho" }).first().click();
  await page.locator("dialog[open]").waitFor();
  return { ctx, page };
};
const cena = async (page, id, ok, ms = 12000) => {
  const fim = Date.now() + ms;
  let els = [];
  while (Date.now() < fim) {
    // Com a máquina cheia, o pedido pode passar dos 30 s: tenta de novo até o prazo.
    const j = (await api(page, "GET", `/api/scenes/${id}`).catch(() => ({ body: {} }))).body;
    els = (j.scene?.elements ?? j.elements ?? []).filter((e) => !e.isDeleted);
    if (ok(els)) return els;
    await page.waitForTimeout(400);
  }
  return els;
};
const desenhado = (els) => els.some((e) => e.type === "arrow") && els.some((e) => e.type !== "arrow" && e.type !== "text");

// Setas do desenho salvo que passam por dentro de um nó (caixa, ícone, nome, legenda), do nome de outra seta ou do nome de um
// grupo, e que não são as dela. Os ids do desenho vêm do código: `dsl-n-<id>…` (nó), `dsl-e-<i>…` (seta) e `dsl-g-<chave>…` (grupo).
const setas = (els) => {
  const obstaculos = els.filter((e) => /^dsl-n-/.test(e.id) || /^dsl-e-\d+-(pill|label)$/.test(e.id) || /^dsl-g-.+-(pill|name)$/.test(e.id));
  const ruins = [];
  for (const a of els.filter((e) => e.type === "arrow")) {
    const pts = a.points.map(([x, y]) => [a.x + x, a.y + y]);
    const pontas = [a.startBinding?.elementId, a.endBinding?.elementId].filter(Boolean);
    for (const o of obstaculos) {
      if (pontas.some((p) => o.id === p || o.id.startsWith(`${p}-`)) || o.id.startsWith(`${a.id}-`)) continue;
      const dentro = (x, y) => x > o.x + 1 && x < o.x + o.width - 1 && y > o.y + 1 && y < o.y + o.height - 1;
      let achou = false;
      for (let i = 1; i < pts.length && !achou; i++) {
        const [p, q] = [pts[i - 1], pts[i]];
        for (let t = 0; t <= 1 && !achou; t += 0.01) achou = dentro(p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t);
      }
      if (achou) ruins.push(`${a.id} sobre ${o.id}`);
    }
  }
  return ruins;
};

if (so.includes("1")) {
  log("-- 1. os oito na janela");
  const { ctx, page } = await abre();
  const nomes = await page.getByRole("group", { name: "Modelos" }).getByRole("button").evaluateAll((els) => els.map((e) => e.textContent.trim()));
  for (const n of [...ANTIGOS, ...NOVOS.map((x) => x[0])]) confere(nomes.some((x) => x.startsWith(n)), `"${n}" está na janela`);
  // Na `main` (DRAW_FASE=antes) os oito não existem: só a captura.
  for (const [nome, , etapa] of FASE === "antes" ? [] : NOVOS) {
    await page.getByLabel("Buscar modelo").fill("");
    await page.getByRole("group", { name: "Etapa" }).getByRole("button", { name: /^Todas/ }).click(); // clicar na etapa ligada a desligaria
    await page.getByRole("group", { name: "Etapa" }).getByRole("button", { name: new RegExp(`^${etapa}`) }).click();
    const cartoes = await page.getByRole("group", { name: "Modelos" }).getByRole("button").evaluateAll((els) => els.map((e) => e.textContent.trim()));
    confere(cartoes.some((x) => x.startsWith(nome)), `"${nome}" aparece na etapa "${etapa}"`);
    const total = await page.getByRole("status").first().textContent();
    log(`    ${etapa}: ${total.trim()}`);
  }
  await page.getByRole("group", { name: "Etapa" }).getByRole("button", { name: /^Todas/ }).click();
  await shot(page, PR, `01-home-novo-desenho-${tag}${FASE}-1280`);
  await ctx.close();
  const { ctx: c2, page: p2 } = await abre(390);
  await shot(p2, PR, `01-home-novo-desenho-${tag}${FASE}-390`);
  await c2.close();
  for (const [nome] of NOVOS) {
    const { ctx: c, page: p } = await abre();
    await escolhe(p, nome);
    await p.locator("canvas").first().waitFor();
    const id = idDe(p) ?? (await p.waitForURL(/\/scene\//).then(() => idDe(p)));
    const els = await cena(p, id, desenhado);
    const titulo = (await api(p, "GET", "/api/scenes")).body.find((s) => s.id === id)?.title;
    confere(desenhado(els) && titulo === nome, `"${nome}" cria o desenho`, `${els.length} elementos; título "${titulo}"`);
    await c.close();
  }
}

if (so.includes("2")) {
  log("-- 2. os oito, nos três ajustes de cor");
  for (const [nome, slug] of NOVOS.filter(([, s]) => !process.env.DRAW_MODELOS || process.env.DRAW_MODELOS.split(",").includes(s))) {
    const { ctx, page } = await abre();
    await escolhe(page, nome);
    await page.locator("canvas").first().waitFor();
    const id = idDe(page) ?? (await page.waitForURL(/\/scene\//).then(() => idDe(page)));
    await cena(page, id, desenhado);
    for (const [rotulo, cor] of COR) {
      if (cor !== "pastel") {
        const grupo = page.getByRole("radiogroup", { name: "Cor" });
        await grupo.getByRole("radio", { name: rotulo }).click();
        await page.waitForTimeout(1200);
      }
      await page.locator("canvas").first().click({ position: { x: 4, y: 4 } }).catch(() => undefined);
      await page.keyboard.press("Shift+1");
      await page.waitForTimeout(700);
      const els = await cena(page, id, desenhado);
      const ruins = setas(els);
      confere(ruins.length === 0 && desenhado(els), `${nome}, ${cor}: nenhuma seta sobre nó`, ruins.join("; "));
      await shot(page, PR, `05-editor-${slug}-${cor}-${tag}${FASE}-1280`);
    }
    await ctx.close();
  }
}

if (so.includes("3")) {
  log("-- 3. a janela: rolagem a 390 px, Esc, Delete e setas");
  const { ctx, page } = await abre(390);
  const caixa = await page.locator("dialog[open]").evaluate((d) => {
    const r = d.getBoundingClientRect();
    return { top: r.top, bottom: r.bottom, vh: innerHeight, sh: d.scrollHeight, ch: d.clientHeight };
  });
  confere(caixa.bottom <= caixa.vh + 1 && caixa.top >= -1, "a janela cabe na tela a 390 px", JSON.stringify(caixa));
  // Quem rola é a grade de modelos (#418): rola até o fim e a busca continua à vista.
  const rola = await page.locator("dialog[open]").evaluate(async (d) => {
    const quem = [d, ...d.querySelectorAll("*")].find((e) => e.scrollHeight > e.clientHeight + 4 && ["auto", "scroll"].includes(getComputedStyle(e).overflowY) && e.getAttribute("aria-label") === "Modelos");
    if (!quem) return { rola: false };
    quem.scrollTop = quem.scrollHeight;
    await new Promise((r) => setTimeout(r, 300));
    const busca = d.querySelector("input[aria-label='Buscar modelo']")?.getBoundingClientRect();
    return { rola: true, topo: quem.scrollTop, buscaVisivel: !!busca && busca.top >= 0 && busca.bottom <= innerHeight };
  });
  confere(rola.rola && rola.topo > 0 && rola.buscaVisivel, "a galeria rola a 390 px e a busca fica à vista", JSON.stringify(rola));
  await shot(page, PR, `01-home-novo-desenho-fim-${tag}${FASE}-390`);
  const antes = (await api(page, "GET", "/api/scenes")).body.length;
  for (const k of ["Delete", "Backspace", "ArrowDown", "ArrowRight", "Tab"]) await page.keyboard.press(k);
  confere(await page.locator("dialog[open]").count() === 1, "Delete, Backspace, setas e Tab não fecham a janela");
  await page.keyboard.press("Escape");
  await page.waitForTimeout(400);
  confere(await page.locator("dialog[open]").count() === 0, "Esc fecha a janela");
  confere((await api(page, "GET", "/api/scenes")).body.length === antes, "Esc não cria desenho");
  await ctx.close();
}

await b.close();
log(falhas ? `\n${falhas} falha(s)` : "\ntudo ok");
process.exit(falhas ? 1 : 0);
