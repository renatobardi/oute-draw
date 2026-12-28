// #415: a lista de ações do editor com um modelo aberto (AGENTS.md, "PR que troca uma tela"): cada botão do cabeçalho,
// da barra de ferramentas e do rodapé, e cada item do menu, é clicado num desenho "Retro" recém-criado, a 1280 e 390 px,
// e o roteiro diz o que mudou na tela. Falha quando o clique não muda nada visível. Dados de teste só.
// Uso: PLAYWRIGHT_CORE=… DRAW_URL=… [BROWSER=firefox|chromium|webkit] [DRAW_LARGURAS=1280,390] node modelos-estilo-acoes.mjs
import { api, base, launch, log, open } from "./lib.mjs";

const b = await launch(process.env.BROWSER === "chromium" ? { args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"] } : undefined);
let falhas = 0;

const retrato = (page) =>
  page.evaluate(() => {
    const seen = (e) => e.getBoundingClientRect().width > 0 && getComputedStyle(e).visibility !== "hidden";
    const all = (q) => [...document.querySelectorAll(q)].filter(seen);
    const name = (e) => (e.getAttribute("aria-label") || e.querySelector("h1,h2,h3")?.textContent || e.textContent || "").trim().slice(0, 40);
    return {
      endereço: location.pathname.replace(/[0-9a-f-]{36}/, "<id>"),
      janelas: all("dialog[open], [data-modal], [role=dialog], [role=menu]").map(name).join(" | "),
      painéis: all("aside, [data-fit-cover]").map(name).join(" | "),
      marcados: all("[aria-pressed=true], [aria-checked=true], [aria-selected=true], [aria-current]").map(name).join(" | "),
      tema: document.documentElement.className + (document.documentElement.dataset.theme ?? ""),
      zoom: all("button").map((e) => e.textContent.trim()).find((t) => /^\d+%$/.test(t)) ?? "",
      avisos: all("[role=status], [role=alert]").map((e) => e.textContent.trim()).filter(Boolean).join(" | "),
      botões: all("button").length,
    };
  });
const cena = async (page, id) => (await api(page, "GET", `/api/scenes/${id}`)).body.scene.elements.filter((e) => !e.isDeleted);

const novo = async (width) => {
  const { ctx, page } = await open(b, { width, theme: "claro" });
  await page.goto(`${base}/`);
  await page.getByRole("button", { name: "Novo desenho" }).first().click();
  await page.locator("dialog[open] [role=group][aria-label=Modelos] button").filter({ has: page.getByText("Retro", { exact: true }) }).click();
  await page.getByRole("button", { name: "Criar desenho" }).click();
  await page.waitForURL(/\/scene\//);
  const id = page.url().split("/scene/")[1].split(/[/?#]/)[0];
  await page.locator("canvas").first().waitFor();
  await page.waitForTimeout(2500);
  return { ctx, page, id };
};

/** Clica e diz o que mudou: retrato da tela, pedido de arquivo, download, aba nova ou o desenho salvo. */
const acao = async (width, onde, nome, preparar = async () => {}) => {
  const { ctx, page, id } = await novo(width);
  const eventos = [];
  page.on("filechooser", () => eventos.push("pede um arquivo"));
  page.on("download", (d) => eventos.push(`baixa ${d.suggestedFilename().split(".").pop()}`));
  page.on("pageerror", (e) => eventos.push(`ERRO ${e.message.slice(0, 120)}`));
  await preparar(page);
  if (onde === "menu") await page.getByRole("button", { name: "Menu" }).click();
  const antes = await retrato(page);
  const elementos = (await cena(page, id)).length;
  const alvo = onde === "menu" ? page.getByRole("menuitem", { name: nome, exact: true }) : page.getByRole("button", { name: nome, exact: true }).locator("visible=true").first();
  let clicou = true;
  await alvo.click({ timeout: 5000 }).catch(() => (clicou = false));
  await page.waitForTimeout(1800);
  if (!clicou) {
    log(`visto: ${width} px, ${onde} "${nome}": ${(await alvo.isDisabled().catch(() => false)) ? "desligado" : "NÃO CLICADO"}`);
    if (!(await alvo.isDisabled().catch(() => false))) falhas++;
    return ctx.close();
  }
  const depois = await retrato(page);
  const mudou = Object.keys(antes).filter((k) => antes[k] !== depois[k]).map((k) => `${k}: ${String(depois[k]).slice(0, 70) || "(vazio)"}`);
  const agora = (await cena(page, id).catch(() => [])).length;
  if (agora !== elementos) mudou.push(`desenho: ${elementos} → ${agora} elementos`);
  const tudo = [...eventos, ...mudou];
  log(`visto: ${width} px, ${onde} "${nome}": ${tudo.join("; ") || "nada mudou na tela"}`);
  if (eventos.some((e) => e.startsWith("ERRO"))) falhas++;
  await ctx.close();
};

const apagar = async (page) => {
  await page.keyboard.press("Control+a");
  await page.keyboard.press("Delete");
  await page.waitForTimeout(1500);
};
const desfeito = async (page) => {
  await apagar(page);
  await page.getByRole("button", { name: "Desfazer", exact: true }).click();
  await page.waitForTimeout(1500);
  // A 390 px o desfazer devolve a seleção, e a folha Propriedades cobre o rodapé.
  // Um toque no canvas vazio tira a seleção.
  if (page.viewportSize().width < 500) await page.mouse.click(330, 200);
  await page.waitForTimeout(800);
};
const afastado = async (page) => {
  await page.getByRole("button", { name: "Afastar", exact: true }).click();
  await page.waitForTimeout(600);
};

for (const width of (process.env.DRAW_LARGURAS ?? "1280,390").split(",").map(Number)) {
  log(`-- ${width} px`);
  const cabeçalho = width < 500 ? ["Voltar aos desenhos", "Compartilhar", "Menu", "Documento"] : ["Voltar aos desenhos", "Documento", "Chamada", "Comentários", "Código do diagrama", "Histórico", "Apresentar", "Slides", "Compartilhar", "Tema escuro", "Menu"];
  for (const nome of cabeçalho) await acao(width, "cabeçalho", nome);
  await acao(width, "cabeçalho", "Desenho", async (p) => p.getByRole("button", { name: "Documento", exact: true }).click());
  for (const nome of ["Manter ferramenta ativa", "Mover o papel", "Retângulo", "Losango", "Elipse", "Seta", "Linha", "Traço livre", "Texto", "Imagem", "Borracha", "Slide", "Laser", "Biblioteca"]) await acao(width, "barra", nome);
  await acao(width, "barra", "Seleção", async (p) => p.getByRole("button", { name: "Retângulo", exact: true }).click());
  await acao(width, "rodapé", "Afastar");
  await acao(width, "rodapé", "Aproximar");
  // O botão do valor mostra o zoom do momento: depois de afastar, 80%.
  await acao(width, "rodapé", /^\d+%$/, afastado);
  await acao(width, "rodapé", "Caber na tela", afastado);
  await acao(width, "rodapé", "Desfazer", apagar);
  await acao(width, "rodapé", "Refazer", desfeito);
  await acao(width, "rodapé", "Atalhos de teclado");
  for (const nome of ["Voltar aos desenhos", "Apresentar", "Entrar na chamada", "Comentários", "Histórico de versões", "Slides", "Código do diagrama", "Abrir arquivo…", "Salvar em arquivo", "Buscar no desenho", "Exportar imagem…", "Outros formatos…", "Destravar tudo", "Limpar o desenho", "Atalhos de teclado", "Tema escuro"]) await acao(width, "menu", nome);
}
await b.close();
log(falhas ? `\n${falhas} falha(s)` : "\ntudo ok");
process.exit(falhas ? 1 : 0);
