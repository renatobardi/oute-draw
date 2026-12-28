// #384: montar o fluxo à mão. O próximo nó já ligado (Ctrl/Cmd + seta e o `+`), a forma solta sobre a seta que a divide, o desfazer
// de cada ação, seta presa, texto preso e grupo, quem só lê, a janela aberta e o `+` a 390, 768 a 1100 e 1280 px; em tela de toque (44 px),
// no tema escuro e depois de redimensionar um nó.
// Uso: PLAYWRIGHT_CORE=… DRAW_URL=… [BROWSER=firefox|chromium|webkit] [DRAW_PR=n] [DRAW_SHOTS=pasta] node montar-fluxo.mjs
//  - PLAYWRIGHT_EXECUTABLE: o executável do navegador, quando o do Playwright não abre (o WebKit sem as bibliotecas do sistema).
//  - DRAW_URL: app local em DRAW_AUTH_MODE=dev. Dados de teste só: o repositório é público.
//  - DRAW_FASE=antes: o mesmo roteiro contra um app da `main`; as jornadas novas falham (é o esperado) e as capturas levam `antes`.
import { mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";

const pw = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE ?? "playwright-core");
const eng = process.env.BROWSER ?? "firefox";
const scheme = "http"; // só a máquina local
const base = process.env.DRAW_URL ?? `${scheme}://127.0.0.1:8099`;
const FASE = process.env.DRAW_FASE ?? "depois"; // `antes`: contra um app da `main`, para as capturas e os casos que falham
const PR = process.env.DRAW_PR ?? "0";
const dir = join(process.env.DRAW_SHOTS ?? "docs/design/capturas", `pr-${PR}`);
let falhas = 0;
const confere = (ok, t, extra = "") => { if (!ok) falhas++; console.log(`${ok ? "ok" : "FALHA"}: ${t}${extra ? ` (${extra})` : ""}`); };

const b = await pw[eng].launch(process.env.PLAYWRIGHT_EXECUTABLE ? { executablePath: process.env.PLAYWRIGHT_EXECUTABLE } : {});

const rect = (id, x, y) => ({ id, type: "rectangle", x, y, width: 140, height: 70, angle: 0, strokeColor: "#1d1b1a", backgroundColor: "transparent", fillStyle: "solid", strokeWidth: 2, strokeStyle: "solid", roughness: 0, opacity: 100, groupIds: [], frameId: null, roundness: { type: 3 }, boundElements: null, updated: 1, link: null, locked: false, seed: 7, version: 1, versionNonce: 7, isDeleted: false, index: null });

const open = async ({ width = 1280, theme = "claro", elements = [], url, title = "Fluxo", touch = false } = {}) => {
  const ctx = await b.newContext({ viewport: { width, height: width < 500 ? 844 : 800 }, colorScheme: theme === "escuro" ? "dark" : "light", hasTouch: touch });
  await ctx.addInitScript((t) => localStorage.setItem("oute-draw-theme", t), theme === "escuro" ? "dark" : "light");
  const page = await ctx.newPage();
  page.on("pageerror", (e) => console.log("    erro na página:", e.message.slice(0, 160)));
  let id = null;
  if (!url) {
    const r = await ctx.request.post(`${base}/api/scenes`, { data: { title, elements } });
    id = (await r.json()).id;
  }
  await page.goto(url ?? `${base}/scene/${id}`);
  await page.locator("canvas").first().waitFor();
  await page.waitForTimeout(1500);
  const fechar = page.getByRole("button", { name: /^Fechar/ }).first();
  if (await fechar.isVisible().catch(() => false)) await fechar.click();
  return { ctx, page, id };
};

const saved = async (s) => {
  await s.page.waitForTimeout(2600);
  const j = await (await s.ctx.request.get(`${base}/api/scenes/${s.id}`)).json();
  return (j.scene?.elements ?? j.elements).filter((e) => !e.isDeleted);
};
const kinds = (els) => ({ formas: els.filter((e) => e.type === "rectangle").length, setas: els.filter((e) => e.type === "arrow").length, textos: els.filter((e) => e.type === "text").length });
const next = async (page, key = "ArrowRight") => { await page.keyboard.down("Control"); await page.keyboard.press(key); await page.keyboard.up("Control"); await page.waitForTimeout(350); };
const shot = async (page, name) => { if (eng !== "chromium" || process.env.DRAW_SHOTS) { mkdirSync(dir, { recursive: true }); await page.screenshot({ path: join(dir, `${name}.png`) }); } };
// O WebKit sem tela junta movimentos de mouse seguidos (#494, item 3): cada ponto do arrasto espera dois quadros, ou o app vê só o
// último e o gesto não acontece como arrasto. Vale nos três navegadores, o gesto é o mesmo.
const quadros = (page) => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
const drag = async (page, [x1, y1], [x2, y2], hold) => {
  await page.mouse.move(x1, y1); await quadros(page); await page.mouse.down(); await quadros(page);
  for (let i = 1; i <= 12; i++) { await page.mouse.move(x1 + ((x2 - x1) * i) / 12, y1 + ((y2 - y1) * i) / 12); await quadros(page); }
  if (hold) await hold();
  await page.mouse.up(); await page.waitForTimeout(400);
};
const edit = async (page, text) => { await page.keyboard.press("Enter"); await page.waitForTimeout(150); await page.keyboard.type(text); await page.keyboard.press("Escape"); await page.waitForTimeout(250); };

