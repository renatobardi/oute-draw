// Teclado do editor (#573, #575, #555). Painéis: com o foco num deles, apertar e soltar setas, Delete, Backspace e
// Esc não muda a versão de nenhum elemento. Apresentação: Enter e Espaço num botão da barra acionam o botão. Modo
// "Comentar neste ponto": sai por Esc e por um segundo clique, e apagar e mover não mudam o desenho.
// Uso: BROWSER=chromium|webkit node teclado-do-editor.mjs (app local em DRAW_URL, `DRAW_AUTH_MODE=dev`).
import { api, base, launch, log, open } from "./lib.mjs";

let falhas = 0;
const confere = (ok, texto, extra = "") => {
  if (!ok) falhas++;
  log(`${ok ? "ok" : "FALHA"}: ${texto}${extra ? ` (${extra})` : ""}`);
};

const code = `estilo direcao: baixo
a "Um"
b "Dois"
c "Três"
a > b
b > c
`;

const b = await launch();

/** Um desenho com três nós ligados, feito pelo painel de código, e um comentário de teste. */
const preparar = async (width) => {
  const { ctx, page } = await open(b, { width, theme: "claro" });
  await page.goto(base);
  await page.getByRole("button", { name: "Li e aceito" }).click({ timeout: 4000 }).catch(() => {});
  const id = (await api(page, "POST", "/api/scenes", { title: "Teclado do editor", elements: [] })).body.id;
  await page.goto(`${base}/scene/${id}`);
  await page.locator("canvas").last().waitFor();
  await abrirPainel(page, "Código do diagrama");
  await page.getByRole("textbox", { name: "Código do diagrama" }).fill(code);
  await page.getByRole("button", { name: "Aplicar" }).click();
  // O desenho salvo com as três peças, antes de seguir.
  for (let i = 0; i < 60 && (await api(page, "GET", `/api/scenes/${id}`)).body.scene.elements.length < 5; i++) await page.waitForTimeout(500);
  await versoes(page, id);
  // Aberto de novo, o desenho vem do servidor, enquadrado na tela que houver.
  await page.reload();
  await page.locator("canvas").last().waitFor();
  await page.waitForTimeout(1500);
  await page.getByRole("button", { name: "Caber na tela" }).click();
  await page.waitForTimeout(800);
  return { ctx, page, id };
};

const abrirPainel = async (page, nome) => {
  const botao = page.locator("header").getByRole("button", { name: nome === "Histórico de versões" ? "Histórico" : nome, exact: true });
  if (await botao.isVisible()) return botao.click();
  await page.getByRole("button", { name: "Menu" }).click();
  await page.getByRole("menuitem", { name: nome }).click();
};

const fechar = async (page) => {
  const x = page.locator("aside[data-panel]").getByRole("button", { name: "Fechar painel" });
  if (await x.count()) await x.click();
  await page.waitForTimeout(300);
};

/** As versões no servidor, depois que o salvamento assenta. */
const versoes = async (page, id) => {
  let last = "";
  let iguais = 0;
  let elements = [];
  for (let i = 0; i < 40 && iguais < 4; i++) {
    elements = (await api(page, "GET", `/api/scenes/${id}`)).body.scene.elements;
    const now = JSON.stringify(elements.map((e) => [e.id, e.version, e.isDeleted, e.x, e.y]));
    iguais = now === last ? iguais + 1 : 0;
    last = now;
    await page.waitForTimeout(400);
  }
  return { last, elements };
};

/** Clica no papel (canto de baixo, à direita do meio, longe das peças) e seleciona tudo. */
const selecionarTudo = async (page) => {
  const box = await page.locator("canvas").last().boundingBox();
  await page.mouse.click(box.x + box.width * 0.55, box.y + box.height - 40);
  await page.keyboard.press("Control+a");
  await page.waitForTimeout(400);
};

const TECLAS = ["ArrowLeft", "ArrowDown", "ArrowRight", "ArrowUp", "Delete", "Backspace", "Escape"];
const teclar = async (page) => {
  for (const k of TECLAS) await page.keyboard.press(k);
};

