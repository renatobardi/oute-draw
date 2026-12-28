// #447: a chave de vista no app. Troca plana ↔ isométrica pelo painel "Estilo do diagrama" (e pelo campo Vista do painel de código),
// um passo no histórico (Ctrl+Z desfaz, Ctrl+Shift+Z refaz), "Vista plana" devolve o desenho de antes, e os três casos de mover do
// AGENTS.md com blocos: seta presa (a ponta acompanha o topo do bloco movido), texto preso (o nome fica no centro do topo) e grupo (as
// peças do bloco andam juntas e o diagrama inteiro selecionado anda por um deslocamento só). Confere também a ordem de pintura
// depois de arrastar, desfazer e refazer (condição 1 do spike #446) e que Delete, Backspace, Esc, Tab e setas, com o foco no painel,
// não mexem no desenho. Mede tudo no desenho salvo e falha quando fora dos limites.
// Uso: DRAW_PR=<n> BROWSER=chromium|webkit|firefox node vista-isometrica.mjs   (DRAW_LARGURA=390 para a captura de celular)
import { api, base, launch, log, open, shot } from "./lib.mjs";

const LIMITE_PX = Number(process.env.DRAW_LIMITE_PX ?? 2.5); // `DRAW_LIMITE_PX=0.1` mostra o script falhando
const PR = Number(process.env.DRAW_PR ?? 0);
const width = Number(process.env.DRAW_LARGURA ?? 1280);
const ARRASTO = Number(process.env.DRAW_ARRASTO ?? 160);
const TEMA = process.env.DRAW_TEMA ?? "claro";
let falhas = 0;
const confere = (ok, texto, extra = "") => {
  if (!ok) falhas++;
  log(`${ok ? "ok" : "FALHA"}: ${texto}${extra ? ` (${extra})` : ""}`);
};

const CODIGO = `site "Site" [papel: externo]
grupo "Nuvem" papel: servico {
  gw "Gateway" [icone: servidor, legenda: "HTTP 3000"]
  api "API" [legenda: "TCP 3001"]
  db "Postgres" [icone: banco, legenda: "SQL", papel: dados]
}
ok "Ok?" [forma: decisao]
site > gw
gw > api : chama
api > db
api > ok
`;

const b = await launch();
const { ctx, page } = await open(b, { width, theme: TEMA });
const id = (await api(page, "POST", "/api/scenes", { title: "Vista isométrica", elements: [] })).body.id;
const salvo = async () => {
  let last = "";
  let igual = 0;
  let elements = [];
  for (let i = 0; i < 40 && igual < 2; i++) {
    elements = (await api(page, "GET", `/api/scenes/${id}`)).body.scene.elements;
    const now = JSON.stringify(elements.map((e) => [e.id, e.x, e.y, e.width, e.height, e.version, e.index]));
    igual = now === last ? igual + 1 : 0;
    last = now;
    await page.waitForTimeout(400);
  }
  return elements.filter((e) => !e.isDeleted);
};
const kind = (e) => e.customData?.dsl?.k;
const LIMITE_ROTULO_PX = 8;
let nasce; // a distância do rótulo do código ao traço da seta, na primeira medida
/** Distância de um ponto ao traço da seta (a poligonal dos pontos dela). */
const distanciaAoTraco = (a, [px, py]) => {
  const pts = a.points.map(([x, y]) => [a.x + x, a.y + y]);
  let menor = Infinity;
  for (let i = 0; i + 1 < pts.length; i++) {
    const [ax, ay] = pts[i];
    const [dx, dy] = [pts[i + 1][0] - ax, pts[i + 1][1] - ay];
    const len = dx * dx + dy * dy;
    const t = len ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len)) : 0;
    menor = Math.min(menor, Math.hypot(px - (ax + t * dx), py - (ay + t * dy)));
  }
  return menor;
};
const por = (els) => new Map(els.map((e) => [e.id, e]));