console.log(`== ${eng} ${b.version()}`);

/** Uma jornada: se ela quebra (um botão que não existe, uma janela que não abre), conta como falha e a próxima segue. */
const secao = async (corpo) => {
  try { await corpo(); } catch (e) { falhas++; console.log(`FALHA: a jornada parou: ${String(e.message).split("\n")[0].slice(0, 160)}`); }
};

// 1. Um fluxo de cinco passos só pelo teclado.
await secao(async () => {
  const s = await open({ elements: [rect("p1", 380, 340)] });
  await s.page.keyboard.press("Control+KeyA");
  await edit(s.page, "Passo 1");
  for (const n of [2, 3, 4, 5]) { await next(s.page); await s.page.keyboard.type(`Passo ${n}`); await s.page.keyboard.press("Escape"); await s.page.waitForTimeout(250); }
  const els = await saved(s);
  const k = kinds(els);
  confere(k.formas === 5 && k.setas === 4 && k.textos === 5, "cinco passos pelo teclado: 5 formas, 4 setas, 5 textos", JSON.stringify(k));
  const texto = (id) => els.find((e) => e.type === "text" && e.containerId === id)?.text;
  const cadeia = els.filter((e) => e.type === "arrow").map((a) => `${texto(a.startBinding?.elementId)}>${texto(a.endBinding?.elementId)}`);
  confere(cadeia.join("|") === "Passo 1>Passo 2|Passo 2>Passo 3|Passo 3>Passo 4|Passo 4>Passo 5", "a cadeia liga cada passo ao seguinte, com o texto preso a cada forma", cadeia.join("|"));
  await shot(s.page, `05-editor-fluxo-teclado-${FASE}-1280`);
  await s.ctx.close();
});

// 2. O botão `+`: cria a forma ligada com o texto em edição; um Ctrl+Z desfaz a ação inteira, e Ctrl+Shift+Z a refaz.
await secao(async () => {
  const s = await open({ elements: [rect("p1", 560, 340)] });
  await s.page.keyboard.press("Control+KeyA");
  const mais = s.page.locator('[data-flow-next="right"]');
  await mais.waitFor();
  confere((await s.page.locator("[data-flow-next]").count()) === 4, "um nó selecionado mostra um `+` em cada lado");
  await shot(s.page, `05-editor-fluxo-mais-${FASE}-1280`);
  await mais.click();
  await s.page.waitForTimeout(500);
  confere(await s.page.locator("textarea.excalidraw-wysiwyg").isVisible(), "o `+` cria a forma e deixa o texto em edição");
  await s.page.keyboard.type("Novo");
  await s.page.keyboard.press("Escape");
  await s.page.waitForTimeout(300);
  let k = kinds(await saved(s));
  confere(k.formas === 2 && k.setas === 1 && k.textos === 1, "forma, seta e texto criados", JSON.stringify(k));
  await s.page.keyboard.press("Control+KeyZ"); // o texto
  await s.page.keyboard.press("Control+KeyZ"); // a forma e a seta
  k = kinds(await saved(s));
  confere(k.formas === 1 && k.setas === 0, "dois Ctrl+Z: o texto e depois a forma com a seta juntas (nenhuma seta solta, nenhuma forma sobrando)", JSON.stringify(k));
  await s.page.keyboard.press("Control+Shift+KeyZ");
  await s.page.keyboard.press("Control+Shift+KeyZ");
  k = kinds(await saved(s));
  confere(k.formas === 2 && k.setas === 1, "Ctrl+Shift+Z refaz tudo", JSON.stringify(k));
  await s.ctx.close();
});

