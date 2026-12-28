// #402: Ctrl+A e arrastar não religa a ponta da seta ao nome do nó. Um desenho feito pelo código, com um nó em
// caixa, um em losango e um em elipse (`forma: decisao` e `forma: terminal`, do #383), é aberto no app. Depois do
// gesto, o script mede no desenho salvo a que elemento cada ponta de seta está presa e a que distância do
// contorno do quadrado ela termina. Passa quando as quatro pontas estão presas ao quadrado, a até 2 px do
// contorno, e o desenho andou. Repete a medida depois de desfazer, de refazer e (1280 px) de mover só a elipse.
// Uso: DRAW_PR=<n> [DRAW_FASE=antes|depois] [DRAW_FIREFOX=<firefox do Playwright>] node seta-presa-ao-no.mjs
// #538: depois, o mesmo com as setas do teclado (Ctrl+A e setas), com um nó com ícone a mais; mede também o
// código lido do desenho.
//  - DRAW_URL: app local em DRAW_AUTH_MODE=dev. Dados de teste só: o repositório é público.
//  - `DRAW_FASE=antes` contra um app da `main`: o esperado é falhar, e as capturas levam `antes`.
// Precisa do Node 22.6+ (lê o compilador do desenho em TypeScript direto de `web/src`).
import { compileDiagram } from "../../web/src/dsl/compile.ts";
import { codeFromScene, parseCode } from "../../web/src/dsl/index.ts";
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
// `ref`: a distância de antes do gesto. A linha que desce de um nó com ícone começa embaixo do nome, fora do quadrado.
const confereTodas = (list, quando, ligacoes = quadrados, ref) => {
  for (const p of pontas(list)) {
    const esperado = ligacoes[p.seta][p.lado === "início" ? 0 : 1];
    const px = ref ? ref.find((r) => r.seta === p.seta && r.lado === p.lado).px : 0;
    confere(p.presa === esperado && Math.abs(p.px - px) <= 2, `${quando}: ${p.seta} ${p.lado} presa a ${p.presa}, ${p.tipo} a ${p.px} px do contorno`, `esperado ${esperado}`);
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
// #538: o mesmo defeito pelas setas do teclado. Caixa, losango, elipse e nó com ícone; Ctrl+A e setas.
const teclado = `estilo direcao: baixo
inicio "Início"
base "Base" [icone: banco]
ok "Aprovado?" [forma: decisao]
seguir "Seguir" [forma: terminal]
inicio > base
base > ok
ok > seguir : sim
`;
const lido = parseCode(teclado);
if (lido.errors.length) throw new Error(JSON.stringify(lido.errors));
const compilado = await compileDiagram(lido.diagram, teclado);
const desenhoTeclado = compilado.elements.map((e) => toSceneElement(e));
// Texto preso: uma forma feita à mão, fora do código, com o texto dentro dela.
const molde = (id) => desenhoTeclado.find((e) => e.id === id);
const caixa = { ...molde("dsl-n-inicio"), id: "mao-caixa", x: molde("dsl-n-inicio").x + 220, width: 140, height: 60, customData: undefined, groupIds: [], boundElements: [{ id: "mao-texto", type: "text" }] };
const texto = { ...molde("dsl-n-inicio-label"), id: "mao-texto", x: caixa.x + 45, y: caixa.y + 20, width: 50, height: 20, text: "Nota", originalText: "Nota", textAlign: "center", verticalAlign: "middle", containerId: "mao-caixa", customData: undefined, groupIds: [] };
desenhoTeclado.push(caixa, texto);
const quadradosTeclado = { "dsl-e-0": ["dsl-n-inicio", "dsl-n-base"], "dsl-e-1": ["dsl-n-base", "dsl-n-ok"], "dsl-e-2": ["dsl-n-ok", "dsl-n-seguir"] };
const gestos = [
  ["um toque", ["ArrowRight"]],
  ["vários toques", ["ArrowDown", "ArrowDown", "ArrowRight", "ArrowLeft", "ArrowUp"]],
  ["com Shift", ["Shift+ArrowRight", "Shift+ArrowRight", "Shift+ArrowDown", "Shift+ArrowDown"]],
];
for (const width of [1280, 390]) {
  const { ctx, page } = await open(b, { width, theme: "claro" });
  const id = (await api(page, "POST", "/api/scenes", { title: "Seta presa ao nó, teclado", elements: desenhoTeclado })).body.id;
  // A figura do ícone: sem o arquivo o nó abre com o quadro de imagem vazio.
  for (const f of compilado.files) {
    const [, mime, data] = /^data:([^;,]+);base64,(.*)$/s.exec(f.dataURL) ?? [];
    if (data) await page.context().request.put(`${base}/api/scenes/${id}/files/${f.id}`, { headers: { "Content-Type": mime, "Sec-Fetch-Site": "same-origin" }, data: Buffer.from(data, "base64") });
  }
  await page.goto(`${base}/scene/${id}`);
  await page.locator("canvas").first().waitFor();
  await page.waitForTimeout(1500);
  const fechar = page.getByRole("button", { name: /^Fechar/ }).first();
  if (await fechar.isVisible().catch(() => false)) await fechar.click();
  let list = await salvo(page, id);
  confereTodas(list, `${width} px teclado, antes`, quadradosTeclado, pontas(list));
  const codigo = codeFromScene(list);
  await shot(page, PR, `05-editor-seta-presa-teclado-inicio-${FASE}-${width}`);
  const ref = pontas(list);
  const inicial = list;
  const lugar = (l, id) => l.find((e) => e.id === id);
  /** Quanto o elemento andou de `l0` para `l1`. */
  const andou = (l0, l1, id) => `${(lugar(l1, id).x - lugar(l0, id).x).toFixed(0)},${(lugar(l1, id).y - lugar(l0, id).y).toFixed(0)}`;
  const tecla = async (teclas) => {
    for (const k of teclas) {
      await page.keyboard.press(k);
      await page.waitForTimeout(100);
    }
    await page.waitForTimeout(800);
    return salvo(page, id);
  };
  const confereTudo = (quando) => {
    confereTodas(list, `${width} px teclado, ${quando}`, quadradosTeclado, ref);
    confere(codeFromScene(list) === codigo, `${width} px teclado, ${quando}: o código lido do desenho é o mesmo`);
  };
  await page.mouse.click(width - 30, 200);
  await page.keyboard.press("Control+a");
  for (const [nome, teclas] of gestos) {
    const antes = list;
    list = await tecla(teclas);
    confere(andou(antes, list, "dsl-n-inicio") !== "0,0", `${width} px teclado, ${nome}: o desenho andou`, `${andou(antes, list, "dsl-n-inicio")} px`);
    confere(andou(antes, list, "mao-caixa") === andou(antes, list, "mao-texto"), `${width} px teclado, ${nome}: o texto preso andou com a forma`);
    confereTudo(nome);
  }
  await page.mouse.click(width - 30, 200);
  await page.waitForTimeout(500);
  await shot(page, PR, `05-editor-seta-presa-teclado-apos-${FASE}-${width}`);
  if (codeFromScene(list) !== codigo) log(`código lido depois:\n${codeFromScene(list)}`);
  // Só na tela larga (a 390 px a folha de propriedades cobre o desenho): mover um nó e uma forma sozinhos.
  if (width > 500) {
    const box = list.filter((e) => e.type !== "arrow");
    const meio = (lo, hi) => (Math.min(...box.map(lo)) + Math.max(...box.map(hi))) / 2;
    // O desenho abre no meio da área abaixo do cabeçalho; o zero é o de antes dos gestos.
    const [ox, oy] = [meio((e) => e.x, (e) => e.x + e.width), meio((e) => e.y, (e) => e.y + e.height)];
    const [dx, dy] = [lugar(list, "dsl-n-inicio").x - lugar(inicial, "dsl-n-inicio").x, lugar(list, "dsl-n-inicio").y - lugar(inicial, "dsl-n-inicio").y];
    const naTela = (e, fx, fy) => [width / 2 + e.x + e.width * fx - ox + dx, 56 + (800 - 56) / 2 + e.y + e.height * fy - oy + dy];
    for (const [alvo, partes, nome] of [
      ["dsl-n-base", ["dsl-n-base-label", "dsl-n-base-icon"], "nó com ícone (grupo)"],
      ["dsl-n-ok", ["dsl-n-ok-label"], "losango (grupo)"],
      ["dsl-n-seguir", ["dsl-n-seguir-label"], "elipse (grupo)"],
      ["mao-caixa", ["mao-texto"], "forma com texto preso"],
    ]) {
      await page.mouse.click(width - 30, 200);
      await page.mouse.click(...naTela(lugar(list, alvo), 0.2, 0.5));
      const antes = list;
      list = await tecla(["Shift+ArrowRight", "Shift+ArrowRight"]);
      confere(andou(antes, list, alvo) === "10,0" && partes.every((p) => andou(antes, list, p) === "10,0"), `${width} px teclado, só ${nome}: andou inteiro`, [alvo, ...partes].map((p) => andou(antes, list, p)).join(" | "));
      confere(andou(antes, list, alvo === "dsl-n-base" ? "dsl-n-ok" : "dsl-n-base") === "0,0", `${width} px teclado, só ${nome}: os outros ficaram`);
      for (const p of pontas(list)) confere(p.presa === quadradosTeclado[p.seta][p.lado === "início" ? 0 : 1], `${width} px teclado, só ${nome}: ${p.seta} ${p.lado} presa a ${p.presa}`);
    }
    // Desfazer e refazer. A biblioteca não dá passo próprio ao movimento por teclado (na `main` também): ele entra no
    // passo do gesto seguinte. Um arrasto com o mouse fecha o passo, e desfazer passa pelos gestos do teclado.
    await page.mouse.click(width - 30, 200);
    const de = naTela(lugar(list, "dsl-n-seguir"), 0.2, 0.5);
    await page.mouse.move(...de);
    await page.mouse.down();
    await page.mouse.move(de[0] + 40, de[1] + 20, { steps: 8 });
    await page.mouse.up();
    await page.waitForTimeout(800);
    list = await salvo(page, id);
    for (const [quando, atalho] of [["depois de desfazer", "Control+z"], ["depois de refazer", "Control+Shift+z"]]) {
      await page.keyboard.press(atalho);
      list = await salvo(page, id);
      for (const p of pontas(list)) confere(p.presa === quadradosTeclado[p.seta][p.lado === "início" ? 0 : 1], `${width} px teclado, ${quando}: ${p.seta} ${p.lado} presa a ${p.presa}`);
      confere(codeFromScene(list) === codigo, `${width} px teclado, ${quando}: o código lido do desenho é o mesmo`);
    }
    // Uma seta levada para longe sozinha continua se soltando: a reposição só vale para o que anda junto.
    await page.mouse.click(width - 30, 200);
    const seta = lugar(list, "dsl-e-0");
    const [px, py] = seta.points[Math.floor(seta.points.length / 2)];
    const [q, r] = seta.points[Math.floor((seta.points.length - 1) / 2)];
    await page.mouse.click(...naTela({ x: seta.x + (px + q) / 2, y: seta.y + (py + r) / 2, width: 0, height: 0 }, 0, 0));
    list = await tecla(Array(30).fill("Shift+ArrowLeft"));
    const solta = lugar(list, "dsl-e-0");
    confere(!solta.startBinding && !solta.endBinding, `${width} px teclado: a seta levada sozinha para longe se solta`, `${solta.startBinding?.elementId ?? "solta"}, ${solta.endBinding?.elementId ?? "solta"}`);
  }
  await api(page, "DELETE", `/api/scenes/${id}`);
  await ctx.close();
}
await b.close();
log(falhas ? `${falhas} falha(s)` : "tudo ok");
process.exit(falhas ? 1 : 0);
