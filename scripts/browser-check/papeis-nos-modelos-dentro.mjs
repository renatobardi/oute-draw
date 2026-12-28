// #428, critério 4 (o resto da prova de tela): a janela "Novo desenho" (as miniaturas dos modelos mudaram), a visão
// "Documento" e o que os painéis e janelas do editor só mostram depois de uma ação: comentário escrito, versão nomeada,
// link criado, ícone inserido, slides apresentados, arquivo exportado, chamada em andamento e desenho limpo.
// (O inventário controle a controle de cada janela é o `estilos-janelas.mjs`.) Cada passo confere o resultado.
// Dados de teste só: o repositório é público. Uso:
//   PLAYWRIGHT_CORE=… DRAW_URL=… [DRAW_PR=n] [DRAW_LARGURA=1280|390] [DRAW_SO=novo,documento,…] node papeis-nos-modelos-dentro.mjs
import { api, base, engine, launch, log, open, widths } from "./lib.mjs";

const so = process.env.DRAW_SO?.split(",");
const quer = (n) => !so || so.includes(n);
let falhas = 0;
const expect = (ok, m) => {
  log(ok ? "ok   " : "FALHA", m);
  if (!ok) falhas++;
};

const b = await launch(engine === "chromium" ? { args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"] } : {});

const ws = (page) => /\/w\/([^/]+)/.exec(page.url())?.[1] ?? "oute";
const sceneId = (page) => page.url().split("/scene/")[1]?.split(/[/?#]/)[0];
async function get(page, path) {
  const r = await api(page, "GET", `/api/w/${ws(page)}${path}`);
  if (r.status !== 200) throw new Error(`GET ${path}: ${r.status}`);
  return r.body;
}
const vivos = async (page, id) => (await get(page, `/scenes/${id}`)).scene.elements.filter((e) => !e.isDeleted);
async function ate(page, f, ms = 12000) {
  const fim = Date.now() + ms;
  for (;;) {
    const v = await f().catch(() => false);
    if (v || Date.now() > fim) return v;
    await page.waitForTimeout(400);
  }
}

for (const width of process.env.DRAW_LARGURA ? [Number(process.env.DRAW_LARGURA)] : widths) {
  log(`\n== ${engine} ${width} px`);
  const { ctx, page } = await open(b, { width, theme: "claro" });
  ctx.setDefaultTimeout(20000);
  await ctx.addInitScript(() => {
    window.print = () => { window.__imprimiu = true; };
  });
  if (engine === "chromium") await ctx.grantPermissions(["microphone", "clipboard-read", "clipboard-write"], { origin: base });
  page.on("pageerror", (e) => expect(false, `erro na página: ${e.message.slice(0, 160)}`));

  const botao = (name) => page.getByRole("button", { name, exact: true }).filter({ visible: true }).first();
  const dlg = page.locator("dialog[open]").last();
  const painel = page.locator("aside[data-panel]");
  const total = () => get(page, "/scenes").then((r) => (r.scenes ?? r).length);
  const passo = async (rotulo, f) => {
    try {
      await f();
    } catch (e) {
      expect(false, `${width} px: ${rotulo}: ${e.message.split("\n")[0].slice(0, 200)}`);
      await page.screenshot({ path: `${process.env.DRAW_ERROS ?? "."}/erro-${width}-${rotulo.replace(/\W+/g, "-")}.png` }).catch(() => undefined);
    }
  };
  const P = (m) => `${width} px: ${m}`;

  // ---------- janela "Novo desenho"
  const novo = async () => {
    await page.goto(`${base}/`);
    await page.getByRole("button", { name: "Novo desenho" }).first().click();
    await dlg.waitFor();
    await page.waitForTimeout(600);
  };
  if (quer("novo")) {
    await passo("Novo desenho: como fecha", async () => {
      await novo();
      const n0 = await total();
      await dlg.getByRole("button", { name: /^Fechar/ }).first().click();
      expect(await ate(page, async () => !(await page.locator("dialog[open]").count())), P("Novo desenho › Fechar (X) fecha"));
      await novo();
      await page.keyboard.press("Escape");
      expect(await ate(page, async () => !(await page.locator("dialog[open]").count())), P("Novo desenho › Esc fecha"));
      await novo();
      await page.mouse.click(2, 2);
      await page.waitForTimeout(600);
      expect((await page.locator("dialog[open]").count()) === 1, P("Novo desenho › clique fora NÃO fecha"));
      expect((await total()) === n0, P("fechar a janela não cria desenho"));
    });
    await passo("Novo desenho: entradas", async () => {
      await novo();
      expect(await dlg.getByRole("button", { name: /^Descrever para a IA/ }).isDisabled(), P("Novo desenho › Descrever para a IA está desligado (servidor sem IA)"));
      const colar = dlg.getByRole("button", { name: /^Colar código/ });
      await colar.click();
      expect((await dlg.locator("textarea").count()) === 1, P("Novo desenho › Colar código abre o campo"));
      await colar.click();
      expect((await dlg.locator("textarea").count()) === 0, P("Novo desenho › Colar código de novo fecha o campo"));
      await colar.click();
      await dlg.locator("textarea").fill('a "A" [papel: pessoa]\nb "B" [papel: ia]\na > b');
      await dlg.getByRole("button", { name: "Desenhar", exact: true }).click();
      await page.waitForURL(/\/scene\//);
      expect(await ate(page, async () => (await vivos(page, sceneId(page))).some((e) => e.customData?.role === "ia" || e.customData?.dsl?.eff === "ia")), P("Novo desenho › Desenhar cria o desenho com o papel ia"));
      await novo();
      await dlg.getByRole("button", { name: /^Em branco/ }).click();
      await page.waitForURL(/\/scene\//);
      expect((await vivos(page, sceneId(page))).length === 0, P("Novo desenho › Em branco cria um desenho vazio"));
    });
    await passo("Novo desenho: galeria", async () => {
      await novo();
      const busca = dlg.getByRole("searchbox", { name: "Buscar modelo" });
      const nomes = () => dlg.locator("button").evaluateAll((l) => l.filter((e) => e.querySelector("svg:not(.lucide)") && e.offsetParent).map((e) => e.innerText.split("\n")[0].trim()));
      const todos = await nomes();
      expect(todos.length > 20 && ["Ciclo AI-DLC", "Do spec ao código", "Agente com RAG"].every((n) => todos.includes(n)), P(`Novo desenho › a galeria lista ${todos.length} modelos, com os três de IA`));
      await busca.fill("agente");
      const achados = await nomes();
      expect(achados.includes("Agente com RAG") && achados.length < todos.length, P(`Novo desenho › busca "agente" filtra: ${achados.join(", ")}`));
      await busca.fill("");
      const etapas = dlg.getByRole("button", { name: /^(Todas|Descobrir|Requisitos|Planejar|Desenhar|Decidir e proteger|Construir|Testar|Entregar|Operar e encerrar|IA e dados)(\s*\d+)?$/ });
      const n = await etapas.count();
      for (let i = 0; i < n; i++) {
        const e = etapas.nth(i);
        const [, rotulo, num] = /^(.*?)\s*(\d*)$/s.exec((await e.innerText()).trim());
        await e.click();
        await page.waitForTimeout(250);
        const k = (await nomes()).length;
        expect(k === (num ? Number(num) : todos.length), P(`Novo desenho › etapa ${rotulo.trim()} mostra ${k} modelos`));
      }
      await etapas.first().click();
      let ida = 0;
      for (const nome of todos) {
        await dlg.locator("button").filter({ hasText: nome }).filter({ has: page.locator("svg:not(.lucide)") }).first().click();
        if ((await dlg.getByRole("button", { name: "Criar desenho" }).count()) === 1) ida++;
        await dlg.getByRole("button", { name: "Voltar aos modelos" }).click();
        await busca.waitFor();
      }
      expect(ida === todos.length, P(`Novo desenho › cada um dos ${todos.length} cartões abre a escolha de estilo e "Voltar aos modelos" volta`));
      await dlg.locator("button").filter({ hasText: "Ciclo AI-DLC" }).first().click();
      const chips = dlg.getByRole("group", { name: "Estilo do desenho" }).getByRole("button");
      const nomesEstilo = [];
      for (let i = 0; i < (await chips.count()); i++) {
        await chips.nth(i).click();
        if ((await chips.nth(i).getAttribute("aria-pressed")) === "true") nomesEstilo.push((await chips.nth(i).innerText()).trim());
      }
      expect(nomesEstilo.length === (await chips.count()) && nomesEstilo.length >= 6, P(`Novo desenho › cada estilo fica marcado: ${nomesEstilo.join(", ")}`));
      const n0 = await total();
      await dlg.getByRole("button", { name: "Cancelar" }).click();
      expect(await ate(page, async () => !(await page.locator("dialog[open]").count())), P("Novo desenho › Cancelar (na escolha de estilo) fecha"));
      expect((await total()) === n0, P("Cancelar não cria desenho"));
    });
  }

  /** Um desenho do modelo "Do spec ao código", sem painel aberto. */
  const modelo = async () => {
    await novo();
    await dlg.locator("button").filter({ hasText: "Do spec ao código" }).first().click();
    await dlg.getByRole("button", { name: "Criar desenho" }).click();
    await page.waitForURL(/\/scene\//);
    const id = sceneId(page);
    await ate(page, async () => (await vivos(page, id)).length > 10);
    await page.waitForTimeout(800);
    await fechar();
    return id;
  };
  const fechar = async () => {
    const x = painel.getByRole("button", { name: "Fechar painel" });
    if (await x.count()) await x.first().click();
  };
  /** Botão do cabeçalho; sem ele à vista (390 px), pelo Menu. */
  const abrir = async (nome, item = nome) => {
    if (await page.getByRole("button", { name: nome, exact: true }).filter({ visible: true }).count()) return botao(nome).click();
    await botao("Menu").click();
    await page.getByRole("menuitem", { name: item, exact: true }).click();
  };
  const menu = async (item) => {
    await botao("Menu").click();
    await page.getByRole("menuitem", { name: item }).click();
  };

  /** Um slide desenhado com a ferramenta Slide, com o alto em `y0`. */
  const quadro = async (y0) => {
    await fechar(); // criar um slide abre o painel "Apresentação", que a 390 px cobre a barra
    await botao("Slide").click();
    await page.mouse.move(width < 500 ? 90 : 500, y0);
    await page.mouse.down();
    await page.mouse.move(width < 500 ? 370 : 900, y0 + 90, { steps: 6 });
    await page.mouse.up();
    await page.waitForTimeout(1500);
    await fechar();
    await botao("Seleção").click();
    await page.mouse.click(width < 500 ? 380 : 1200, width < 500 ? 130 : 700);
    await fechar();
  };

  // ---------- visão "Documento"
  if (quer("documento")) {
    await passo("Documento", async () => {
      await modelo();
      await botao("Documento").click();
      const doc = page.getByRole("textbox", { name: "Documento" });
      await doc.waitFor();
      await doc.click();
      await page.keyboard.type("Texto de teste");
      expect(await ate(page, async () => (await doc.innerText()).includes("Texto de teste")), P("Documento › escrever no texto"));
      for (const [nome, marca] of [["Negrito", "strong"], ["Itálico", "em"], ["Riscado", "s"], ["Código na linha", "code"], ["Lista", "ul"], ["Lista numerada", "ol"], ["Citação", "blockquote"], ["Bloco de código", "pre"]]) {
        const linha = !["Lista", "Lista numerada", "Citação", "Bloco de código"].includes(nome);
        await doc.click();
        await page.keyboard.press("Control+a");
        await page.keyboard.press("Delete");
        await page.keyboard.type("Texto de teste");
        if (linha) await page.keyboard.press("Control+a");
        await botao(nome).click();
        const pos = await ate(page, async () => (await doc.locator(marca).count()) > 0, 4000);
        await botao(nome).click();
        const tirou = await ate(page, async () => (await doc.locator(marca).count()) === 0, 4000);
        expect(pos && tirou, P(`Documento › ${nome} aplica e tira`));
      }
      await doc.click();
      await page.keyboard.press("Control+a");
      await page.keyboard.press("Delete");
      await page.keyboard.type("Texto de teste");
      await page.keyboard.press("Control+a");
      const estilo = page.getByRole("combobox", { name: "Estilo do bloco" });
      const opcoes = await estilo.locator("option").allTextContents();
      await estilo.selectOption({ index: 1 });
      expect(await ate(page, async () => (await doc.locator("h1,h2,h3,h4").count()) > 0), P(`Documento › Estilo do bloco (${opcoes.join(", ")}) faz um título`));
      await estilo.selectOption({ index: 0 });
      await doc.click();
      await page.keyboard.press("Control+a");
      await botao("Link").click();
      await dlg.getByRole("textbox", { name: "Endereço" }).fill("https://example.com");
      const botoesLink = (await dlg.getByRole("button").allInnerTexts()).map((t) => t.trim()).filter(Boolean);
      await dlg.getByRole("textbox", { name: "Endereço" }).press("Enter");
      expect(await ate(page, async () => (await doc.locator("a[href='https://example.com']").count()) > 0), P(`Documento › Link: a janela (${botoesLink.join(", ")}) aplica o endereço com Enter`));
      await doc.click();
      await page.keyboard.press("Control+End");
      await botao("Inserir tabela").click();
      const celulas = () => doc.locator("tr").count().then(async (r) => [r, await doc.locator("tr").first().locator("th,td").count()]);
      expect((await celulas()).join("x") === "3x3", P("Documento › Inserir tabela cria 3x3"));
      await doc.locator("td").first().click();
      for (const [nome, quer] of [["+ Linha", "4x3"], ["+ Coluna", "4x4"], ["− Linha", "3x4"], ["− Coluna", "3x3"]]) {
        await botao(nome).click();
        const t = (await celulas()).join("x");
        expect(t === quer, P(`Documento › ${nome}: tabela ${t}`));
      }
      await botao("Excluir tabela").click();
      expect((await doc.locator("table").count()) === 0, P("Documento › Excluir tabela tira a tabela"));
      await page.getByRole("button", { name: "Inserir figura" }).click();
      expect((await dlg.innerText()).includes("Crie um slide"), P("Documento › Inserir figura sem slide nem seleção diz o que fazer"));
      await dlg.getByRole("button", { name: "Cancelar" }).click();
      expect(await ate(page, async () => !(await page.locator("dialog[open]").count())), P("Documento › Inserir figura: Cancelar fecha"));
      await botao("Desenho").click();
      await quadro(width < 500 ? 180 : 100);
      await botao("Documento").click();
      await doc.click();
      await page.getByRole("button", { name: "Inserir figura" }).click();
      const opts = dlg.locator("button").filter({ hasText: "Slide 1" });
      await opts.first().click();
      expect(await ate(page, async () => (await doc.locator("figure, img").count()) > 0), P("Documento › Inserir figura com um slide põe a figura no texto"));
      const md = page.waitForEvent("download");
      await page.getByRole("button", { name: "Exportar em Markdown" }).click();
      expect(/\.(md|zip)$/.test((await md).suggestedFilename()), P("Documento › Markdown baixa o arquivo"));
      await page.getByRole("button", { name: "Exportar em PDF" }).click();
      expect(await ate(page, () => page.evaluate(() => !!window.__imprimiu || [...document.querySelectorAll("iframe")].length > 0)), P("Documento › PDF abre a impressão"));
      await botao("Desenho").click();
      expect(await ate(page, async () => (await botao("Desenho").getAttribute("aria-pressed")) === "true"), P("Documento › Desenho volta ao canvas"));
    });
  }

  // ---------- comentários
  if (quer("comentarios")) {
    await passo("Comentários", async () => {
      const id = await modelo();
      const lista = () => get(page, `/scenes/${id}/comments`).then((r) => r.comments ?? r);
      await abrir("Comentários");
      await botao("Novo comentário").click();
      // A 390 px o painel é uma folha embaixo: o ponto fica na metade de cima.
      await page.mouse.click(width < 500 ? 200 : 500, width < 500 ? 200 : 620);
      const campo = page.getByPlaceholder("Escreva um comentário. @ menciona alguém");
      await campo.fill("Comentário de teste");
      await botao("Comentar").click();
      expect(await ate(page, async () => (await lista()).length === 1), P("Comentários › Novo comentário, clique no desenho e Comentar gravam"));
      await page.getByPlaceholder("Responder. @ menciona alguém").fill("Resposta de teste");
      await botao("Responder").click();
      expect(await ate(page, async () => (await lista()).length === 2), P("Comentários › Responder (no balão) grava a resposta"));
      await botao("Resolver").click();
      expect(await ate(page, async () => (await lista()).some((c) => c.resolvedAt)), P("Comentários › Resolver encerra a conversa"));
      await page.getByRole("button", { name: /^Resolvidos · 1/ }).click();
      await painel.getByRole("button", { name: "Reabrir" }).click();
      expect(await ate(page, async () => !(await lista()).some((c) => c.resolvedAt)), P("Comentários › Resolvidos e Reabrir reabrem"));
      await page.getByRole("button", { name: /^Abertos · 1/ }).click();
      await painel.getByRole("button", { name: "Responder" }).click();
      await page.getByPlaceholder("Responder. @ menciona alguém").waitFor();
      await botao("Excluir comentário").click();
      await dlg.getByRole("button", { name: "Excluir" }).click();
      expect(await ate(page, async () => (await lista()).length === 0), P("Comentários › Excluir comentário e confirmar tiram a conversa"));
    });
  }

  // ---------- histórico
  if (quer("historico")) {
    await passo("Histórico", async () => {
      const id = await modelo();
      const versoes = () => get(page, `/scenes/${id}/versions`).then((r) => r.versions ?? r);
      const nomeadas = async () => (await versoes()).filter((v) => !v.auto);
      await abrir("Histórico", "Histórico de versões");
      await botao("Nomear versão atual").click();
      await dlg.locator("input").fill("Versão de teste");
      await dlg.getByRole("button", { name: "Salvar versão" }).click();
      expect(await ate(page, async () => (await nomeadas()).length === 1), P("Histórico › Nomear versão atual e Salvar versão gravam"));
      await painel.getByRole("button", { name: "Prévia" }).first().click();
      await dlg.waitFor();
      const nb = (await dlg.getByRole("button").evaluateAll((l) => l.map((e) => e.getAttribute("aria-label") || e.textContent.trim())));
      await dlg.getByRole("button", { name: /^Fechar/ }).last().click();
      expect(await ate(page, async () => !(await page.locator("dialog[open]").count())), P(`Histórico › Prévia abre (${nb.join(", ")}) e Fechar fecha`));
      await painel.getByRole("button", { name: "Restaurar" }).first().click();
      await dlg.getByRole("button", { name: "Restaurar" }).click();
      expect(await ate(page, async () => !(await page.locator("dialog[open]").count())), P("Histórico › Restaurar e confirmar fecham a confirmação"));
      expect((await vivos(page, id)).length > 10, P("o desenho restaurado segue com os elementos"));
      await page.waitForTimeout(2000); // a restauração grava a versão automática do estado anterior
      const ids = (await versoes()).map((v) => v.id);
      await painel.getByRole("button", { name: "Excluir versão" }).first().click();
      await dlg.getByRole("button", { name: "Excluir" }).click();
      const sumiu = await ate(page, async () => {
        const agora = (await versoes()).map((v) => v.id);
        return ids.filter((x) => !agora.includes(x)).length === 1;
      });
      expect(sumiu, P(`Histórico › Excluir versão e confirmar tiram uma das ${ids.length} versões`));
    });
  }

  // ---------- compartilhar
  if (quer("compartilhar")) {
    await passo("Compartilhar", async () => {
      const id = await modelo();
      const links = () => get(page, `/scenes/${id}/shares`).then((r) => r.links ?? r.shares ?? r);
      await botao("Compartilhar").click();
      await dlg.getByRole("button", { name: "Criar link" }).click();
      expect(await ate(page, async () => (await links()).length === 1), P("Compartilhar › Criar link grava o link"));
      await dlg.getByRole("button", { name: /Copiar/ }).first().click();
      const copiado = await page.evaluate(() => navigator.clipboard?.readText()).catch(() => "");
      expect(engine !== "chromium" || /\/s(hare)?\//.test(copiado), P("Compartilhar › Copiar link põe o endereço na área de transferência"));
      await dlg.getByRole("button", { name: "Revogar" }).click();
      const confirma = page.locator("dialog[open]").nth(1).getByRole("button", { name: "Revogar" });
      if (await confirma.count()) await confirma.click();
      expect(await ate(page, async () => (await links()).filter((l) => !l.revokedAt).length === 0), P("Compartilhar › Revogar tira o link"));
    });
  }

  // ---------- biblioteca
  if (quer("biblioteca")) {
    await passo("Biblioteca", async () => {
      const id = await modelo();
      const n0 = (await vivos(page, id)).length;
      await botao("Biblioteca").click();
      await painel.getByTitle(/^Inserir /).first().click();
      expect(await ate(page, async () => (await vivos(page, id)).length > n0), P("Biblioteca › clicar num ícone o insere no desenho"));
      const escolha = page.waitForEvent("filechooser");
      await painel.getByRole("button", { name: "Enviar SVG" }).click();
      await escolha;
      expect(true, P("Biblioteca › Enviar SVG abre a escolha de arquivo (nenhum enviado)"));
      await fechar();
      await page.mouse.click(width / 2, width < 500 ? 130 : 90);
      await page.keyboard.press("Control+a");
      await page.keyboard.press("Escape");
      await page.keyboard.press("Control+a");
      await botao("Biblioteca").click();
      const guardar = painel.getByRole("button", { name: /Guardar|Adicionar/ });
      const itens = () => painel.getByRole("button", { name: "Excluir da biblioteca" }).count();
      // "Minha biblioteca" é da conta e pode ter itens de antes: conta a partir do que já há.
      const k = await itens();
      await guardar.first().click();
      expect(await ate(page, async () => (await itens()) === k + 1), P('Biblioteca › guardar a seleção põe um item em "Minha biblioteca"'));
      const n1 = (await vivos(page, id)).length;
      await painel.getByRole("button", { name: "Inserir", exact: true }).first().click();
      expect(await ate(page, async () => (await vivos(page, id)).length > n1), P("Biblioteca › Inserir põe o item no desenho"));
      await painel.getByRole("button", { name: "Excluir da biblioteca" }).first().click();
      const c = page.locator("dialog[open]").getByRole("button", { name: "Excluir" });
      if (await c.count()) await c.click();
      expect(await ate(page, async () => (await itens()) === k), P("Biblioteca › Excluir da biblioteca tira o item"));
    });
  }

  // ---------- slides e apresentação
  if (quer("slides")) {
    await passo("Slides", async () => {
      const id = await modelo();
      await quadro(width < 500 ? 180 : 100);
      await quadro(width < 500 ? 320 : 620);
      expect(await ate(page, async () => (await vivos(page, id)).filter((e) => e.type === "frame").length === 2), P("Slides › a ferramenta Slide cria dois slides"));
      await abrir("Slides");
      const ordem = async () => ((await get(page, `/scenes/${id}`)).scene.slideOrder ?? []).join();
      await painel.getByRole("button", { name: "Mover para baixo" }).first().click();
      const o1 = await ate(page, ordem);
      await painel.getByRole("button", { name: "Mover para cima" }).last().click();
      const trocou = await ate(page, async () => (await ordem()) !== o1);
      expect(!!o1 && trocou && (await ordem()) === o1.split(",").reverse().join(), P("Slides › Mover para baixo e para cima gravam a ordem nova no desenho"));
      for (const f of ["PDF", "PPTX"]) {
        const d = page.waitForEvent("download", { timeout: 60000 });
        await painel.getByRole("button", { name: f }).click();
        expect((await d).suggestedFilename().toLowerCase().endsWith(f.toLowerCase()), P(`Slides › ${f} baixa o arquivo`));
      }
      const conta = () => page.getByText(/^\d \/ 2$/).innerText();
      await painel.getByRole("button", { name: "Apresentar", exact: true }).click();
      expect((await ate(page, async () => (await conta()) === "1 / 2")), P("Slides › Apresentar abre no slide 1 / 2"));
      await botao("Próximo slide").click();
      expect(await ate(page, async () => (await conta()) === "2 / 2"), P("Apresentação › Próximo slide: 2 / 2"));
      await botao("Slide anterior").click();
      expect(await ate(page, async () => (await conta()) === "1 / 2"), P("Apresentação › Slide anterior: 1 / 2"));
      await botao("Laser").click();
      expect((await botao("Laser").getAttribute("aria-pressed")) === "true", P("Apresentação › Laser fica marcado"));
      await page.getByRole("button", { name: /Sair · Esc/ }).click();
      expect(await ate(page, async () => (await page.getByText(/^\d \/ 2$/).count()) === 0), P("Apresentação › Sair volta ao editor"));
      await abrir("Slides");
      await painel.getByRole("button", { name: "Apresentar a partir do slide 2" }).click();
      expect(await ate(page, async () => (await conta()) === "2 / 2"), P("Slides › miniatura apresenta a partir do slide 2"));
      await page.keyboard.press("Escape");
      expect(await ate(page, async () => (await page.getByText(/^\d \/ 2$/).count()) === 0), P("Apresentação › Esc sai"));
    });
  }

  // ---------- exportar
  if (quer("exportar")) {
    await passo("Exportar imagem", async () => {
      await modelo();
      for (const f of ["PNG", "SVG", "PDF"]) {
        await menu(/Exportar imagem/);
        await dlg.getByText(f, { exact: true }).click();
        const d = page.waitForEvent("download", { timeout: 60000 });
        await dlg.getByRole("button", { name: "Exportar", exact: true }).click();
        expect((await d).suggestedFilename().toLowerCase().endsWith(f.toLowerCase()), P(`Exportar imagem › ${f} e Exportar baixam o arquivo`));
        if (await page.locator("dialog[open]").count()) await page.keyboard.press("Escape");
      }
      await menu(/Exportar imagem/);
      await dlg.getByText("PNG", { exact: true }).click();
      await dlg.getByRole("button", { name: /^Copiar/ }).click();
      const tipos = () => page.evaluate(async () => (await navigator.clipboard.read()).flatMap((i) => i.types).join());
      expect(await ate(page, async () => (await tipos()).includes("image/png"), 20000), P(`Exportar imagem › Copiar põe a imagem na área de transferência (${await tipos()})`));
    });
  }

  // ---------- chamada
  if (quer("chamada")) {
    await passo("Chamada", async () => {
      await modelo();
      await abrir("Chamada", "Entrar na chamada");
      await dlg.getByRole("button", { name: "Entrar na chamada" }).click();
      const barra = page.getByRole("region", { name: "Chamada em andamento" }).or(page.locator('[aria-label="Chamada em andamento"]')).first();
      await barra.waitFor();
      expect(true, P(`Chamada › Entrar na chamada mostra a barra "Chamada em andamento"`));
      await botao("Silenciar microfone").click();
      expect(await ate(page, async () => (await botao("Ativar microfone").count()) === 1), P("Chamada › Silenciar microfone vira Ativar microfone"));
      await botao("Ativar microfone").click();
      expect(await ate(page, async () => (await botao("Silenciar microfone").count()) === 1), P("Chamada › Ativar microfone volta"));
      await botao("Compartilhar tela").click();
      const tela = await ate(page, async () => (await botao("Parar de compartilhar tela").count()) === 1, 8000);
      if (tela) {
        await botao("Parar de compartilhar tela").click();
        expect(await ate(page, async () => (await botao("Compartilhar tela").count()) === 1), P("Chamada › Compartilhar tela e Parar de compartilhar"));
      } else log("     ", P("Chamada › Compartilhar tela: o navegador sem tela não começou o compartilhamento"));
      await botao("Sair da chamada").click();
      expect(await ate(page, async () => (await page.locator('[aria-label="Chamada em andamento"]').count()) === 0), P("Chamada › Sair da chamada tira a barra"));
    });
  }

  // ---------- o que ainda faltava: link, legenda da figura, busca, outros formatos e a prévia de versão
  if (quer("resto")) {
    await passo("Documento: link e figura", async () => {
      const id = await modelo();
      await botao("Documento").click();
      const doc = page.getByRole("textbox", { name: "Documento" });
      await doc.click();
      await page.keyboard.type("Texto");
      await page.keyboard.press("Control+a");
      const link = () => doc.locator("a[href='https://example.com']").count();
      await botao("Link").click();
      await dlg.getByRole("button", { name: "Cancelar" }).click();
      expect(!(await page.locator("dialog[open]").count()) && !(await link()), P("Documento › Link › Cancelar fecha sem link"));
      await botao("Link").click();
      await dlg.getByRole("textbox", { name: "Endereço" }).fill("https://example.com");
      await dlg.getByRole("button", { name: "Aplicar" }).click();
      expect(await ate(page, async () => (await link()) === 1), P("Documento › Link › Aplicar põe o link"));
      await botao("Link").click();
      await dlg.getByRole("button", { name: "Tirar link" }).click();
      expect(await ate(page, async () => (await link()) === 0), P("Documento › Link › Tirar link tira"));
      await botao("Desenho").click();
      await page.mouse.click(width / 2, width < 500 ? 130 : 90);
      await page.keyboard.press("Control+a");
      await page.waitForTimeout(500);
      await botao("Documento").click();
      await doc.click();
      await page.getByRole("button", { name: "Inserir figura" }).click();
      const opcao = dlg.locator("button").filter({ hasNotText: /^(Cancelar)?$/ }).filter({ hasNot: page.locator("svg.lucide-x") }).first();
      const nome = (await opcao.innerText()).replace(/\s+/g, " ").trim();
      await opcao.click();
      const legenda = page.getByRole("textbox", { name: "Legenda da figura" });
      await legenda.fill("Legenda de teste");
      expect(await ate(page, async () => (await legenda.inputValue()) === "Legenda de teste"), P(`Documento › Inserir figura da seleção ("${nome}") e escrever a legenda`));
      expect((await vivos(page, id)).length > 10, P("o desenho segue inteiro"));
    });
    await passo("Buscar no desenho", async () => {
      await modelo();
      await menu("Buscar no desenho");
      await page.getByRole("textbox", { name: "Buscar no desenho" }).fill("Spec");
      const achado = painel.locator("li button").first();
      await achado.waitFor();
      const n = await painel.locator("li button").count();
      await achado.click();
      expect(n > 0, P(`Buscar no desenho › "Spec" acha ${n} texto(s) e o resultado é clicável`));
    });
    await passo("Outros formatos", async () => {
      await modelo();
      for (const [rotulo, ext] of [[/^Outros quadros/, "excalidraw"], [/^draw\.io/, "drawio"], [/^Visio/, "vsdx"]]) {
        await menu(/Outros formatos/);
        const d = page.waitForEvent("download");
        await dlg.getByRole("button", { name: rotulo }).click();
        const arquivo = (await d).suggestedFilename();
        expect(arquivo.endsWith(`.${ext}`), P(`Outros formatos › .${ext} baixa o arquivo`));
      }
    });
    await passo("Prévia de versão", async () => {
      const id = await modelo();
      await abrir("Histórico", "Histórico de versões");
      await botao("Nomear versão atual").click();
      await dlg.getByRole("button", { name: "Cancelar" }).click();
      expect(!(await page.locator("dialog[open]").count()), P("Histórico › Nomear versão atual › Cancelar fecha"));
      await botao("Nomear versão atual").click();
      await dlg.locator("input").fill("Para a prévia");
      await dlg.getByRole("button", { name: "Salvar versão" }).click();
      await painel.getByRole("button", { name: "Prévia" }).first().click();
      await dlg.getByRole("button", { name: "Restaurar esta versão" }).click();
      await page.waitForTimeout(700);
      const pede = page.locator("dialog[open]").getByRole("button", { name: "Restaurar", exact: true });
      if (await pede.count()) await pede.click();
      expect(await ate(page, async () => !(await page.locator("dialog[open]").count())), P("Histórico › Prévia › Restaurar esta versão restaura e fecha"));
      expect((await vivos(page, id)).length > 10, P("o desenho restaurado tem os elementos"));
    });
  }

  // ---------- limpar
  if (quer("limpar")) {
    await passo("Limpar o desenho", async () => {
      const id = await modelo();
      await menu(/Limpar o desenho/);
      await dlg.getByRole("button", { name: "Cancelar" }).click();
      expect((await vivos(page, id)).length > 10, P("Limpar o desenho › Cancelar não apaga"));
      await menu(/Limpar o desenho/);
      await dlg.getByRole("button", { name: "Limpar o desenho" }).click();
      expect(await ate(page, async () => (await vivos(page, id)).length === 0), P("Limpar o desenho › confirmar apaga tudo"));
    });
  }
  await ctx.close();
}
await b.close();
log(falhas ? `\n${falhas} falha(s)` : "\ntudo ok");
process.exit(falhas ? 1 : 0);