// 2b. Sem digitar nada: o Ctrl+Z único desfaz forma e seta.
await secao(async () => {
  const s = await open({ elements: [rect("p1", 560, 340)] });
  await s.page.keyboard.press("Control+KeyA");
  await next(s.page);
  await s.page.keyboard.press("Escape");
  await s.page.waitForTimeout(300);
  let k = kinds(await saved(s));
  confere(k.formas === 2 && k.setas === 1, "o atalho cria forma e seta", JSON.stringify(k));
  // A biblioteca grava como passo do desfazer a seleção do nó novo e a entrada e saída da edição do texto vazio: o primeiro Ctrl+Z pode
  // não mexer em forma nenhuma. Em nenhum momento sobra forma sem seta nem seta sem forma, e no máximo no segundo a ação some inteira.
  const passos = [];
  for (let i = 0; i < 2 && !(k.formas === 1 && k.setas === 0); i++) {
    await s.page.keyboard.press("Control+KeyZ");
    k = kinds(await saved(s));
    passos.push(`${k.formas}/${k.setas}`);
  }
  confere(k.formas === 1 && k.setas === 0 && passos.every((p) => ["2/1", "1/0"].includes(p)), "o Ctrl+Z desfaz forma e seta juntas, nunca só uma", passos.join(" → "));
  await s.ctx.close();
});

// 3. Dividir a seta: A → forma → B.
const a0 = rect("A", 480, 200), b0 = rect("B", 880, 200);
await secao(async () => {
  const s = await open({ elements: [a0] });
  await s.page.keyboard.press("Control+KeyA");
  await next(s.page, "ArrowRight");
  await s.page.keyboard.press("Escape");
  // B (o nó novo) vai mais para a direita: a seta ganha espaço para a forma caber sobre ela.
  // A fica a 570 px da borda da janela (o desenho entra centrado); B está a 240 px de A. Pela borda de cima de B.
  await drag(s.page, [880, 393], [1130, 393]);
  await s.page.keyboard.press("Control+KeyA"); // tudo: as duas formas e a seta
  let els = await saved(s);
  const [A, B] = els.filter((e) => e.type === "rectangle").sort((p, q) => p.x - q.x);
  const seta = els.find((e) => e.type === "arrow");
  // o rótulo da seta: seleciona a seta e escreve
  await s.page.keyboard.press("Escape");
  await s.page.keyboard.press("r");
  await drag(s.page, [620, 520], [760, 590]);
  await edit(s.page, "Meio");
  els = await saved(s);
  const N = els.find((e) => e.type === "rectangle" && e.id !== A.id && e.id !== B.id);
  const off = { x: 620 - N.x, y: 520 - N.y }; // tela = cena + deslocamento (zoom 100%)
  const meioSeta = { x: seta.x + seta.points.at(-1)[0] / 2 + off.x, y: seta.y + seta.points.at(-1)[1] / 2 + off.y };
  await s.page.mouse.click(meioSeta.x, meioSeta.y);
  await edit(s.page, "lê");
  els = await saved(s);
  const rotuloAntes = els.find((e) => e.type === "text" && e.containerId === seta.id);
  confere(!!rotuloAntes, "a seta A → B tem rótulo", rotuloAntes?.text);
  const antes = els.find((e) => e.id === seta.id);
  await shot(s.page, `05-editor-fluxo-dividir-1-antes-da-soltura-${FASE}-1280`);
  // arrasta "Meio" para o meio da seta; durante o arrasto a seta fica destacada
  const centro = { x: N.x + N.width / 2 + off.x, y: N.y + N.height / 2 + off.y };
  let destacada = false;
  await drag(s.page, [centro.x, centro.y], [meioSeta.x, meioSeta.y], async () => { destacada = (await s.page.locator("[data-flow-split]").count()) === 1; await shot(s.page, `05-editor-fluxo-dividir-2-arrastando-${FASE}-1280`); });
  confere(destacada, "enquanto arrasta, a seta que será dividida fica destacada");
  els = await saved(s);
  const setas = els.filter((e) => e.type === "arrow");
  const textoDe = (id) => els.find((e) => e.type === "text" && e.containerId === id)?.text;
  const nome = (id) => textoDe(id) ?? (id === A.id ? "A" : id === B.id ? "B" : "?");
  const lig = setas.map((a) => `${nome(a.startBinding?.elementId)}>${nome(a.endBinding?.elementId)}`);
  confere(setas.length === 2 && lig.includes("A>Meio") && lig.includes("Meio>B"), "soltar sobre a seta a divide em A → Meio → B", lig.join(" | "));
  confere(setas.every((a) => a.strokeStyle === antes.strokeStyle && a.strokeColor === antes.strokeColor && a.endArrowhead === antes.endArrowhead && a.startArrowhead === antes.startArrowhead), "as duas metades mantêm estilo e pontas da original");
  const rotulo = els.find((e) => e.type === "text" && setas.some((a) => a.id === e.containerId));
  confere(rotulo?.containerId === seta.id && rotulo.text === "lê", "o rótulo fica na metade A → forma (a seta original)", `${rotulo?.text}`);
  await shot(s.page, `05-editor-fluxo-dividir-3-solta-${FASE}-1280`);
  // um Ctrl+Z desfaz a divisão e a soltura
  await s.page.keyboard.press("Control+KeyZ");
  els = await saved(s);
  const n2 = els.find((e) => e.id === N.id);
  confere(els.filter((e) => e.type === "arrow").length === 1 && Math.abs(n2.x - N.x) < 1 && Math.abs(n2.y - N.y) < 1 && els.find((e) => e.id === seta.id).endBinding.elementId === B.id, "um Ctrl+Z desfaz a divisão e a soltura: A → B volta e a forma volta ao lugar");
  await s.page.keyboard.press("Control+Shift+KeyZ");
  els = await saved(s);
  confere(els.filter((e) => e.type === "arrow").length === 2, "Ctrl+Shift+Z divide de novo");
  // seta presa e texto preso: mover a forma do meio leva as duas setas e o texto
  const meio = els.find((e) => e.id === N.id);
  const tMeio = els.find((e) => e.type === "text" && e.containerId === N.id);
  await drag(s.page, [meio.x + 20 + off.x, meio.y + 20 + off.y], [meio.x + 20 + off.x, meio.y + 150 + off.y]);
  els = await saved(s);
  const m2 = els.find((e) => e.id === N.id), t2 = els.find((e) => e.id === tMeio.id);
  confere(Math.abs(m2.y - meio.y - 130) < 3 && Math.abs(t2.y - tMeio.y - 130) < 3, "texto preso: o texto da forma anda junto", `forma ${Math.round(m2.y - meio.y)}, texto ${Math.round(t2.y - tMeio.y)}`);
  const tocam = els.filter((e) => e.type === "arrow").every((a) => a.startBinding && a.endBinding);
  confere(tocam, "as duas setas continuam presas nas duas pontas depois de mover a forma do meio");
  const fim = (a) => [a.x + a.points.at(-1)[0], a.y + a.points.at(-1)[1]];
  const aMeio = els.filter((e) => e.type === "arrow").find((a) => a.endBinding?.elementId === N.id);
  confere(tocam && Math.abs(fim(aMeio)[1] - (m2.y + m2.height / 2)) < m2.height, "seta presa: as duas setas continuam presas e a ponta acompanha a forma");
  const r2 = els.find((e) => e.type === "text" && e.containerId === seta.id);
  const ms = (a) => [a.x + a.points.at(-1)[0] / 2, a.y + a.points.at(-1)[1] / 2];
  confere(Math.abs(r2.x + r2.width / 2 - ms(aMeio)[0]) < 12 && Math.abs(r2.y + r2.height / 2 - ms(aMeio)[1]) < 12, "o rótulo da seta fica no meio da seta depois de a forma andar", `${Math.round(r2.x + r2.width / 2 - ms(aMeio)[0])}, ${Math.round(r2.y + r2.height / 2 - ms(aMeio)[1])}`);
  await s.ctx.close();
});

