// #383: os três casos de mover do AGENTS.md com losango e elipse feitos pelo código, no app: seta presa (a seta
// acompanha a forma movida), texto preso (o nome acompanha a forma movida e redimensionada) e grupo (o diagrama
// inteiro selecionado anda junto). Mede no desenho salvo onde a ponta de cada seta fica em relação ao contorno.
// Uso: DRAW_PR=<n> node forma-do-no-mover.mjs
import { api, base, launch, log, open, shot } from "./lib.mjs";

// O que o script confere e falha (#417), além de registrar: a ponta de cada seta a no máximo `LIMITE_PX` do contorno da forma, o nome
// da forma no centro dela, o rótulo da seta ("sim") preso à seta e a no máximo `LIMITE_ROTULO_PX` do meio do traço dela, a pílula do rótulo "sim" do código ao lado do traço (vão de 6 ± `LIMITE_ROTULO_PX`, sem passar por cima, #483, #565), o grupo
// movido por um deslocamento só. O vão de 1 px é o `gap` da seta presa a uma forma.
const LIMITE_PX = Number(process.env.DRAW_LIMITE_PX ?? 2); // `DRAW_LIMITE_PX=0.1` mostra o script falhando
const LIMITE_ROTULO_PX = 8;
// Quanto o losango anda no arrasto. A 390 px o desenho ocupa a largura da tela: `DRAW_ARRASTO=-50 DRAW_MEIO_X=253 DRAW_MEIO_Y=441`.
const ARRASTO = Number(process.env.DRAW_ARRASTO ?? 200);
// `DRAW_TECLADO=1` (390 px, onde o arrasto do mouse não pega): anda com Shift + setas (5 px cada no Firefox) e não redimensiona a elipse.
const TECLADO = !!process.env.DRAW_TECLADO;
// A 390 px selecionar abre a folha "Propriedades" sobre o canvas: fecha, e a seleção fica.
const fecharFolha = async () => {
  const f = page.locator("aside[data-panel]").getByRole("button", { name: "Fechar painel" });
  if (await f.count()) await f.first().click();
  await page.waitForTimeout(300);
};
const andar = async (dx, dy) => {
  for (let i = 0; i < Math.abs(dx) / 5; i++) await page.keyboard.press(dx < 0 ? "Shift+ArrowLeft" : "Shift+ArrowRight");
  for (let i = 0; i < Math.abs(dy) / 5; i++) await page.keyboard.press(dy < 0 ? "Shift+ArrowUp" : "Shift+ArrowDown");
};
const NASCE_PX = 6; // o vão entre a pílula do rótulo do código e o traço da seta, como nasce (a regra do layout; 4 num trecho deitado)
let falhas = 0;
const confere = (ok, texto, extra = "") => {
  if (!ok) falhas++;
  log(`${ok ? "ok" : "FALHA"}: ${texto}${extra ? ` (${extra})` : ""}`);
};

const PR = Number(process.env.DRAW_PR ?? 0);
// `DRAW_FASE=antes` contra um app da `main` tira o `[forma: …]` (a `main` não o lê): os mesmos gestos em caixas.
const FASE = process.env.DRAW_FASE ?? "depois";
const source = `estilo direcao: baixo
inicio "Início" [forma: terminal]
ok "Aprovado?" [forma: decisao]
seguir "Seguir"
inicio > ok
ok > seguir : sim
`;
const code = FASE === "antes" ? source.replace(/ \[forma: \w+\]/g, "") : source;

const depth = (el, [x, y]) => {
  const [rx, ry] = [el.width / 2, el.height / 2];
  const [u, v] = [(x - el.x - rx) / rx, (y - el.y - ry) / ry];
  return el.type === "diamond" ? Math.abs(u) + Math.abs(v) : el.type === "ellipse" ? Math.hypot(u, v) : Math.max(Math.abs(u), Math.abs(v));
};

