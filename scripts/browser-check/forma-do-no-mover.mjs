// #383: os três casos de mover do AGENTS.md com losango e elipse feitos pelo código, no app: seta presa (a seta
// acompanha a forma movida), texto preso (o nome acompanha a forma movida e redimensionada) e grupo (o diagrama
// inteiro selecionado anda junto). Mede no desenho salvo onde a ponta de cada seta fica em relação ao contorno.
// Uso: DRAW_PR=<n> node forma-do-no-mover.mjs
import { api, base, launch, log, open, shot } from "./lib.mjs";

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

const b = await launch(process.env.DRAW_FIREFOX ? { executablePath: process.env.DRAW_FIREFOX } : undefined);
const width = 1280;
const { ctx, page } = await open(b, { width, theme: "claro" });
const id = (await api(page, "POST", "/api/scenes", { title: "Forma do nó, mover", elements: [] })).body.id;
await page.goto(`${base}/scene/${id}`);
const abrir = page.getByRole("button", { name: "Código do diagrama" });
await abrir.click();
await page.getByRole("textbox", { name: "Código do diagrama" }).fill(code);
await page.getByRole("button", { name: "Aplicar" }).click();
await page.getByRole("button", { name: "Aplicar" }).waitFor({ timeout: 60000 });
const fechar = page.locator("aside[data-panel]").getByRole("button", { name: "Fechar painel" });
if (await fechar.count()) await fechar.first().click();
await page.getByRole("button", { name: "Caber na tela" }).click();
await page.waitForTimeout(1500);

let elements = await salvo(page, id);
log("antes de mover:", JSON.stringify(resumo(elements)));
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

// 1. Seta presa e texto preso: arrasta o losango 200 px para o lado.
await page.mouse.click(...centro);
await page.waitForTimeout(500);
await shot(page, PR, `05-editor-forma-mover-selecionado-${FASE}-1280`);
await page.mouse.move(...centro);
await page.mouse.down();
await page.mouse.move(centro[0] + 100, centro[1], { steps: 8 });
await page.mouse.move(centro[0] + 200, centro[1], { steps: 8 });
await page.mouse.up();
await page.waitForTimeout(800);
await shot(page, PR, `05-editor-forma-mover-losango-${FASE}-1280`);
elements = await salvo(page, id);
const moved = elements.find((e) => e.id === "dsl-n-ok");
log(`losango movido ${(moved.x - ok.x).toFixed(0)} px em x (zoom ${zoom})`);
log("depois de mover o losango:", JSON.stringify(resumo(elements)));

// 2. Redimensionar a elipse pela alça do canto de baixo à direita.
const inicio = elements.find((e) => e.id === "dsl-n-inicio");
await page.keyboard.press("Escape");
const aoCentro = toScreen([inicio.x + inicio.width / 2, inicio.y + inicio.height / 2]);
await page.mouse.click(...aoCentro);
await page.waitForTimeout(400);
const alca = toScreen([inicio.x + inicio.width, inicio.y + inicio.height]);
await page.mouse.move(alca[0] + 6, alca[1] + 6);
await page.mouse.down();
await page.mouse.move(alca[0] + 46, alca[1] + 26, { steps: 8 });
await page.mouse.up();
await page.waitForTimeout(800);
await shot(page, PR, `05-editor-forma-redimensionar-elipse-${FASE}-1280`);
elements = await salvo(page, id);
const grown = elements.find((e) => e.id === "dsl-n-inicio");
log(`elipse: ${inicio.width.toFixed(0)}×${inicio.height.toFixed(0)} → ${grown.width.toFixed(0)}×${grown.height.toFixed(0)}`);
log("depois de redimensionar a elipse:", JSON.stringify(resumo(elements)));

// 3. Grupo: seleciona tudo e anda com o diagrama inteiro.
await page.keyboard.press("Escape");
await page.mouse.click(1100, 700);
await page.keyboard.press("Control+a");
const antes = new Map(elements.map((e) => [e.id, [e.x, e.y]]));
await page.mouse.move(...centro.map((v, i) => v + (i === 0 ? 200 : 0)));
await page.mouse.down();
await page.mouse.move(centro[0] + 260, centro[1] + 40, { steps: 8 });
await page.mouse.move(centro[0] + 300, centro[1] + 80, { steps: 8 });
await page.mouse.up();
await page.waitForTimeout(800);
await shot(page, PR, `05-editor-forma-mover-grupo-${FASE}-1280`);
elements = await salvo(page, id);
const deltas = new Set(elements.filter((e) => e.type !== "arrow" && antes.has(e.id)).map((e) => `${(e.x - antes.get(e.id)[0]).toFixed(0)},${(e.y - antes.get(e.id)[1]).toFixed(0)}`));
log(`tudo selecionado e movido: deslocamentos distintos dos elementos que não são seta: ${[...deltas].join(" | ")}`);
log("depois de mover tudo:", JSON.stringify(resumo(elements)));

await api(page, "DELETE", `/api/scenes/${id}`);
await ctx.close();
await b.close();