// 4. Grupo: um grupo solto sobre a seta anda, mas não a divide.
await secao(async () => {
  const s = await open({ elements: [a0] });
  await s.page.keyboard.press("Control+KeyA");
  await next(s.page);
  await s.page.keyboard.press("Escape");
  await s.page.keyboard.press("r");
  await drag(s.page, [560, 520], [640, 570]);
  await s.page.keyboard.press("r");
  await drag(s.page, [700, 520], [780, 570]);
  await s.page.keyboard.press("v");
  await s.page.keyboard.press("Escape");
  await drag(s.page, [530, 490], [820, 600]);
  await s.page.keyboard.press("Control+KeyG");
  let els = await saved(s);
  const grupo = els.filter((e) => e.groupIds.length);
  confere(grupo.length === 2, "duas formas agrupadas", `${grupo.length}`);
  const seta = els.find((e) => e.type === "arrow");
  const left = grupo.reduce((m, e) => (e.x < m.x ? e : m));
  const off = { x: 560 - left.x, y: 520 - left.y };
  const alvo = { x: seta.x + seta.points.at(-1)[0] / 2 + off.x, y: seta.y + off.y };
  const centro = { x: (Math.min(...grupo.map((e) => e.x)) + Math.max(...grupo.map((e) => e.x + e.width))) / 2 + off.x, y: left.y + left.height / 2 + off.y };
  let dica = -1;
  await drag(s.page, [centro.x, centro.y], [alvo.x, alvo.y], async () => { dica = await s.page.locator("[data-flow-split]").count(); });
  els = await saved(s);
  const g2 = els.filter((e) => e.groupIds.length);
  confere(g2.length === 2 && g2.every((e) => grupo.find((g) => g.id === e.id).y - e.y > 40), "o grupo anda até a seta", g2.map((e) => Math.round(e.y)).join("/"));
  confere(els.filter((e) => e.type === "arrow").length === 1 && dica === 0, "um grupo solto sobre a seta não a divide e não a destaca");
  await s.ctx.close();
});