const salvo = async (page, id) => {
  let last = "";
  let igual = 0;
  let elements = [];
  for (let i = 0; i < 40 && igual < 3; i++) {
    elements = (await api(page, "GET", `/api/scenes/${id}`)).body.scene.elements;
    const now = JSON.stringify(elements.map((e) => [e.id, e.x, e.y, e.width, e.height, e.version]));
    igual = now === last ? igual + 1 : 0;
    last = now;
    await page.waitForTimeout(500);
  }
  return elements.filter((e) => !e.isDeleted);
};

const resumo = (elements) => {
  const by = new Map(elements.map((e) => [e.id, e]));
  const ponta = (a, binding, i) => {
    const tile = binding && by.get(binding.elementId);
    const p = a.points[i === 0 ? 0 : a.points.length - 1];
    return tile ? `${tile.id.replace("dsl-n-", "")}:${tile.type}@${(((depth(tile, [a.x + p[0], a.y + p[1]]) - 1) * Math.min(tile.width, tile.height)) / 2).toFixed(1)}px` : "solta";
  };
  const setas = elements.filter((e) => e.type === "arrow").map((a) => `${a.id}[${ponta(a, a.startBinding, 0)} → ${ponta(a, a.endBinding, 1)}]`);
  const dentro = (id) => {
    const [t, l] = [by.get(`dsl-n-${id}`), by.get(`dsl-n-${id}-label`)];
    return `${id}: centro do nome a ${(l.x + l.width / 2 - t.x - t.width / 2).toFixed(1)},${(l.y + l.height / 2 - t.y - t.height / 2).toFixed(1)} do centro da forma, forma ${t.width.toFixed(0)}×${t.height.toFixed(0)}`;
  };
  return { setas, nomes: ["inicio", "ok", "seguir"].map(dentro) };
};

/** O vão entre uma caixa e o traço da seta (a poligonal dos pontos dela), no ponto do traço mais perto do meio da caixa. */
const vaoAoTraco = (a, caixa) => {
  const [px, py] = [caixa.x + caixa.width / 2, caixa.y + caixa.height / 2];
  const pts = a.points.map(([x, y]) => [a.x + x, a.y + y]);
  let [menor, vao] = [Infinity, Infinity];
  for (let i = 0; i + 1 < pts.length; i++) {
    const [ax, ay] = pts[i];
    const [dx, dy] = [pts[i + 1][0] - ax, pts[i + 1][1] - ay];
    const len = dx * dx + dy * dy;
    const t = len ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len)) : 0;
    const [fx, fy] = [Math.abs(px - (ax + t * dx)), Math.abs(py - (ay + t * dy))];
    if (Math.hypot(fx, fy) < menor) [menor, vao] = [Math.hypot(fx, fy), Math.max(fx - caixa.width / 2, fy - caixa.height / 2)];
  }
  return vao;
};