// ---- #573: os painéis
{
  const { ctx, page, id } = await preparar(1280);
  await abrirPainel(page, "Comentários");
  for (const [nome, painel] of [["Histórico de versões", "Histórico"], ["Comentários"], ["Código do diagrama"], ["Slides"], ["Biblioteca"], ["Buscar"]]) {
    await fechar(page);
    await selecionarTudo(page);
    if (nome === "Biblioteca") await page.getByRole("button", { name: "Biblioteca", exact: true }).first().click();
    else await abrirPainel(page, nome);
    await page.waitForTimeout(600);
    const antes = (await versoes(page, id)).last;
    await page.locator("aside[data-panel]").getByRole("button", { name: "Fechar painel" }).focus();
    await teclar(page);
    confere((await versoes(page, id)).last === antes, `painel ${painel ?? nome}: setas, Delete, Backspace e Esc não mudam versão`);
  }
  await fechar(page);
  await selecionarTudo(page);
  const folha = page.locator('aside[aria-label="Propriedades do elemento"]');
  let antes = (await versoes(page, id)).last;
  await folha.getByRole("button", { name: "Duplicar" }).focus();
  await teclar(page);
  confere((await versoes(page, id)).last === antes, "folha Propriedades: setas, Delete, Backspace e Esc não mudam versão");
  const estilo = page.locator('aside[aria-label="Estilo do diagrama"]');
  antes = (await versoes(page, id)).last;
  await estilo.getByRole("radio").first().focus();
  await teclar(page);
  confere((await versoes(page, id)).last === antes, "painel Estilo do diagrama: setas, Delete, Backspace e Esc não mudam versão");
  // Com o foco no canvas, as setas continuam movendo o desenho.
  await selecionarTudo(page);
  const x = (await versoes(page, id)).elements.find((e) => e.id === "dsl-n-a").x;
  await page.keyboard.press("ArrowRight");
  const x2 = (await versoes(page, id)).elements.find((e) => e.id === "dsl-n-a").x;
  confere(x2 > x, "com o foco no canvas, a seta move o desenho", `${x} → ${x2}`);
  await ctx.close();
}

// ---- #555: o modo "Comentar neste ponto"
for (const width of [1280, 390]) {
  const { ctx, page, id } = await preparar(width);
  await selecionarTudo(page);
  const botao = page.locator('aside[aria-label="Propriedades do elemento"]').getByRole("button", { name: "Comentar" });
  // Ligado: a camada de marcar, ou o balão do comentário novo que um clique nela abriu.
  const ligado = async () => (await page.locator('[title="Clique onde quer comentar"]').count()) + (await page.getByPlaceholder("Escreva um comentário. @ menciona alguém").count()) > 0;
  const antes = (await versoes(page, id)).last;
  await botao.click();
  confere(await ligado(), `${width}: o botão Comentar liga o modo`);
  for (const k of ["ArrowLeft", "ArrowDown", "Delete", "Backspace"]) await page.keyboard.press(k);
  await page.locator("body").evaluate(() => document.activeElement?.blur());
  for (const k of ["ArrowLeft", "ArrowDown", "Delete", "Backspace"]) await page.keyboard.press(k);
  confere((await versoes(page, id)).last === antes, `${width}: com o modo ligado, setas, Delete e Backspace não mudam o desenho`);
  const segundo = await botao.click({ timeout: 3000 }).then(() => true, () => false);
  confere(segundo && !(await ligado()), `${width}: um segundo clique no botão sai do modo`, segundo ? "" : "o clique não chega ao botão");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await selecionarTudo(page);
  for (const [onde, focar] of [["no botão", () => botao.focus()], ["no papel", () => page.evaluate(() => document.activeElement?.blur())]]) {
    if (!(await botao.isVisible())) await selecionarTudo(page);
    if (!(await ligado())) await botao.click({ timeout: 3000 }).catch(() => botao.press("Enter", { timeout: 3000 }).catch(() => {}));
    await focar().catch(() => {});
    await page.keyboard.press("Escape");
    await page.waitForTimeout(200);
    confere(!(await ligado()), `${width}: Esc com o foco ${onde} sai do modo`);
  }
  // Sem a folha "Propriedades" (nada selecionado), o modo liga e desliga pelo painel de comentários.
  if (await ligado()) await page.keyboard.press("Escape");
  await page.reload();
  await page.locator("canvas").last().waitFor();
  await page.waitForTimeout(1500);
  await abrirPainel(page, "Comentários");
  const painel = page.locator("aside[data-panel]");
  await painel.getByRole("button", { name: "Novo comentário" }).click();
  const desliga = await painel.getByRole("button", { name: "Clique no desenho…" }).click({ timeout: 3000 }).then(() => true, () => false);
  confere(desliga && !(await ligado()), `${width}: sem a folha, um segundo clique no botão do painel sai do modo`);
  if (!(await ligado())) await painel.getByRole("button", { name: "Novo comentário" }).click();
  await page.keyboard.press("Escape");
  await page.waitForTimeout(200);
  confere(!(await ligado()), `${width}: sem a folha, Esc sai do modo`);
  await page.reload();
  await page.locator("canvas").last().waitFor();
  await page.waitForTimeout(1500);
  await page.getByRole("button", { name: "Caber na tela" }).click();
  // O clique no papel continua abrindo o comentário.
  if (!(await botao.isVisible())) await selecionarTudo(page);
  if (!(await ligado())) await botao.click({ timeout: 3000 }).catch(() => {});
  const box = await page.locator("canvas").last().boundingBox();
  await page.mouse.click(box.x + box.width * 0.75, box.y + 120);
  confere((await page.getByRole("button", { name: "Comentar", exact: true }).count()) >= 1 && (await page.getByPlaceholder("Escreva um comentário. @ menciona alguém").count()) === 1, `${width}: com o modo ligado, o clique no papel abre o comentário`);
  await ctx.close();
}