/** A que profundidade do contorno do topo (losango ou elipse) o ponto está: 0 no contorno, negativo dentro. */
const fundura = (t, [x, y]) => {
  const [rx, ry] = [t.width / 2, t.height / 2];
  const [u, v] = [(x - t.x - rx) / rx, (y - t.y - ry) / ry];
  return ((t.type === "ellipse" ? Math.hypot(u, v) : Math.abs(u) + Math.abs(v)) - 1) * Math.min(rx, ry);
};

/** Pontas das setas presas ao topo do bloco, nome no centro do topo, peças do bloco juntas. */
const conferir = (els, gesto) => {
  const m = por(els);
  const setas = els.filter((e) => e.type === "arrow" && kind(e) === "edge");
  const pontas = [];
  for (const a of setas) for (const [binding, i] of [[a.startBinding, 0], [a.endBinding, a.points.length - 1]]) {
    const t = binding && m.get(binding.elementId);
    pontas.push(t ? Number(fundura(t, [a.x + a.points[i][0], a.y + a.points[i][1]]).toFixed(1)) : Infinity);
  }
  const longe = pontas.filter((p) => !(Math.abs(p) <= LIMITE_PX));
  confere(setas.length === 4 && pontas.length === 8 && !longe.length, `${gesto}: as 8 pontas das 4 setas presas ao topo e a no máximo ${LIMITE_PX} px do contorno`, longe.length ? JSON.stringify(pontas) : `maior ${Math.max(...pontas.map(Math.abs))} px`);
  // O rótulo do código ("chama": pílula e texto, sem `containerId`) fica junto da seta dele: no mesmo centro um do outro e à mesma
  // distância do traço de quando nasceu, com `LIMITE_ROTULO_PX` de folga (a regra do #483, na vista isométrica).
  const [pilula, rotulo, seta] = ["dsl-e-1-pill", "dsl-e-1-label", "dsl-e-1"].map((i) => m.get(i));
  if (pilula && rotulo && seta) {
    const centro = (e) => [e.x + e.width / 2, e.y + e.height / 2];
    const ao = distanciaAoTraco(seta, centro(pilula));
    const juntos = Math.hypot(...centro(pilula).map((v, i) => v - centro(rotulo)[i]));
    nasce ??= ao;
    confere(Math.abs(ao - nasce) <= LIMITE_ROTULO_PX && juntos <= 1, `${gesto}: o rótulo "${rotulo.text}" (pílula e texto) à distância de nascença do traço da seta dele (${nasce.toFixed(1)} px, folga ${LIMITE_ROTULO_PX} px), com o mesmo centro`, `a ${ao.toFixed(1)} px do traço, pílula e texto a ${juntos.toFixed(1)} px um do outro`);
  }
  const tiles = els.filter((e) => kind(e) === "node");
  const fora = tiles.filter((t) => {
    const l = m.get(`${t.id}-label`);
    return !l || Math.abs(l.x + l.width / 2 - t.x - t.width / 2) > 1 || l.y < t.y || l.y + l.height > t.y + t.height;
  });
  confere(tiles.length === 5 && !fora.length, `${gesto}: o nome de cada um dos 5 blocos centrado e dentro do topo`, fora.map((t) => t.id).join(","));
  // As peças de um bloco (laterais, topo, ícone, nome, legenda) mantêm a posição em relação ao topo.
  const soltas = tiles.flatMap((t) => els.filter((e) => e.groupIds?.[0] === t.groupIds?.[0] && e.id !== t.id && !["nlabel", "ncaption", "icon"].includes(kind(e))).filter((e) => e.type === "line" && (e.x < t.x - 1 || e.x + e.width > t.x + t.width + 1)));
  confere(!soltas.length, `${gesto}: as laterais de cada bloco dentro da largura do topo`, soltas.map((e) => e.id).join(","));
};