/** Depois de cada gesto: pontas no contorno, nome no centro da forma e o rótulo da seta no lugar. */
const conferir = (elements, gesto, comRotulo = !TECLADO) => {
  const by = new Map(elements.map((e) => [e.id, e]));
  const setas = elements.filter((e) => e.type === "arrow");
  const pontas = [];
  for (const a of setas) for (const [binding, i] of [[a.startBinding, 0], [a.endBinding, a.points.length - 1]]) {
    const tile = binding && by.get(binding.elementId);
    if (!tile) { pontas.push({ seta: a.id, px: Infinity }); continue; }
    const px = ((depth(tile, [a.x + a.points[i][0], a.y + a.points[i][1]]) - 1) * Math.min(tile.width, tile.height)) / 2;
    pontas.push({ seta: a.id, forma: tile.type, px: Number(px.toFixed(1)) });
  }
  const longe = pontas.filter((p) => !(Math.abs(p.px) <= LIMITE_PX));
  confere(setas.length === 2 && pontas.length === 4 && !longe.length, `${gesto}: as 4 pontas das 2 setas presas e a no máximo ${LIMITE_PX} px do contorno`, longe.length ? JSON.stringify(longe) : `maior ${Math.max(...pontas.map((p) => Math.abs(p.px)))} px`);
  const nomes = ["inicio", "ok", "seguir"].map((id) => [by.get(`dsl-n-${id}`), by.get(`dsl-n-${id}-label`)]);
  const fora = nomes.filter(([t, l]) => !t || !l || Math.abs(l.x + l.width / 2 - t.x - t.width / 2) > 1 || Math.abs(l.y + l.height / 2 - t.y - t.height / 2) > 1);
  confere(nomes.length === 3 && !fora.length, `${gesto}: o nome de cada uma das 3 formas no centro dela`, fora.map(([t]) => t?.id).join(","));
  // O rótulo que o usuário põe na seta (texto preso a ela, `containerId`): a biblioteca o pinta no meio do traço, e a posição gravada
  // tem de ir junto (`web/src/engine/arrowLabels.ts`). A conta do meio é a de lá: o ponto médio dos dois pontos do centro.
  if (comRotulo) {
    const preso = elements.filter((e) => e.type === "text" && by.get(e.containerId)?.type === "arrow");
    const meio = (a) => { const q = a.points; const [p1, p2] = [q[Math.floor((q.length - 1) / 2)], q[Math.floor(q.length / 2)]]; return [a.x + (p1[0] + p2[0]) / 2, a.y + (p1[1] + p2[1]) / 2]; };
    const lugar = preso.map((r) => { const a = by.get(r.containerId); const [mx, my] = meio(a); return { r, a, px: Math.hypot(r.x + r.width / 2 - mx, r.y + r.height / 2 - my) }; });
    confere(lugar.length === 1 && lugar.every(({ r, a, px }) => r.text === "ida" && px <= LIMITE_ROTULO_PX && (a.boundElements ?? []).some((x) => x.id === r.id)), `${gesto}: o rótulo "ida" que o usuário pôs na seta continua preso a ela e a no máximo ${LIMITE_ROTULO_PX} px do meio do traço`, lugar.map((l) => `${l.r.text}: a ${l.px.toFixed(1)} px do meio, em ${l.a.id}`).join("; ") || "nenhum rótulo preso a seta");
  }
  // O rótulo do código ("sim", #483): uma pílula e o texto dela, sem `containerId`. Nasce ao lado do traço; tem de andar com a seta,
  // e a pílula e o texto ficam juntos (mesmo centro) e do mesmo lado do traço.
  const [pilula, rotulo, seta] = ["pill", "label"].map((k) => by.get(`dsl-e-1-${k}`)).concat(by.get("dsl-e-1"));
  const aoTraco = pilula && rotulo && seta ? vaoAoTraco(seta, pilula) : Infinity;
  const juntos = pilula && rotulo ? Math.hypot(pilula.x + pilula.width / 2 - rotulo.x - rotulo.width / 2, pilula.y + pilula.height / 2 - rotulo.y - rotulo.height / 2) : Infinity;
  confere(aoTraco >= 0 && Math.abs(aoTraco - NASCE_PX) <= LIMITE_ROTULO_PX && juntos <= 1, `${gesto}: o rótulo "${rotulo?.text}" do código (pílula e texto) a ${NASCE_PX} px do traço da seta dele, com no máximo ${LIMITE_ROTULO_PX} px de diferença, e a pílula e o texto com o mesmo centro`, `a ${aoTraco.toFixed(1)} px do traço, pílula e texto a ${juntos.toFixed(1)} px um do outro`);
};

