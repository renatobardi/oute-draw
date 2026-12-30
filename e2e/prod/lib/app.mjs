// Atalhos das telas do Draw que mais de uma suíte usa.
import { crc32, deflateSync } from "node:zlib";
import { assert } from "./harness.mjs";

/** Um PNG de uma cor só, feito aqui: o repositório não carrega imagem de teste. */
export const png = (size = 64, [r, g, b] = [31, 108, 176]) => {
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc32(body), body.length + 4);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(size, 0);
  head.writeUInt32BE(size, 4);
  head.set([8, 2, 0, 0, 0], 8);
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(size * 3).map((_, i) => [r, g, b][i % 3])]);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", head), chunk("IDAT", deflateSync(Buffer.concat(Array(size).fill(row)))), chunk("IEND", Buffer.alloc(0))]);
};

/** Um retângulo com texto, no formato que o desenho guarda: o bastante para a busca e a miniatura. */
export const boxes = (label) => {
  const base = { angle: 0, strokeColor: "#1f6cb0", backgroundColor: "#ddedff", fillStyle: "solid", strokeWidth: 2, strokeStyle: "solid", roughness: 0, opacity: 100, groupIds: [], frameId: null, roundness: { type: 3 }, version: 1, versionNonce: 1, isDeleted: false, boundElements: null, updated: 1, link: null, locked: false, index: null };
  return [
    { ...base, id: "e2e-caixa-1", type: "rectangle", x: 100, y: 100, width: 220, height: 90, seed: 11, boundElements: [{ id: "e2e-texto-1", type: "text" }] },
    { ...base, id: "e2e-texto-1", type: "text", x: 130, y: 132, width: 160, height: 25, seed: 12, backgroundColor: "transparent", strokeColor: "#1d1b19", roundness: null, text: label, originalText: label, fontSize: 20, fontFamily: 5, textAlign: "center", verticalAlign: "middle", containerId: "e2e-caixa-1", autoResize: true, lineHeight: 1.25 },
    { ...base, id: "e2e-caixa-2", type: "ellipse", x: 480, y: 100, width: 160, height: 90, seed: 13, strokeColor: "#267b4c", backgroundColor: "#daf3e1" },
  ];
};

/** Cria um desenho pela API (preparo de um teste) e o registra para a limpeza. */
export async function scene(run, title, { elements = boxes(title), collectionId = null } = {}) {
  const r = await run.api("POST", run.w("/api/scenes"), { title, collectionId, elements, appState: {} });
  assert.equal(r.status, 201, `criar o desenho "${title}" respondeu ${r.status}: ${r.text.slice(0, 200)}`);
  const id = r.json.id;
  const entry = run.created("desenho", title, () => purge(run, id));
  return { id, title, entry };
}

/** Tira o desenho de vez, esteja ele na lixeira ou não. */
export async function purge(run, id) {
  const a = await run.api("DELETE", run.w(`/api/scenes/${id}`));
  const b = await run.api("DELETE", run.w(`/api/scenes/${id}?permanent=1`));
  assert.ok([204, 200, 404].includes(b.status), `excluir de vez respondeu ${a.status} e depois ${b.status}`);
}

/** Registra para a limpeza um desenho que a tela criou, achado pelo título. */
export async function track(run, title, { trash = false } = {}) {
  const r = await run.api("GET", run.w(`/api/scenes${trash ? "?trash=1" : ""}`));
  const found = (r.json ?? []).filter((s) => s.title === title);
  assert.ok(found.length > 0, `o desenho "${title}" não está na lista do servidor`);
  return found.map((s) => ({ id: s.id, title, entry: run.created("desenho", title, () => purge(run, s.id)) }));
}

/** O desenho na lista, em grade ou em tabela: o link com o título. */
export const card = (page, title) => page.getByRole("main").getByRole("link", { name: title, exact: true });

export async function cardMenu(page, title, item) {
  await page.getByRole("main").getByRole("button", { name: `Ações de ${title}`, exact: true }).click();
  await page.getByRole("menuitem", { name: item, exact: true }).click();
}

export const sidebar = (page, name) => page.getByRole("complementary", { name: "Navegação" }).getByRole("button", { name: new RegExp(`^${name}`) });

/** O número ao lado de um item da barra lateral ("Lixeira 2"). */
export const sidebarCount = async (page, name) => Number(/(\d+)\s*$/.exec((await sidebar(page, name).first().innerText()).trim())?.[1] ?? NaN);

/** O mesmo número, depois de carregado: a barra lateral aparece antes dos contadores. */
export const loadedCount = async (t, page, name) => {
  let n;
  await t.until(async () => Number.isInteger((n = await sidebarCount(page, name))), `o contador de “${name}” não carregou`);
  return n;
};

/** Abre o editor de um desenho e espera a tela de desenho. */
export async function openEditor(t, id, opts) {
  const page = await t.open(`/scene/${id}`, opts);
  await t.see(page.getByRole("textbox", { name: "Título do desenho" }));
  await t.see(page.getByRole("navigation", { name: "Ferramentas" }));
  await canvasReady(t, page);
  return page;
}

/** A barra de ferramentas aparece antes de o canvas carregar, e o clique dado nesse intervalo se perde. */
export const canvasReady = (t, page) => t.see(page.locator("canvas"), "o canvas não carregou");

/**
 * Como a janela fecha, uma forma de cada vez: `open` abre, e o botão e o Esc têm de fechar. O clique
 * fora só fecha nas janelas que o app marca para isso (`outside: true`); nas outras, que têm
 * formulário, a conferência é que ele NÃO fecha.
 */