// 5. Quem só lê não vê nem aciona nada disso.
await secao(async () => {
  const dono = await open({ elements: [a0] });
  await dono.page.keyboard.press("Control+KeyA");
  await next(dono.page);
  await dono.page.keyboard.press("Escape");
  const feito = await saved(dono);
  const link = await (await dono.ctx.request.post(`${base}/api/scenes/${dono.id}/shares`, { data: { mode: "view" } })).json();
  const leitor = await open({ url: `${base}/s/${link.token}` });
  await leitor.page.keyboard.press("Control+KeyA");
  await leitor.page.waitForTimeout(300);
  confere((await leitor.page.locator("[data-flow-next]").count()) === 0, "quem só lê não vê o `+`");
  await next(leitor.page);
  await leitor.page.keyboard.press("Control+KeyA");
  await next(leitor.page, "ArrowDown");
  await leitor.page.waitForTimeout(500);
  const depois = await saved(dono);
  confere(JSON.stringify(depois.map((e) => [e.id, e.x, e.y, e.version])) === JSON.stringify(feito.map((e) => [e.id, e.x, e.y, e.version])), "o atalho de quem só lê não muda o desenho", `${depois.length} elementos`);
  await leitor.ctx.close();
  await dono.ctx.close();
});

// 6. Com uma janela aberta, o atalho não muda o desenho atrás dela.
for (const width of [1280, 390]) await secao(async () => {
  const s = await open({ width, elements: [rect("p1", 560, 340)] });
  await s.page.keyboard.press("Control+KeyA");
  await s.page.keyboard.press("?"); // a folha de propriedades pode cobrir o botão de ajuda a 390 px; a tecla `?` abre a mesma janela
  const dlg = s.page.getByRole("dialog", { name: "Atalhos" });
  await dlg.waitFor();
  confere((await dlg.innerText()).includes("Próximo nó"), `${width} px: a janela Atalhos lista o próximo nó`);
  await shot(s.page, `08-atalhos-${FASE}-${width}`);
  const antes = await saved(s);
  for (const k of ["ArrowRight", "ArrowDown", "ArrowLeft", "ArrowUp"]) await next(s.page, k);
  // O teclado com a janela aberta (AGENTS.md): Delete, Tab e as setas puras também não mexem no desenho atrás dela.
  for (const k of ["Delete", "Backspace", "Tab", "ArrowRight", "ArrowDown", "ArrowLeft", "ArrowUp", "Shift+ArrowRight"]) await s.page.keyboard.press(k);
  await s.page.waitForTimeout(300);
  const depois = await saved(s);
  const k = kinds(depois);
  confere(k.formas === 1 && k.setas === 0 && JSON.stringify(depois.map((e) => [e.id, e.x, e.y, e.version])) === JSON.stringify(antes.map((e) => [e.id, e.x, e.y, e.version])), `${width} px: com a janela Atalhos aberta, Ctrl + setas, Delete, Tab e setas não mudam o desenho atrás dela`, JSON.stringify(k));
  // Como a janela fecha: Esc, o botão Fechar e o clique fora.
  const aberta = () => s.page.getByRole("dialog", { name: "Atalhos" }).isVisible();
  await s.page.keyboard.press("Escape");
  await s.page.waitForTimeout(300);
  confere(!(await aberta()), `${width} px: Esc fecha a janela Atalhos`);
  await s.page.keyboard.press("?");
  await dlg.waitFor();
  await dlg.getByRole("button", { name: "Fechar", exact: true }).last().click();
  await s.page.waitForTimeout(300);
  confere(!(await aberta()), `${width} px: o botão Fechar fecha a janela Atalhos`);
  await s.page.keyboard.press("?");
  await dlg.waitFor();
  await s.page.mouse.click(width - 6, 6);
  await s.page.waitForTimeout(300);
  console.log(`info: ${width} px: clique fora ${(await aberta()) ? "não fecha" : "fecha"} a janela Atalhos`);
  await s.ctx.close();
});

const selecionaEAjusta = async (page) => {
  await page.evaluate(() => document.querySelector(".engine-canvas .excalidraw")?.focus());
  await page.keyboard.press("Control+KeyA");
  await page.waitForTimeout(500);
  await page.keyboard.press("Shift+Digit1");
  await page.waitForTimeout(900);
};