/** A ordem de pintura dos blocos: de trás para frente pelo y do centro do topo. */
const ordem = (els, gesto) => {
  const tiles = els.filter((e) => kind(e) === "node");
  const pintura = [...tiles].sort((a, c) => (a.index < c.index ? -1 : 1)).map((t) => t.y + t.height / 2);
  const certo = [...pintura].sort((x, y) => x - y);
  confere(JSON.stringify(pintura) === JSON.stringify(certo), `${gesto}: os blocos pintados de trás para frente (y do centro do topo crescente)`, pintura.map((v) => v.toFixed(0)).join(" < "));
  // Cada bloco contínuo: lateral por baixo, topo e nome por cima (as peças de uma cópia acham-se pelo grupo, não pelo id).
  const peca = (t, k) => els.find((e) => e.groupIds?.[0] === t.groupIds?.[0] && kind(e) === k);
  const sobrepostas = tiles.filter((t) => {
    const lado = peca(t, "nside");
    const nome = peca(t, "nlabel");
    return !(lado && nome && lado.index < t.index && t.index < nome.index);
  });
  confere(!sobrepostas.length, `${gesto}: em cada bloco, lateral por baixo, topo e nome por cima`, sobrepostas.map((t) => t.id).join(","));
};

// 1. Desenha o diagrama em plano pelo painel de código (o "antes").
await page.goto(`${base}/scene/${id}`);
const abrir = page.getByRole("button", { name: "Código do diagrama" });
const menu = async () => {
  if (await abrir.isVisible()) await abrir.click();
  else {
    await page.getByRole("button", { name: "Menu" }).click();
    await page.getByRole("menuitem", { name: "Código do diagrama" }).click();
  }
};
await menu();
await page.getByRole("textbox", { name: "Código do diagrama" }).fill(CODIGO);
await page.getByRole("button", { name: "Aplicar" }).click();
await page.getByRole("button", { name: "Aplicar" }).waitFor({ timeout: 60000 });
const campo = page.getByRole("combobox", { name: /^Vista/ });
confere(await campo.count() === 1 && (await campo.inputValue()) === "flat", "painel de código: o campo Vista mostra Plana");
await shot(page, PR, `05-editor-vista-codigo-plana-antes-${width}`);
const fechar = page.locator("aside[data-panel]").getByRole("button", { name: "Fechar painel" });
if (await fechar.count()) await fechar.first().click();
await page.getByRole("button", { name: "Caber na tela" }).click();
await page.waitForTimeout(1200);
const plano = await salvo();
await shot(page, PR, `05-editor-vista-plana-antes-${width}`);
confere(plano.filter((e) => kind(e) === "node").length === 5 && !plano.some((e) => kind(e) === "nside"), "plana: 5 nós e nenhuma peça de bloco");