// ---- #575: a barra da apresentação
{
  const { ctx, page, id } = await preparar(1280);
  const quadro = (fid, x) => ({ id: fid, type: "frame", x, y: 0, width: 400, height: 300, angle: 0, strokeColor: "#000000", backgroundColor: "transparent", fillStyle: "solid", strokeWidth: 1, strokeStyle: "solid", roughness: 0, opacity: 100, groupIds: [], frameId: null, roundness: null, seed: 1, version: 1, versionNonce: 1, isDeleted: false, boundElements: null, updated: 1, link: null, locked: false, name: null });
  const s = (await api(page, "POST", "/api/scenes", { title: "Dois slides", elements: [quadro("f1", 0), quadro("f2", 600)] })).body.id;
  await page.goto(`${base}/scene/${s}`);
  await page.locator("canvas").last().waitFor();
  await page.waitForTimeout(1500);
  await abrirPainel(page, "Slides");
  await page.locator("aside[data-panel]").getByRole("button", { name: "Apresentar", exact: true }).click();
  const contador = () => page.getByText(/^\d \/ 2$/).textContent();
  const laser = page.getByRole("button", { name: "Laser" });
  for (const tecla of ["Enter", "Space"]) {
    await laser.focus();
    const antes = await laser.getAttribute("aria-pressed");
    await page.keyboard.press(tecla);
    await page.waitForTimeout(200);
    confere((await laser.getAttribute("aria-pressed")) !== antes && (await contador()) === "1 / 2", `${tecla} no botão Laser liga ou desliga o laser e não passa o slide`, `${await contador()}`);
  }
  // Os botões do fluxo animado (#385).
  for (const nome of ["Fluxo animado", "Pulso"]) {
    const botao = page.getByRole("button", { name: nome, exact: true });
    for (const tecla of ["Enter", "Space"]) {
      await botao.focus();
      const antes = await botao.getAttribute("aria-pressed");
      await page.keyboard.press(tecla);
      await page.waitForTimeout(200);
      confere((await botao.getAttribute("aria-pressed")) !== antes && (await contador()) === "1 / 2", `${tecla} no botão ${nome} liga ou desliga e não passa o slide`, `${await contador()}`);
    }
  }
  await page.getByRole("button", { name: "Próximo slide" }).focus();
  await page.keyboard.press("Enter");
  await page.waitForTimeout(200);
  confere((await contador()) === "2 / 2", "Enter em Próximo slide avança um");
  await page.evaluate(() => document.activeElement?.blur());
  for (const [tecla, quer] of [["ArrowLeft", "1 / 2"], ["Enter", "2 / 2"], ["ArrowLeft", "1 / 2"], ["Space", "2 / 2"], ["ArrowLeft", "1 / 2"], ["ArrowRight", "2 / 2"]]) {
    await page.keyboard.press(tecla);
    await page.waitForTimeout(200);
    confere((await contador()) === quer, `sem foco num botão, ${tecla} leva a ${quer}`);
  }
  await laser.focus();
  await page.keyboard.press("ArrowLeft");
  await page.waitForTimeout(200);
  confere((await contador()) === "1 / 2", "com o foco num botão, a seta continua passando o slide");
  await page.keyboard.press("Escape");
  await page.waitForTimeout(400);
  confere((await page.getByRole("button", { name: /^Sair/ }).count()) === 0, "Esc sai da apresentação");
  await ctx.close();
}

await b.close();
log(falhas ? `${falhas} falha(s)` : "tudo ok");
process.exit(falhas ? 1 : 0);
