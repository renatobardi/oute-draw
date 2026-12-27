// #402: Ctrl+A e arrastar não religa a ponta da seta ao nome do nó. Um desenho feito pelo código, com um nó em
// caixa, um em losango e um em elipse (`forma: decisao` e `forma: terminal`, do #383), é aberto no app. Depois do
// gesto, o script mede no desenho salvo a que elemento cada ponta de seta está presa e a que distância do
// contorno do quadrado ela termina. Passa quando as quatro pontas estão presas ao quadrado, a até 2 px do
// contorno, e o desenho andou. Repete a medida depois de desfazer, de refazer e (1280 px) de mover só a elipse.
// Uso: DRAW_PR=<n> [DRAW_FASE=antes|depois] [DRAW_FIREFOX=<firefox do Playwright>] node seta-presa-ao-no.mjs
//  - DRAW_URL: app local em DRAW_AUTH_MODE=dev. Dados de teste só: o repositório é público.
//  - `DRAW_FASE=antes` contra um app da `main`: o esperado é falhar, e as capturas levam `antes`.
// Precisa do Node 22.6+ (lê o compilador do desenho em TypeScript direto de `web/src`).
import { compileDiagram } from "../../web/src/dsl/compile.ts";
import { parseCode } from "../../web/src/dsl/index.ts";
import { toSceneElement } from "../../web/src/engine/draw.ts";
import { api, base, launch, log, open, shot } from "./lib.mjs";

const PR = Number(process.env.DRAW_PR ?? 0);
const FASE = process.env.DRAW_FASE ?? "depois";
const source = `estilo direcao: baixo
inicio "Início"
ok "Aprovado?" [forma: decisao]
seguir "Seguir" [forma: terminal]
inicio > ok
ok > seguir : sim
`;

const parsed = parseCode(source);
if (parsed.errors.length) throw new Error(JSON.stringify(parsed.errors));
const compiled = await compileDiagram(parsed.diagram, source);
const elements = compiled.elements.map((e) => toSceneElement(e));

/** Quanto o ponto está dentro (+) ou fora (−) do contorno, em px: 0 é em cima da linha. */
const depth = (el, [x, y]) => {
  const [rx, ry] = [el.width / 2, el.height / 2];
  const [u, v] = [(x - el.x - rx) / rx, (y - el.y - ry) / ry];
  const d = el.type === "diamond" ? Math.abs(u) + Math.abs(v) : el.type === "ellipse" ? Math.hypot(u, v) : Math.max(Math.abs(u), Math.abs(v));
  return ((1 - d) * Math.min(el.width, el.height)) / 2;
};

const salvo = async (page, id) => {
  let last = "";
  let igual = 0;
  let list = [];
  for (let i = 0; i < 40 && igual < 3; i++) {
    list = (await api(page, "GET", `/api/scenes/${id}`)).body.scene.elements;
    const now = JSON.stringify(list.map((e) => [e.id, e.x, e.y, e.version]));
    igual = now === last ? igual + 1 : 0;
    last = now;
    await page.waitForTimeout(500);
  }
  return list.filter((e) => !e.isDeleted);
};

/** Uma linha por ponta de seta: a que está presa e a distância do contorno do quadrado do nó. */
const pontas = (list) => {
  const by = new Map(list.map((e) => [e.id, e]));
  return list
    .filter((e) => e.type === "arrow")
    .flatMap((a) =>
      [["início", a.startBinding, a.points[0]], ["fim", a.endBinding, a.points[a.points.length - 1]]].map(([lado, b, p]) => {
        const alvo = b && by.get(b.elementId);
        const tile = alvo && by.get(alvo.customData?.dsl ? `dsl-n-${alvo.customData.dsl.id}` : alvo.id);
        const [x, y] = [a.x + p[0], a.y + p[1]];
        return { seta: a.id, lado, presa: b?.elementId ?? "solta", tile: tile?.id, tipo: tile?.type, px: tile ? Number(depth(tile, [x, y]).toFixed(1)) : NaN };
      }),
    );
};