const medirMais = () => {
  const todos = [...document.querySelectorAll("[data-flow-next]")];
  const escondidos = todos.filter((el) => getComputedStyle(el).visibility === "hidden").length;
  const boxes = todos.filter((el) => getComputedStyle(el).visibility !== "hidden").map((el) => ({ dir: el.getAttribute("data-flow-next"), r: el.getBoundingClientRect() }));
  const hit = (el) => { const c = el.getBoundingClientRect(); const top = document.elementFromPoint(c.x + c.width / 2, c.y + c.height / 2); return top === el; };
  const dentro = (c) => c.left >= 0 && c.top >= 0 && c.right <= innerWidth && c.bottom <= innerHeight;
  const outros = [...document.querySelectorAll("button, [role=toolbar], nav, header, aside, [role=group]")].filter((o) => !o.closest("[data-flow-layer]") && o.getClientRects().length && getComputedStyle(o).visibility !== "hidden");
  const sobre = [];
  for (const { dir, r: c } of boxes) for (const o of outros) { const q = o.getBoundingClientRect(); if (q.width && q.height && q.left < c.right && q.right > c.left && q.top < c.bottom && q.bottom > c.top) sobre.push(`${dir}×${o.getAttribute("aria-label") ?? o.tagName}`); }
  return { n: boxes.length, escondidos, livres: todos.filter((el) => getComputedStyle(el).visibility !== "hidden").map(hit), dentro: boxes.map((x) => dentro(x.r)), sobre: [...new Set(sobre)], alvo: boxes.map((x) => `${Math.round(x.r.width)}x${Math.round(x.r.height)}`)[0] };
};

// 7. O `+` não cobre outros controles: 390, 768 a 1100 e 1280 px, com o painel de propriedades aberto e fechado.
for (const width of [1280, 1100, 900, 768, 390]) for (const painel of ["aberto", "fechado", "aberto-depois"]) await secao(async () => {
  const s = await open({ width, elements: [rect("p1", 0, 0)] });
  if (painel === "aberto" || painel === "aberto-depois") {
    if (painel === "aberto-depois") await selecionaEAjusta(s.page);
    // O painel lateral do app: Histórico a partir de 1024 px; abaixo, Comentários.
    if (width >= 768) await s.page.getByRole("button", { name: width >= 1024 ? "Histórico" : /^Comentários/ }).first().click();
    else {
      await s.page.getByRole("button", { name: /^(Menu|Mais)/ }).first().click();
      await s.page.getByText("Comentários", { exact: true }).last().click();
    }
    await s.page.waitForTimeout(700);
  }
  if (painel !== "aberto-depois") await selecionaEAjusta(s.page);
  else await s.page.waitForTimeout(900);
  const r = await s.page.evaluate(medirMais);
  // O piso é de 2 `+` à vista (#417). Só duas coisas o dispensam: a 768 px o painel lateral cobre o canvas inteiro, e até 900 px,
  // com o painel aberto depois do ajuste, a forma fica sob ele (o que vem abaixo mede o mesmo desenho depois de caber na tela de novo).
  const piso = (width <= 768 && painel.startsWith("aberto")) || (width <= 900 && painel === "aberto-depois") ? 0 : 2;
  confere(r.n + r.escondidos === 4 && r.n >= piso && r.livres.every(Boolean) && r.dentro.every(Boolean) && !r.sobre.length, `${width} px, painel lateral ${painel}: ${r.n} botões \`+\` à vista, ${r.escondidos} escondido(s) por cobrir um controle; nenhum à vista coberto nem fora da tela, nenhum sobre outro controle`, `${r.alvo}; ${r.sobre.join(", ")}`);
  // A captura é do estado medido acima; o que vem depois do ajuste leva `reajustado` no nome.
  await shot(s.page, `05-editor-fluxo-mais-${painel}-${FASE}-${width}`);
  if (painel === "aberto-depois" && width > 768) {
    // O que o usuário faz em seguida: "Caber na tela" com o painel já aberto. Os `+` voltam, no piso de 2.
    await s.page.evaluate(() => document.querySelector(".engine-canvas .excalidraw")?.focus());
    await s.page.keyboard.press("Shift+Digit1");
    await s.page.waitForTimeout(900);
    const c = await s.page.evaluate(medirMais);
    confere(c.n + c.escondidos === 4 && c.n >= 2 && c.livres.every(Boolean) && c.dentro.every(Boolean) && !c.sobre.length, `${width} px, painel lateral aberto depois e "Caber na tela" de novo: ${c.n} botões \`+\` à vista, ${c.escondidos} escondido(s) (piso 2)`, `${c.alvo}; ${c.sobre.join(", ")}`);
    await shot(s.page, `05-editor-fluxo-mais-${painel}-reajustado-${FASE}-${width}`);
  }
  await s.ctx.close();
});