// 2. Painel "Estilo do diagrama" → Vista → Isométrica (um passo do histórico).
const painel = async () => {
  const aside = page.getByRole("complementary", { name: "Estilo do diagrama" });
  if (!(await aside.isVisible())) await page.getByRole("button", { name: "Estilo do diagrama" }).click();
  await aside.waitFor();
  return aside;
};
let aside = await painel();
const vista = (n) => aside.getByRole("radiogroup", { name: "Vista" }).getByRole("radio", { name: n });
confere((await vista("Plana").getAttribute("aria-checked")) === "true" && (await vista("Isométrica").getAttribute("aria-checked")) === "false", "painel: Vista marca Plana");
await shot(page, PR, `05-editor-vista-painel-plana-${width}`);
await vista("Isométrica").click();
await page.waitForTimeout(2500);
aside = await painel();
confere((await vista("Isométrica").getAttribute("aria-checked")) === "true", "painel: depois de clicar, Vista marca Isométrica");
const iso0 = await salvo();
confere(iso0.filter((e) => kind(e) === "node" && e.customData.dsl.iso === 1).length === 5, "isométrica: os 5 nós são blocos");
confere(iso0.filter((e) => kind(e) === "nside").length === 9, "isométrica: 4 blocos com 2 laterais e o cilindro com o corpo (9 peças)");
confere(iso0.some((e) => kind(e) === "group" && e.type === "line"), "isométrica: o grupo é um piso (polígono)");
confere(iso0.find((e) => e.id === "dsl-n-db")?.type === "ellipse", "isométrica: o banco é um cilindro (elipse no topo)");
confere(iso0.find((e) => e.id === "dsl-n-site-left")?.strokeStyle === "dashed", "isométrica: o externo é tracejado");
conferir(iso0, "isométrica, recém-desenhada");
ordem(iso0, "isométrica, recém-desenhada");
// A 390 px o painel abre como folha por um botão: fecha antes de caber na tela, senão o canvas útil é menor e o zoom sai menor.
if (width < 500) { const f = page.getByRole("button", { name: "Estilo do diagrama" }); if (await f.count()) await f.first().click(); await page.waitForTimeout(300); }
await page.getByRole("button", { name: "Caber na tela" }).click();
await page.waitForTimeout(1200);
await shot(page, PR, `05-editor-vista-isometrica-depois-${width}`);

// 2b. O código ganhou a linha `vista`.
await menu();
const texto = await page.getByRole("textbox", { name: "Código do diagrama" }).inputValue();
confere(/^estilo vista: isometrica$/m.test(texto), "o código ganhou `estilo vista: isometrica`", JSON.stringify(texto.split("\n")[0]));
confere((await campo.inputValue()) === "isometric", "painel de código: o campo Vista mostra Isométrica");
await shot(page, PR, `05-editor-vista-codigo-isometrica-depois-${width}`);
const f2 = page.locator("aside[data-panel]").getByRole("button", { name: "Fechar painel" });
if (await f2.count()) await f2.first().click();

// 3. Um Ctrl+Z desfaz a troca de vista; Ctrl+Shift+Z a refaz.
await page.mouse.click(width - 20, 700);
await page.keyboard.press("Control+z");
await page.waitForTimeout(1500);
let els = await salvo();
confere(!els.some((e) => kind(e) === "nside") && els.filter((e) => kind(e) === "node").length === 5, "Ctrl+Z: de volta ao plano, num passo só");
await page.keyboard.press("Control+Shift+z");
await page.waitForTimeout(1500);
els = await salvo();
confere(els.filter((e) => kind(e) === "nside").length === 9, "Ctrl+Shift+Z: a isométrica volta, num passo só");

// 4. Teclado com o foco no painel: nada atrás muda.
aside = await painel();
const antesTeclas = JSON.stringify((await salvo()).map((e) => [e.id, e.x, e.y, e.width, e.height]));
await vista("Plana").focus();
for (const k of ["Delete", "Backspace", "Tab", "ArrowRight", "ArrowDown", "ArrowLeft", "ArrowUp", "Escape"]) await page.keyboard.press(k);
await page.waitForTimeout(800);
confere(JSON.stringify((await salvo()).map((e) => [e.id, e.x, e.y, e.width, e.height])) === antesTeclas, "Delete, Backspace, Tab, setas e Esc com o foco no painel: o desenho não muda");