let falhas = 0;
const confere = (ok, texto, extra = "") => {
  if (!ok) falhas++;
  log(`${ok ? "ok" : "FALHA"}: ${texto}${extra ? ` (${extra})` : ""}`);
};
const quadrados = { "dsl-e-0": ["dsl-n-inicio", "dsl-n-ok"], "dsl-e-1": ["dsl-n-ok", "dsl-n-seguir"] };
const confereTodas = (list, quando) => {
  for (const p of pontas(list)) {
    const esperado = quadrados[p.seta][p.lado === "início" ? 0 : 1];
    confere(p.presa === esperado && Math.abs(p.px) <= 2, `${quando}: ${p.seta} ${p.lado} presa a ${p.presa}, ${p.tipo} a ${p.px} px do contorno`, `esperado ${esperado}`);
  }
};

const b = await launch(process.env.DRAW_FIREFOX ? { executablePath: process.env.DRAW_FIREFOX } : undefined);
for (const width of [1280, 390]) {
  const height = width < 500 ? 844 : 800;
  const { ctx, page } = await open(b, { width, theme: "claro" });
  const id = (await api(page, "POST", "/api/scenes", { title: "Seta presa ao nó", elements })).body.id;
  await page.goto(`${base}/scene/${id}`);
  await page.locator("canvas").first().waitFor();
  await page.waitForTimeout(1500);
  const fechar = page.getByRole("button", { name: /^Fechar/ }).first();
  if (await fechar.isVisible().catch(() => false)) await fechar.click();
  let list = await salvo(page, id);
  confereTodas(list, `${width} px antes do gesto`);
  await shot(page, PR, `05-editor-seta-presa-inicio-${FASE}-${width}`);

  // Ctrl+A e arrastar: o desenho cabe sem zoom e fica no meio da área abaixo do cabeçalho (56 px).
  const box = list.filter((e) => e.type !== "arrow");
  const [cx, cy] = [(Math.min(...box.map((e) => e.x)) + Math.max(...box.map((e) => e.x + e.width))) / 2, (Math.min(...box.map((e) => e.y)) + Math.max(...box.map((e) => e.y + e.height))) / 2];
  const inicio = list.find((e) => e.id === "dsl-n-inicio");
  const antes = new Map(list.map((e) => [e.id, [e.x, e.y]]));
  await page.mouse.click(width - 30, 200);
  await page.keyboard.press("Control+a");
  const from = [width / 2 + inicio.x + 12 - cx, 56 + (height - 56) / 2 + inicio.y + 22 - cy];
  await page.mouse.move(...from);
  await page.mouse.down();
  await page.mouse.move(from[0] + 30, from[1] + 40, { steps: 8 });
  await page.mouse.move(from[0] + 60, from[1] + 80, { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(800);
  list = await salvo(page, id);
  const moveu = list.find((e) => e.id === "dsl-n-inicio");
  const [dx, dy] = [moveu.x - antes.get(moveu.id)[0], moveu.y - antes.get(moveu.id)[1]];
  confere(Math.hypot(dx, dy) > 40, `${width} px: o desenho andou com Ctrl+A`, `${dx.toFixed(0)},${dy.toFixed(0)} px`);
  const ids = new Set(list.filter((e) => e.type !== "arrow").map((e) => `${(e.x - antes.get(e.id)[0]).toFixed(0)},${(e.y - antes.get(e.id)[1]).toFixed(0)}`));
  confere(ids.size === 1, `${width} px: tudo que não é seta andou o mesmo tanto`, [...ids].join(" | "));
  confereTodas(list, `${width} px depois do gesto`);
  // Desfazer volta ao desenho de antes do gesto: as setas continuam presas aos quadrados.
  await page.keyboard.press("Control+z");
  list = await salvo(page, id);
  const volta = list.find((e) => e.id === "dsl-n-inicio");
  confere(volta.x === antes.get(volta.id)[0] && volta.y === antes.get(volta.id)[1], `${width} px: um desfazer devolve o desenho ao lugar de antes do gesto`, `${volta.x},${volta.y}`);
  confereTodas(list, `${width} px depois de desfazer`);
  // Refazer traz o gesto de volta, ainda com as pontas nos quadrados.
  await page.keyboard.press("Control+Shift+z");
  list = await salvo(page, id);
  const refeito = list.find((e) => e.id === "dsl-n-inicio");
  confere(refeito.x === moveu.x && refeito.y === moveu.y, `${width} px: refazer leva o desenho ao lugar do gesto`, `${refeito.x},${refeito.y}`);
  confereTodas(list, `${width} px depois de refazer`);
  await page.mouse.click(width - 30, 200); // sem seleção: a captura mostra o desenho, não as alças nem o painel
  await page.waitForTimeout(500);
  await shot(page, PR, `05-editor-seta-presa-apos-gesto-${FASE}-${width}`);
  // A 390 px a folha de propriedades cobre a elipse depois do primeiro clique: o passo vale só na tela larga.
  if (width > 500) {
    // O que se faz depois: mover só a elipse. Presa ao nome, a seta que chega nela passaria a terminar no texto, uns 14 px dentro.
    const seguir = list.find((e) => e.id === "dsl-n-seguir");
    const alvo = [width / 2 + seguir.x + seguir.width / 2 - cx, 56 + (height - 56) / 2 + seguir.y + seguir.height / 2 - cy];
    await page.mouse.move(...alvo);
    await page.mouse.down();
    await page.mouse.move(alvo[0] + 30, alvo[1] + 10, { steps: 8 });
    await page.mouse.move(alvo[0] + 60, alvo[1] + 20, { steps: 8 });
    await page.mouse.up();
    await page.waitForTimeout(800);
    list = await salvo(page, id);
    const andou = list.find((e) => e.id === "dsl-n-seguir");
    confere(andou.x - seguir.x > 40, `${width} px: a elipse andou sozinha`, `${(andou.x - seguir.x).toFixed(0)},${(andou.y - seguir.y).toFixed(0)} px`);
    confereTodas(list, `${width} px depois de mover só a elipse`);
    // Grupo: o nome da elipse (outro elemento, do mesmo grupo) andou com o quadrado.
    const nome = list.find((e) => e.id === "dsl-n-seguir-label");
    const nome0 = elements.find((e) => e.id === "dsl-n-seguir-label");
    const nome1 = antes.get("dsl-n-seguir-label");
    confere(Math.abs(nome.x - nome1[0] - (andou.x - antes.get("dsl-n-seguir")[0])) < 0.5 && Math.abs(nome.y - nome1[1] - (andou.y - antes.get("dsl-n-seguir")[1])) < 0.5 && nome0 !== undefined, `${width} px: o nome da elipse andou o mesmo que o quadrado`);
    // Teclado com a janela aberta: Delete, Tab, setas e Esc não mexem no desenho que está atrás.
    const antesTeclas = JSON.stringify(list.map((e) => [e.id, e.x, e.y, e.width, e.height]));
    await page.getByRole("button", { name: "Compartilhar" }).click();
    await page.waitForTimeout(600);
    confere(await page.getByText(/Membros do workspace já têm acesso/).isVisible().catch(() => false), `${width} px: a janela Compartilhar abriu`);
    for (const k of ["Delete", "Tab", "ArrowRight", "ArrowDown", "Backspace"]) {
      await page.keyboard.press(k);
      await page.waitForTimeout(150);
    }
    await shot(page, PR, `05-editor-seta-presa-janela-teclado-${FASE}-${width}`);
    await page.keyboard.press("Escape");
    await page.waitForTimeout(500);
    confere(!(await page.getByText(/Membros do workspace já têm acesso/).isVisible().catch(() => false)), `${width} px: Esc fechou a janela`);
    list = await salvo(page, id);
    confere(JSON.stringify(list.map((e) => [e.id, e.x, e.y, e.width, e.height])) === antesTeclas, `${width} px: Delete, Tab, setas e Esc com a janela aberta não mudaram o desenho`);
    confereTodas(list, `${width} px depois das teclas`);
  }
  await api(page, "DELETE", `/api/scenes/${id}`);
  await ctx.close();
}
await b.close();
log(falhas ? `${falhas} falha(s)` : "tudo ok");
process.exit(falhas ? 1 : 0);