// 8. Nó novo de um nó do código: entra no código, com id novo (decisão da issue #384).
await secao(async () => {
  const s = await open({ width: 1280, elements: [] });
  await s.page.getByRole("button", { name: "Código do diagrama" }).click();
  const area = s.page.getByRole("textbox", { name: "Código do diagrama" });
  await area.fill('// tipo: fluxo\nestilo direcao: baixo\napi "API" [papel: servico]\nbanco "Banco" [papel: dados]\napi > banco');
  await s.page.getByRole("button", { name: "Aplicar" }).click();
  await s.page.waitForTimeout(1500);
  await s.page.keyboard.press("Escape");
  await s.page.keyboard.press("r");
  await drag(s.page, [700, 640], [780, 690]);
  let els = await saved(s);
  const N = els.find((e) => e.type === "rectangle" && !e.customData?.dsl);
  const off = { x: 700 - N.x, y: 640 - N.y };
  const api = els.find((e) => e.customData?.dsl?.k === "node" && e.customData.dsl.id === "api");
  await s.page.mouse.click(api.x + api.width / 2 + off.x, api.y + api.height / 2 + off.y);
  await next(s.page, "ArrowRight");
  await s.page.keyboard.type("Fila");
  await s.page.keyboard.press("Escape");
  els = await saved(s);
  const novo = els.filter((e) => e.type === "rectangle" && e.customData?.dsl?.k === "node" && !["api", "banco"].includes(e.customData.dsl.id));
  confere(novo.length === 1 && novo[0].customData.dsl.id === "no_2" && novo[0].customData.dsl.eff === api.customData.dsl.eff, "o nó novo de um nó do código nasce como nó do código, com id novo e o mesmo papel", novo.map((e) => e.customData.dsl.id).join(","));
  const codigo = await area.inputValue().catch(() => "");
  confere(/api > no_2/.test(codigo) && /no_2 "Fila"/.test(codigo), "o código do painel passa a ter o nó novo e a ligação api > no_2", codigo.replace(/\n/g, " ; ").slice(0, 120));
  await s.ctx.close();
});

// 9. Tela de toque (`hasTouch`, `(pointer: coarse)`): o `+` tem 44 px, não cobre outro controle e o toque cria o próximo nó.
for (const width of [1280, 1100, 900, 768, 390]) await secao(async () => {
  const s = await open({ width, elements: [rect("p1", 0, 0)], touch: true });
  const grosso = await s.page.evaluate(() => matchMedia("(pointer: coarse)").matches);
  confere(grosso, `${width} px, toque: o navegador responde \`(pointer: coarse)\``);
  await selecionaEAjusta(s.page);
  const r = await s.page.evaluate(medirMais);
  const tamanhos = await s.page.evaluate(() => [...document.querySelectorAll("[data-flow-next]")].filter((e) => getComputedStyle(e).visibility !== "hidden").map((e) => { const c = e.getBoundingClientRect(); return `${Math.round(c.width)}x${Math.round(c.height)}`; }));
  confere(r.n >= 2 && r.n + r.escondidos === 4 && tamanhos.every((t) => t === "44x44"), `${width} px, toque: ${r.n} botões \`+\` à vista, todos com 44 × 44 px`, tamanhos.join(" "));
  confere(r.livres.every(Boolean) && r.dentro.every(Boolean) && !r.sobre.length, `${width} px, toque: nenhum \`+\` coberto, fora da tela ou sobre outro controle`, r.sobre.join(", "));
  await shot(s.page, `05-editor-fluxo-claro-toque-${FASE}-${width}`);
  const alvo = s.page.locator('[data-flow-next="bottom"], [data-flow-next="down"]').first();
  if (await alvo.isVisible()) await alvo.tap();
  else await s.page.locator("[data-flow-next]:visible").first().tap();
  await s.page.waitForTimeout(600);
  await s.page.keyboard.press("Escape");
  const k = kinds(await saved(s));
  confere(k.formas === 2 && k.setas === 1, `${width} px, toque: tocar o \`+\` cria a forma ligada`, JSON.stringify(k));
  await s.ctx.close();
});