// 5. Mover (só o app de mesa: o arrasto do mouse não pega a 390 px).
if (width >= 500) {
  await page.getByRole("button", { name: "Caber na tela" }).click();
  await page.waitForTimeout(1500);
  // O zoom vale depois do "Caber na tela", que o muda.
  const zoom = Number((await page.getByRole("button", { name: /^\d+%$/ }).textContent()).replace("%", "")) / 100;
  els = await salvo();
  // O "Caber na tela" centra o desenho todo, as linhas de volta inclusive. Linha e seta guardam `x`, `y` no primeiro ponto: a caixa
  // delas vem dos pontos.
  const caixa = (e) => {
    const p = e.points?.length ? e.points : [[0, 0], [e.width, e.height]];
    const xs = p.map(([x]) => e.x + x);
    const ys = p.map(([, y]) => e.y + y);
    return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  };
  const [x1, y1, x2, y2] = els.map(caixa).reduce((a, c) => [Math.min(a[0], c[0]), Math.min(a[1], c[1]), Math.max(a[2], c[2]), Math.max(a[3], c[3])]);
  const middle = [Number(process.env.DRAW_MEIO_X ?? 804), Number(process.env.DRAW_MEIO_Y ?? 399)];
  const toScreen = ([x, y]) => [middle[0] + (x - (x1 + x2) / 2) * zoom, middle[1] + (y - (y1 + y2) / 2) * zoom];
  const centroDe = (e) => toScreen([e.x + e.width / 2, e.y + e.height / 2]);
  conferir(els, "antes de mover");

  // 5a. Seta presa, texto preso e grupo do bloco: arrasta o bloco `api` para baixo e para o lado, passando à frente do `db`.
  const api0 = els.find((e) => e.id === "dsl-n-api");
  const peças = els.filter((e) => e.groupIds?.[0] === api0.groupIds[0]);
  const antes = new Map(peças.map((e) => [e.id, [e.x, e.y]]));
  const ponto = centroDe(api0);
  await page.mouse.click(...ponto);
  await page.waitForTimeout(400);
  await shot(page, PR, `05-editor-vista-bloco-selecionado-${width}`);
  await page.mouse.move(...ponto);
  await page.mouse.down();
  await page.mouse.move(ponto[0] + ARRASTO / 2, ponto[1] + ARRASTO / 2, { steps: 8 });
  await page.mouse.move(ponto[0] + ARRASTO, ponto[1] + ARRASTO * 0.6, { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(1200);
  els = await salvo();
  const depois = els.filter((e) => e.groupIds?.[0] === api0.groupIds[0]);
  const deltas = new Set(depois.map((e) => `${(e.x - antes.get(e.id)[0]).toFixed(0)},${(e.y - antes.get(e.id)[1]).toFixed(0)}`));
  confere(depois.length === peças.length && deltas.size === 1 && !deltas.has("0,0"), "arrastar o bloco: as 6 peças (2 laterais, topo, nome, legenda) andaram por um deslocamento só", [...deltas].join(" | "));
  conferir(els, "depois de arrastar o bloco");
  ordem(els, "depois de arrastar o bloco");
  await shot(page, PR, `05-editor-vista-bloco-arrastado-${width}`);

  // 5b. Desfazer e refazer: o bloco volta e a ordem de pintura acompanha.
  await page.keyboard.press("Control+z");
  await page.waitForTimeout(1200);
  els = await salvo();
  confere(Math.abs(els.find((e) => e.id === "dsl-n-api").x - api0.x) < 1.5, "Ctrl+Z: o bloco voltou ao lugar", `${(els.find((e) => e.id === "dsl-n-api").x - api0.x).toFixed(1)} px`);
  conferir(els, "depois de desfazer");
  ordem(els, "depois de desfazer");
  await page.keyboard.press("Control+Shift+z");
  await page.waitForTimeout(1200);
  els = await salvo();
  confere(Math.abs(els.find((e) => e.id === "dsl-n-api").x - api0.x - Number(ARRASTO)) < 3, "Ctrl+Shift+Z: o bloco voltou ao destino", `${(els.find((e) => e.id === "dsl-n-api").x - api0.x).toFixed(1)} px`);
  conferir(els, "depois de refazer");
  ordem(els, "depois de refazer");

  // 5c. Duplicar (Ctrl+D) e colar (Ctrl+C, Ctrl+V): a cópia entra na ordem certa.
  await page.keyboard.press("Control+d");
  await page.waitForTimeout(1200);
  els = await salvo();
  const copia = els.filter((e) => kind(e) === "node").length;
  confere(copia === 6, "Ctrl+D: o bloco duplicado é um sexto bloco", `${copia} blocos`);
  ordem(els, "depois de duplicar");
  await page.keyboard.press("Control+z");
  await page.waitForTimeout(1000);

  // 5d. Grupo: seleciona tudo e anda com o diagrama inteiro.
  await page.keyboard.press("Escape");
  await page.mouse.click(width - 20, 700);
  await page.keyboard.press("Control+a");
  els = await salvo();
  const a0 = new Map(els.map((e) => [e.id, [e.x, e.y]]));
  const c0 = centroDe(els.find((e) => e.id === "dsl-n-gw"));
  await page.mouse.move(...c0);
  await page.mouse.down();
  await page.mouse.move(c0[0] + 30, c0[1] + 20, { steps: 6 });
  await page.mouse.move(c0[0] + 60, c0[1] + 40, { steps: 6 });
  await page.mouse.up();
  await page.waitForTimeout(1200);
  els = await salvo();
  const quem = (e) => `${(e.x - a0.get(e.id)[0]).toFixed(0)},${(e.y - a0.get(e.id)[1]).toFixed(0)}`;
  // O rótulo da seta (pílula e texto do código) é conferido à parte, junto da seta (`conferir`): ele não anda por um deslocamento fixo.
  const movidos = els.filter((e) => e.type !== "arrow" && a0.has(e.id) && !["epill", "elabel"].includes(kind(e)));
  const d2 = new Set(movidos.map(quem));
  confere(d2.size === 1 && !d2.has("0,0"), "tudo selecionado: pisos, blocos e nomes andaram juntos, com um deslocamento só", [...d2].map((d) => `${d}: ${movidos.filter((e) => quem(e) === d).length} elementos${d2.size > 1 ? ` (${movidos.filter((e) => quem(e) === d).slice(0, 4).map((e) => e.id).join(", ")})` : ""}`).join(" | "));
  conferir(els, "depois de mover tudo");
  ordem(els, "depois de mover tudo");
  await shot(page, PR, `05-editor-vista-mover-tudo-${width}`);
}

// 6. Voltar para plano: o desenho de antes (mesmas peças e posições do que o código gera em plano).
await page.keyboard.press("Escape");
await page.mouse.click(width - 30, 110);
await page.waitForTimeout(500);
aside = await painel();
await vista("Plana").click();
await page.waitForTimeout(2500);
els = await salvo();
confere(!els.some((e) => kind(e) === "nside") && els.filter((e) => kind(e) === "node").length === 5 && !els.some((e) => kind(e) === "group" && e.type === "line"), "Vista Plana: sem peças de bloco nem piso em polígono");
const ids = (l) => l.filter((e) => e.customData?.dsl).map((e) => e.id).sort().join(",");
confere(ids(els) === ids(plano), "Vista Plana: as mesmas peças do desenho de antes");
const geo = (l) => JSON.stringify(l.filter((e) => e.customData?.dsl).sort((a, c) => (a.id < c.id ? -1 : 1)).map((e) => [e.id, e.type, e.width, e.height]));
const [g1, g2] = [JSON.parse(geo(els)), JSON.parse(geo(plano))];
const diferem = g1.filter((x, i) => JSON.stringify(x) !== JSON.stringify(g2[i]));
confere(!diferem.length && g1.length === g2.length, "Vista Plana: os mesmos tipos e tamanhos do desenho de antes", diferem.slice(0, 3).map((x) => `${x} contra ${JSON.stringify(g2.find((y) => y[0] === x[0]))}`).join("; "));
await shot(page, PR, `05-editor-vista-plana-depois-${width}`);

await api(page, "DELETE", `/api/scenes/${id}`);
await ctx.close();
await b.close();
log(falhas ? `${falhas} falha(s)` : "tudo ok");
process.exit(falhas ? 1 : 0);