export async function closes(t, page, open, { title, button = "Fechar", outside = false, esc = true }) {
  const dialog = page.getByRole("dialog", { name: title });
  const tried = [];
  if (button) tried.push([`botão “${button}”`, () => dialog.getByRole("button", { name: button, exact: true }).last().click()]);
  if (esc) tried.push(["Esc", () => page.keyboard.press("Escape")]);
  if (outside) tried.push(["clique fora", () => page.mouse.click(6, 6)]);
  for (const [how, act] of tried) {
    await t.step(`a janela fecha com ${how}`, async () => {
      await open();
      await t.see(dialog);
      await act();
      await t.gone(dialog, `a janela não fechou com ${how}`);
    });
  }
  if (!outside) {
    await t.step("clique fora não fecha (janela com formulário)", async () => {
      await open();
      await t.see(dialog);
      await page.mouse.click(6, 6);
      await page.waitForTimeout(300);
      assert.ok(await dialog.isVisible(), "a janela fechou com clique fora, e não devia");
      await page.keyboard.press("Escape");
      await t.gone(dialog);
    });
  }
}

/** O que o elemento do desenho guarda no servidor. */
export async function content(run, id) {
  const r = await run.api("GET", run.w(`/api/scenes/${id}`));
  assert.equal(r.status, 200, `ler o desenho respondeu ${r.status}`);
  return r.json.scene;
}

// ---------------------------------------------------------------- editor

export const tool = (page, name) => page.getByRole("navigation", { name: "Ferramentas" }).getByRole("button", { name, exact: true });
export const header = (page, name) => page.getByRole("banner").getByRole("button", { name, exact: true });

export async function drag(page, x1, y1, x2, y2) {
  await page.mouse.move(x1, y1);
  await page.mouse.down();
  await page.mouse.move((x1 + x2) / 2, (y1 + y2) / 2, { steps: 6 });
  await page.mouse.move(x2, y2, { steps: 6 });
  await page.mouse.up();
}

/** Espera o editor dizer "Salvo" e devolve os elementos vivos que o servidor guarda. */
export async function saved(t, page, id) {
  await t.until(async () => (await page.getByRole("banner").getByRole("status").first().innerText()).trim() === "Salvo", "o editor não chegou a “Salvo”", 20000);
  return (await content(t.run, id)).elements.filter((e) => !e.isDeleted);
}

/** Item do menu principal do editor. */
export async function mainMenu(page, item) {
  await header(page, "Menu").click();
  await page.getByRole("menuitem", { name: item, exact: true }).click();
}

/** O cartão "Comece seu desenho", que cobre o meio do canvas vazio quando a IA está ligada. */
export const startCard = (page) => page.getByRole("button", { name: "Fechar e desenhar direto" });

/** Fecha o cartão de início, se ele aparecer: as jornadas desenham onde ele fica. */
export async function closeStartCard(page) {
  try {
    await startCard(page).waitFor({ state: "visible", timeout: 2500 });
  } catch {
    return false;
  }
  await startCard(page).click();
  await startCard(page).waitFor({ state: "hidden" });
  return true;
}

/** Um desenho vazio, aberto no editor, com o canvas livre para desenhar. */
export async function blank(t, title, { keepStartCard = false, ...opts } = {}) {
  const s = await scene(t.run, title, { elements: [] });
  const page = await openEditor(t, s.id, opts);
  if (!keepStartCard) await closeStartCard(page);
  await page.waitForTimeout(400);
  return { ...s, page };
}

/**
 * Retângulo à esquerda, elipse à direita e uma seta presa às duas, desenhados com o mouse.
 * As coordenadas são da tela, a 1280 px, à direita de onde o painel Propriedades abre (até 340 px).
 * `edge` é um ponto da borda de cada forma, por onde se seleciona e arrasta; `corner`, a alça de redimensionar.
 */
export const RECT = [420, 250, 580, 340];
export const RECT_EDGE = [500, 250];
export const EMPTY = [700, 640];
export async function drawPair(page) {
  await tool(page, "Retângulo").click();
  await drag(page, ...RECT);
  await tool(page, "Elipse").click();
  await drag(page, 820, 250, 980, 340);
  await tool(page, "Seta").click();
  await drag(page, 582, 295, 818, 295);
  await tool(page, "Seleção").click();
  await page.mouse.click(...EMPTY);
  return { rect: { edge: RECT_EDGE, corner: [584, 344] }, ellipse: { edge: [900, 250] }, arrow: { mid: [700, 295] } };
}

export const byType = (els, type) => els.filter((e) => e.type === type);
export const near = (a, b, tol = 3) => Math.abs(a - b) <= tol;

/**
 * Na janela "Novo desenho" aberta: escolhe o modelo e cria o desenho no estilo do time. A galeria tem duas etapas (#523):
 * o modelo e depois o estilo, com "Criar desenho" no fim. O nome é o do começo do cartão ("Fluxo" não pega "Fluxo de …",
 * e "Arquitetura" não pega "Arquitetura por …").
 */
export async function createFromModel(page, model) {
  const dialog = page.getByRole("dialog", { name: "Novo desenho" });
  await dialog.getByRole("button", { name: new RegExp(`^${model}(?![\\p{L}]| de | por )`, "u") }).click();
  await dialog.getByRole("group", { name: "Estilo do desenho" }).getByRole("button", { name: "Estilo do time" }).waitFor();
  await dialog.getByRole("button", { name: "Criar desenho", exact: true }).click();
}
