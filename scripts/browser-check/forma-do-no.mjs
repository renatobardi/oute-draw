// #383: a forma do nó (decisão em losango, terminal em elipse) no app, nos três conectores, e os três casos de
// mover do AGENTS.md (seta presa, texto preso e grupo). Cola o código no painel "Código do diagrama", aplica,
// guarda as capturas a 1280 e a 390 px e confere o desenho salvo: onde cada ponta de seta toca o contorno.
// `DRAW_FASE=antes` contra um app da `main` tira o `[forma: …]` do código (a `main` não o lê) e guarda as
// capturas de antes. Uso: DRAW_PR=<n> node forma-do-no.mjs
import { api, base, launch, log, open, shot, widths } from "./lib.mjs";

const PR = Number(process.env.DRAW_PR ?? 0);
const FASE = process.env.DRAW_FASE ?? "depois";
// Quanto a ponta da seta pode ficar do contorno da forma, em px (#417): o vão de 1 px que a seta reta guarda da forma (`gap: 1`) e uma
// folga de outro tanto. Acima disso o script falha; antes só registrava. O fluxo de teste tem 6 pontas em forma de losango ou elipse.
const LIMITE_PX = Number(process.env.DRAW_LIMITE_PX ?? 2); // `DRAW_LIMITE_PX=0.1` mostra o script falhando
const PONTAS = 6;
let falhas = 0;
const confere = (ok, texto, extra = "") => {
  if (!ok) falhas++;
  log(`${ok ? "ok" : "FALHA"}: ${texto}${extra ? ` (${extra})` : ""}`);
};
/** As pontas medidas cabem no limite, e são as seis esperadas: nenhuma ponta fora da conta (seta solta, forma que não saiu). */
const dentroDoLimite = (medidas, onde) => {
  const longe = medidas.filter((m) => !(Math.abs(m.px) <= LIMITE_PX));
  confere(medidas.length === PONTAS && !longe.length, `${onde}: ${medidas.length} de ${PONTAS} pontas medidas, todas a no máximo ${LIMITE_PX} px do contorno`, longe.length ? JSON.stringify(longe) : `maior ${Math.max(...medidas.map((m) => Math.abs(m.px)))} px`);
};

const fluxo = (conector) => {
  const code = `estilo direcao: baixo, conector: ${conector}
inicio "Pedido recebido" [forma: terminal]
ok "Aprovado?" [forma: decisao]
seguir "Seguir"
revisar "Revisar"
fim "Concluído" [forma: terminal]
inicio > ok
ok > seguir : sim
ok > revisar : não
revisar > ok : de novo
seguir > fim
`;
  return FASE === "antes" ? code.replace(/ \[forma: \w+\]/g, "") : code;
};

/** Quão fundo do contorno da forma o ponto está: 1 é na borda (losango e elipse), mais que 1, fora. */
const depth = (el, [x, y]) => {
  const [rx, ry] = [el.width / 2, el.height / 2];
  const [u, v] = [(x - el.x - rx) / rx, (y - el.y - ry) / ry];
  if (el.type === "diamond") return Math.abs(u) + Math.abs(v);
  if (el.type === "ellipse") return Math.hypot(u, v);
  return Math.max(Math.abs(u), Math.abs(v));
};

/** As pontas de cada seta que chega num nó com forma, e a distância delas ao contorno em px. */
const pontas = (elements) => {
  const live = elements.filter((e) => !e.isDeleted);
  const byId = new Map(live.map((e) => [e.id, e]));
  const out = [];
  for (const a of live.filter((e) => e.type === "arrow")) {
    const p = a.points.map(([x, y]) => [a.x + x, a.y + y]);
    for (const [binding, point] of [[a.startBinding, p[0]], [a.endBinding, p[p.length - 1]]]) {
      const tile = binding && byId.get(binding.elementId);
      if (!tile || tile.type === "rectangle") continue;
      out.push({ seta: a.id, forma: tile.type, px: Number(((depth(tile, point) - 1) * Math.min(tile.width, tile.height) / 2).toFixed(1)) });
    }
  }
  return out;
};

const aplicar = async (page, id, code) => {
  await page.goto(`${base}/scene/${id}`);
  const abrir = page.getByRole("button", { name: "Código do diagrama" });
  if (await abrir.isVisible()) await abrir.click();
  else {
    await page.getByRole("button", { name: "Menu" }).click();
    await page.getByRole("menuitem", { name: "Código do diagrama" }).click();
  }
  await page.getByRole("textbox", { name: "Código do diagrama" }).fill(code);
  await page.getByRole("button", { name: "Aplicar" }).click();
  await page.getByRole("button", { name: "Aplicar" }).waitFor({ timeout: 60000 });
  const fechar = page.locator("aside[data-panel]").getByRole("button", { name: "Fechar painel" });
  if (await fechar.count()) await fechar.first().click();
  await page.getByRole("button", { name: "Caber na tela" }).click();
  await page.waitForTimeout(1500);
};

/** O desenho salvo, depois de o editor parar de gravar. */
const salvo = async (page, id) => {
  let n = -1;
  let igual = 0;
  let scene;
  for (let i = 0; i < 40 && igual < 3; i++) {
    scene = (await api(page, "GET", `/api/scenes/${id}`)).body.scene;
    const now = JSON.stringify(scene.elements.map((e) => [e.id, e.x, e.y, e.version]));
    igual = now.length === n ? igual + 1 : 0;
    n = now.length;
    await page.waitForTimeout(500);
  }
  return scene.elements;
};

const b = await launch(process.env.DRAW_FIREFOX ? { executablePath: process.env.DRAW_FIREFOX } : undefined);
for (const width of widths) {
  const { ctx, page } = await open(b, { width, theme: "claro" });
  const id = (await api(page, "POST", "/api/scenes", { title: "Forma do nó", elements: [] })).body.id;
  for (const conector of ["cotovelo", "reto", "arco"]) {
    await aplicar(page, id, fluxo(conector));
    const elements = await salvo(page, id);
    const tipos = elements.filter((e) => !e.isDeleted && /^dsl-n-[a-z]+$/.test(e.id)).map((e) => `${e.id.slice(6)}=${e.type}`);
    log(`${FASE} ${width}px ${conector}: ${tipos.join(" ")}`);
    if (FASE !== "antes") {
      log(`  pontas de seta em nó com forma: ${JSON.stringify(pontas(elements))}`);
      dentroDoLimite(pontas(elements), `${width} px, conector ${conector}`);
    }
    await shot(page, PR, `05-editor-forma-${conector}-${FASE}-${width}`);
    // O mesmo pelo painel "Estilo do diagrama" (a 1280 px ele fica aberto): troca o conector com o clique, sem mexer no código.
    if (width === 1280 && conector === "cotovelo") {
      for (const nome of ["Reto", "Arco", "Cotovelo"]) {
        await page.getByText(nome, { exact: true }).first().click();
        await page.waitForTimeout(800);
        const feitos = await salvo(page, id);
        log(`${FASE} ${width}px painel, "${nome}": distância das pontas ao contorno (px) ${FASE === "antes" ? "n/a" : JSON.stringify(pontas(feitos).map((p) => p.px))}`);
        if (FASE !== "antes") dentroDoLimite(pontas(feitos), `${width} px, painel "${nome}"`);
        await shot(page, PR, `05-editor-forma-painel-${nome.toLowerCase()}-${FASE}-${width}`);
      }
    }
  }
  await api(page, "DELETE", `/api/scenes/${id}`);
  await ctx.close();
}
await b.close();
log(falhas ? `${falhas} falha(s)` : "tudo ok");
process.exit(falhas ? 1 : 0);