const b = await launch(process.env.DRAW_FIREFOX ? { executablePath: process.env.DRAW_FIREFOX } : undefined);
const width = Number(process.env.DRAW_LARGURA ?? 1280); // 390 para a captura de celular; o centro do desenho vem do canvas
const { ctx, page } = await open(b, { width, theme: "claro" });
const id = (await api(page, "POST", "/api/scenes", { title: "Forma do nó, mover", elements: [] })).body.id;
await page.goto(`${base}/scene/${id}`);
const abrir = page.getByRole("button", { name: "Código do diagrama" });
if (await abrir.isVisible()) await abrir.click();
else {
  // A 390 px o botão está no menu principal.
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

let elements = await salvo(page, id);
log("antes de mover:", JSON.stringify(resumo(elements)));
if (FASE !== "antes") conferir(elements, "antes de mover", false);
const zoom = Number((await page.getByRole("button", { name: /^\d+%$/ }).textContent()).replace("%", "")) / 100;
const box = (el) => ({ x: el.x, y: el.y, width: el.width, height: el.height });
// "Caber na tela" põe o centro do desenho no centro da área livre do canvas, que o painel da esquerda e o
// cabeçalho encolhem; o centro vem de onde o "Caber na tela" deixou o losango na tela.
const all = elements.filter((e) => e.type !== "arrow");
const [x1, y1, x2, y2] = [Math.min(...all.map((e) => e.x)), Math.min(...all.map((e) => e.y)), Math.max(...all.map((e) => e.x + e.width)), Math.max(...all.map((e) => e.y + e.height))];
const area = await page.locator("canvas").last().boundingBox();
const middle = [Number(process.env.DRAW_MEIO_X ?? 804), Number(process.env.DRAW_MEIO_Y ?? 399)];
log(`canvas ${area.x},${area.y} ${area.width}×${area.height}; meio usado ${middle}`);
const toScreen = ([x, y]) => [middle[0] + (x - (x1 + x2) / 2) * zoom, middle[1] + (y - (y1 + y2) / 2) * zoom];
const ok = elements.find((e) => e.id === "dsl-n-ok");
const centro = toScreen([ok.x + ok.width / 2, ok.y + ok.height / 2]);

// 0. O rótulo que o usuário põe na primeira seta (Enter com a seta selecionada): é o que o último passo de cada gesto confere.
if (FASE !== "antes" && !TECLADO) {
  const ida = elements.find((e) => e.id === "dsl-e-0");
  await page.mouse.click(...toScreen([ida.x + ida.points[1][0] / 2, ida.y + ida.points[1][1] / 2]));
  await page.keyboard.press("Enter");
  await page.waitForTimeout(250);
  await page.keyboard.type("ida");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await page.waitForTimeout(400);
  elements = await salvo(page, id);
  conferir(elements, "com o rótulo posto na seta");
}

// 1. Seta presa e texto preso: arrasta o losango 200 px para o lado.
await page.mouse.click(...centro);
await page.waitForTimeout(500);
await shot(page, PR, `05-editor-forma-mover-selecionado-${FASE}-${width}`);
if (TECLADO) {
  await fecharFolha();
  await andar(ARRASTO, 0);
}
else {
  await page.mouse.move(...centro);
  await page.mouse.down();
  await page.mouse.move(centro[0] + ARRASTO / 2, centro[1], { steps: 8 });
  await page.mouse.move(centro[0] + ARRASTO, centro[1], { steps: 8 });
  await page.mouse.up();
}
await page.waitForTimeout(800);
if (TECLADO) {
  await page.mouse.click(width - 15, 180); // canvas vazio: tira a seleção e a folha some
  await page.waitForTimeout(400);
}
await shot(page, PR, `05-editor-forma-mover-losango-${FASE}-${width}`);
elements = await salvo(page, id);
const moved = elements.find((e) => e.id === "dsl-n-ok");
log(`losango movido ${(moved.x - ok.x).toFixed(0)} px em x (zoom ${zoom})`);
log("depois de mover o losango:", JSON.stringify(resumo(elements)));
confere(Math.abs(moved.x - ok.x - ARRASTO) < 2, `o losango andou os ${ARRASTO} px do arrasto`, `${(moved.x - ok.x).toFixed(0)} px`);
if (FASE !== "antes") conferir(elements, "depois de mover o losango");

// 1b. Desfazer e refazer o movimento (#483): o rótulo do código continua legível, sobre a seta.
if (FASE !== "antes") {
  await page.keyboard.press("Control+z");
  await page.waitForTimeout(800);
  elements = await salvo(page, id);
  confere(Math.abs(elements.find((e) => e.id === "dsl-n-ok").x - ok.x) < 2, "desfazer: o losango voltou ao lugar", `${(elements.find((e) => e.id === "dsl-n-ok").x - ok.x).toFixed(1)} px`);
  conferir(elements, "depois de desfazer");
  await page.keyboard.press("Control+Shift+z");
  await page.waitForTimeout(800);
  elements = await salvo(page, id);
  confere(Math.abs(elements.find((e) => e.id === "dsl-n-ok").x - ok.x - ARRASTO) < 2, `refazer: o losango voltou aos ${ARRASTO} px`, `${(elements.find((e) => e.id === "dsl-n-ok").x - ok.x).toFixed(1)} px`);
  conferir(elements, "depois de refazer");
}

// 2. Redimensionar a elipse pela alça do canto de baixo à direita.
const inicio = elements.find((e) => e.id === "dsl-n-inicio");
await page.keyboard.press("Escape");
const aoCentro = toScreen([inicio.x + inicio.width / 2, inicio.y + inicio.height / 2]);
await page.mouse.click(...aoCentro);
await page.waitForTimeout(400);
const alca = toScreen([inicio.x + inicio.width, inicio.y + inicio.height]);
if (!TECLADO) {
  await page.mouse.move(alca[0] + 6, alca[1] + 6);
  await page.mouse.down();
  await page.mouse.move(alca[0] + 46, alca[1] + 26, { steps: 8 });
  await page.mouse.up();
}
await page.waitForTimeout(800);
if (TECLADO) {
  await page.mouse.click(width - 15, 180); // canvas vazio: tira a seleção e a folha some
  await page.waitForTimeout(400);
}
await shot(page, PR, `05-editor-forma-redimensionar-elipse-${FASE}-${width}`);
elements = await salvo(page, id);
const grown = elements.find((e) => e.id === "dsl-n-inicio");
log(`elipse: ${inicio.width.toFixed(0)}×${inicio.height.toFixed(0)} → ${grown.width.toFixed(0)}×${grown.height.toFixed(0)}`);
log("depois de redimensionar a elipse:", JSON.stringify(resumo(elements)));
if (!TECLADO) confere(grown.width > inicio.width && grown.height > inicio.height, "a elipse cresceu", `${inicio.width.toFixed(0)}×${inicio.height.toFixed(0)} → ${grown.width.toFixed(0)}×${grown.height.toFixed(0)}`);
if (FASE !== "antes") conferir(elements, "depois de redimensionar a elipse");

// 3. Grupo: seleciona tudo e anda com o diagrama inteiro.
await page.keyboard.press("Escape");
await page.mouse.click(width - 20, 700);
await page.keyboard.press("Control+a");
const antes = new Map(elements.map((e) => [e.id, [e.x, e.y]]));
if (TECLADO) {
  await fecharFolha();
  await andar(Math.round((ARRASTO * 0.5) / 10) * 10, 80);
}
else {
  await page.mouse.move(...centro.map((v, i) => v + (i === 0 ? ARRASTO : 0)));
  await page.mouse.down();
  await page.mouse.move(centro[0] + ARRASTO * 1.3, centro[1] + 40, { steps: 8 });
  await page.mouse.move(centro[0] + ARRASTO * 1.5, centro[1] + 80, { steps: 8 });
  await page.mouse.up();
}
await page.waitForTimeout(800);
if (TECLADO) {
  await page.mouse.click(width - 15, 180); // canvas vazio: tira a seleção e a folha some
  await page.waitForTimeout(400);
}
await shot(page, PR, `05-editor-forma-mover-grupo-${FASE}-${width}`);
elements = await salvo(page, id);
const deltas = new Set(elements.filter((e) => e.type !== "arrow" && antes.has(e.id)).map((e) => `${(e.x - antes.get(e.id)[0]).toFixed(0)},${(e.y - antes.get(e.id)[1]).toFixed(0)}`));
log(`tudo selecionado e movido: deslocamentos distintos dos elementos que não são seta: ${[...deltas].join(" | ")}`);
log("depois de mover tudo:", JSON.stringify(resumo(elements)));
confere(deltas.size === 1 && !deltas.has("0,0"), "tudo selecionado: as formas e os nomes andaram juntos, com um deslocamento só", [...deltas].join(" | "));
if (FASE !== "antes") conferir(elements, "depois de mover tudo");

await api(page, "DELETE", `/api/scenes/${id}`);
await ctx.close();
await b.close();
log(falhas ? `${falhas} falha(s)` : "tudo ok");
process.exit(falhas ? 1 : 0);