// 10. Tema escuro: o `+`, a forma solta sobre a seta e o nó redimensionado, com os `+` indo junto.
for (const width of [1280, 390]) await secao(async () => {
  const s = await open({ width, theme: "escuro", elements: [rect("p1", 560, 340)] });
  await selecionaEAjusta(s.page);
  const r = await s.page.evaluate(medirMais);
  confere(r.n >= 2, `${width} px, escuro: o nó selecionado mostra os \`+\``, `${r.n} à vista`);
  await shot(s.page, `05-editor-fluxo-escuro-mais-${FASE}-${width}`);
  await s.ctx.close();
});

await secao(async () => {
  const s = await open({ theme: "escuro", elements: [a0] });
  await s.page.keyboard.press("Control+KeyA");
  await next(s.page, "ArrowRight");
  await s.page.keyboard.press("Escape");
  await drag(s.page, [880, 393], [1130, 393]);
  await s.page.keyboard.press("Escape");
  await s.page.keyboard.press("r");
  await drag(s.page, [620, 520], [760, 590]);
  let els = await saved(s);
  const seta = els.find((e) => e.type === "arrow");
  const N = els.filter((e) => e.type === "rectangle").sort((p, q) => q.y - p.y)[0];
  const off = { x: 620 - N.x, y: 520 - N.y };
  const meioSeta = [seta.x + seta.points.at(-1)[0] / 2 + off.x, seta.y + seta.points.at(-1)[1] / 2 + off.y];
  let destacada = false;
  await drag(s.page, [690, 555], meioSeta, async () => { destacada = (await s.page.locator("[data-flow-split]").count()) === 1; await shot(s.page, `05-editor-fluxo-escuro-dividir-arrastando-${FASE}-1280`); });
  confere(destacada, "escuro: a seta que será dividida fica destacada");
  els = await saved(s);
  confere(els.filter((e) => e.type === "arrow").length === 2, "escuro: soltar sobre a seta a divide", `${els.filter((e) => e.type === "arrow").length} setas`);
  await shot(s.page, `05-editor-fluxo-escuro-dividir-solta-${FASE}-1280`);
  await s.ctx.close();
});

// 11. Redimensionar o nó: os `+` acompanham o novo contorno e o próximo nó nasce com o tamanho dele.
for (const theme of ["claro", "escuro"]) await secao(async () => {
  const s = await open({ theme, elements: [] });
  await s.page.keyboard.press("r");
  await drag(s.page, [520, 300], [660, 370]);
  await s.page.keyboard.press("Control+KeyA");
  await s.page.waitForTimeout(400);
  const antes = (await saved(s)).find((e) => e.type === "rectangle");
  const off = { x: 520 - antes.x, y: 300 - antes.y };
  const alca = [antes.x + antes.width + off.x + 6, antes.y + antes.height + off.y + 6];
  await drag(s.page, alca, [alca[0] + 100, alca[1] + 60]);
  const maior = (await saved(s)).find((e) => e.type === "rectangle");
  confere(maior.width > antes.width + 50 && maior.height > antes.height + 30, `${theme}: a alça redimensiona o nó`, `${Math.round(antes.width)}×${Math.round(antes.height)} → ${Math.round(maior.width)}×${Math.round(maior.height)}`);
  const centros = await s.page.evaluate(() => Object.fromEntries([...document.querySelectorAll("[data-flow-next]")].map((e) => { const c = e.getBoundingClientRect(); return [e.getAttribute("data-flow-next"), [c.x + c.width / 2, c.y + c.height / 2]]; })));
  const meio = [maior.x + maior.width / 2 + off.x, maior.y + maior.height / 2 + off.y];
  const lados = Object.values(centros).map(([x, y]) => (Math.abs(x - meio[0]) < 3 ? Math.abs(y - meio[1]) - maior.height / 2 : Math.abs(y - meio[1]) < 3 ? Math.abs(x - meio[0]) - maior.width / 2 : NaN));
  confere(lados.length === 4 && lados.every((d) => d > 0 && d < 60), `${theme}: os 4 \`+\` ficam no meio de cada lado do nó redimensionado, fora dele`, lados.map((d) => Math.round(d)).join("/"));
  await shot(s.page, `05-editor-fluxo-${theme}-redimensionado-${FASE}-1280`);
  await next(s.page, "ArrowRight");
  await s.page.keyboard.press("Escape");
  const formas = (await saved(s)).filter((e) => e.type === "rectangle");
  confere(formas.length === 2 && formas.every((f) => Math.abs(f.width - maior.width) < 1 && Math.abs(f.height - maior.height) < 1), `${theme}: o próximo nó nasce com o tamanho do redimensionado`, formas.map((f) => `${Math.round(f.width)}×${Math.round(f.height)}`).join(" "));
  await s.ctx.close();
});

await b.close();
console.log(falhas ? `${falhas} falha(s)` : "tudo ok");
process.exit(falhas ? 1 : 0);
