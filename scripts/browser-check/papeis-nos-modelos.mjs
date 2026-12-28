// #428, o que sobrou do PR #527, contra o app local:
//   modelos  — "Ciclo AI-DLC", "Do spec ao código" e "Agente com RAG" em "Novo desenho" (miniaturas) e o desenho que
//              cada um cria, com os papéis lidos no desenho salvo; capturas a 1280 e 390 px, claro e escuro.
//   chips    — os oito papéis do painel "Propriedades", um a um, com o papel conferido no desenho salvo.
//   editor   — todo botão do editor (cabeçalho, barra, dock de zoom e menu principal): o que aparece e como fecha.
//   larguras — 768, 900 e 1100 px no escuro, com "Propriedades" aberto e fechado e com "Estilo do diagrama" aberto.
// Dados de teste só: o repositório é público. Uso:
// Cada passo confere o que se viu e falha o roteiro; o resto da prova de tela está em `papeis-nos-modelos-dentro.mjs`.
//   PLAYWRIGHT_CORE=… DRAW_URL=… DRAW_PR=<n> [BROWSER=chromium] [DRAW_SO=modelos,chips,editor,larguras] node papeis-nos-modelos.mjs [antes|depois]
import { api, base, engine, launch, log, open, shot, themes, widths } from "./lib.mjs";

const PR = Number(process.env.DRAW_PR ?? 0);
const fase = process.argv[2] ?? "depois";
const so = (process.env.DRAW_SO ?? "modelos,chips,editor,larguras").split(",");
const tagEng = engine === "chromium" ? "" : `${engine}-`;
let falhas = 0;
const expect = (ok, m) => {
  log(ok ? "ok   " : "FALHA", m);
  if (!ok) falhas++;
};

const MODELOS = [
  ["ciclo-aidlc", "Ciclo AI-DLC", { elab: "pessoa", val: "pessoa", design: "ia", code: "ia" }],
  ["spec-codigo", "Do spec ao código", { int: "pessoa", rev: "pessoa", cod: "ia", tst: "ia" }],
  ["agente-rag", "Agente com RAG", { user: "pessoa", orq: "ia" }],
];
const ROLES = ["Externo", "Serviço", "Segurança", "Dados", "Mensageria", "Destaque", "Pessoa", "IA"];
const IDS = ["externo", "servico", "seguranca", "dados", "mensageria", "destaque", "pessoa", "ia"];

const b = await launch(engine === "chromium" ? { args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"] } : {});
// O workspace é o do endereço aberto: a API sem prefixo segue o padrão da conta, que pode ser outro.
const ws = (page) => /\/w\/([^/]+)/.exec(page.url())?.[1] ?? "oute";
const desenhoGuardado = async (page, id) => {
  const r = await api(page, "GET", `/api/w/${ws(page)}/scenes/${id}`);
  if (r.status !== 200) throw new Error(`GET do desenho ${id}: ${r.status}`);
  return r.body;
};
const cena = async (page, id) => ((await desenhoGuardado(page, id)).scene?.elements ?? []).filter((e) => !e.isDeleted);
const nos = (els) => els.filter((e) => e.customData?.dsl?.k === "node");
const papel = (e) => e.customData?.role ?? e.customData?.dsl?.eff;
async function esperar(page, id, quer) {
  let els = [];
  for (let i = 0; i < 30; i++) {
    els = await cena(page, id);
    if (quer(els)) break;
    await page.waitForTimeout(400);
  }
  return els;
}
const idDe = (page) => page.url().split("/scene/")[1]?.split(/[/?#]/)[0];
const caber = async (page) => {
  await page.getByRole("button", { name: "Caber na tela" }).click();
  await page.waitForTimeout(700);
};
const fecharPainel = async (page) => {
  const f = page.getByRole("button", { name: "Fechar painel" });
  if ((await f.count()) && (await f.first().isVisible())) await f.first().click();
  await page.waitForTimeout(300);
};

/** O desenho criado pelo modelo, pela janela "Novo desenho"; guarda a miniatura antes. */
async function criar(width, theme, id, nome, miniatura) {
  const { ctx, page } = await open(b, { width, theme });
  page.on("pageerror", (e) => expect(false, `erro na página: ${e.message.slice(0, 160)}`));
  await page.goto(`${base}/`);
  await page.getByRole("button", { name: "Novo desenho" }).first().click();
  await page.locator("dialog[open]").waitFor();
  const cartao = page.locator("dialog[open]").getByRole("button", { name: new RegExp(`^${nome}`) });
  await cartao.scrollIntoViewIfNeeded();
  await page.waitForTimeout(800);
  if (miniatura) await shot(page, PR, `03-workspace-novo-desenho-${id}-${tagEng}${theme}-${fase}-${width}`);
  await cartao.click();
  await page.getByRole("button", { name: "Criar desenho" }).click();
  await page.waitForURL(/\/scene\//, { timeout: 60000 });
  await page.locator("canvas").first().waitFor({ timeout: 60000 });
  const els = await esperar(page, idDe(page), (x) => nos(x).length > 3);
  await page.waitForTimeout(800);
  return { ctx, page, id: idDe(page), els };
}

if (so.includes("modelos")) {
  for (const theme of themes) for (const width of widths) for (const [m, nome, quer] of MODELOS) {
    const { ctx, page, els } = await criar(width, theme, m, nome, true);
    const tem = Object.fromEntries(nos(els).map((e) => [e.id.replace("dsl-n-", ""), papel(e)]));
    const ditos = Object.fromEntries(Object.keys(quer).map((k) => [k, tem[k]]));
    const certo = Object.entries(quer).every(([k, v]) => tem[k] === v);
    if (fase === "depois") expect(certo, `${theme} ${width}: ${nome} salva ${JSON.stringify(ditos)}`);
    else log(`antes, ${theme} ${width}: ${nome} salva ${JSON.stringify(ditos)}`);
    await fecharPainel(page);
    await caber(page);
    await shot(page, PR, `05-editor-${m}-${tagEng}${theme}-${fase}-${width}`);
    await ctx.close();
  }
}

/** Desenho do modelo "Do spec ao código", pronto para as ações do editor (sem captura). */
const desenho = async (width, theme = "claro") => {
  const d = await criar(width, theme, "spec-codigo", "Do spec ao código", false);
  await fecharPainel(d.page);
  await caber(d.page);
  return d;
};
const selecionarTudo = async (page, width) => {
  await page.mouse.click(width / 2, width < 500 ? 130 : 90);
  await page.keyboard.press("Control+a");
  const props = page.getByRole("complementary", { name: "Propriedades do elemento" });
  await props.waitFor();
  return props;
};

if (so.includes("chips")) {
  for (const width of widths) {
    const { ctx, page, id } = await desenho(width);
    const props = await selecionarTudo(page, width);
    for (let i = 0; i < ROLES.length; i++) {
      const chip = props.getByRole("button", { name: ROLES[i], exact: true });
      await chip.click();
      const els = await esperar(page, id, (x) => nos(x).every((e) => papel(e) === IDS[i]));
      const cores = [...new Set(nos(els).map((e) => e.backgroundColor))];
      expect(nos(els).length === 8 && nos(els).every((e) => papel(e) === IDS[i]) && (await chip.getAttribute("aria-pressed")) === "true", `${width} px: chip ${ROLES[i]} põe o papel ${IDS[i]} nos ${nos(els).length} nós e fica marcado (fundo ${cores.join(", ")})`);
    }
    await ctx.close();
  }
}

if (so.includes("editor")) {
  for (const width of process.env.DRAW_LARGURA ? [Number(process.env.DRAW_LARGURA)] : widths) {
    log(`\n== editor ${width} px`);
    const { ctx, page, id } = await desenho(width);
    const botao = (name) => page.getByRole("button", { name, exact: true }).first();
    const menu = async (name) => {
      await botao("Menu").click();
      await page.getByRole("menuitem", { name, exact: true }).or(page.locator("body").getByRole("button", { name, exact: true }).last()).last().click();
    };
    // O que está aberto: janelas, painéis e o menu.
    const aberto = () =>
      page.evaluate(() => {
        const vis = (e) => e.getBoundingClientRect().width > 0 && getComputedStyle(e).visibility !== "hidden";
        const nome = (e) => e.getAttribute("aria-label") || e.querySelector("h1,h2,h3")?.textContent?.trim() || e.tagName.toLowerCase();
        return [...document.querySelectorAll("dialog[open], [role=dialog], aside, [role=menu]")].filter(vis).map(nome);
      });
    const novos = (antes, depois) => depois.filter((x) => !antes.includes(x));
    /** Abre por `abrir`, diz o que apareceu e tenta fechar por botão, Esc e clique fora. */
    const janela = async (rotulo, abrir, quer) => {
      const antes = await aberto();
      const como = [];
      let apareceu = [];
      for (const forma of ["botão", "Esc", "clique fora"]) {
        await abrir();
        await page.waitForTimeout(700);
        apareceu = novos(antes, await aberto());
        if (!apareceu.length) break;
        const fechou = async () => !novos(antes, await aberto()).length;
        if (forma === "botão") {
          const x = page.getByRole("button", { name: /^(Fechar|Fechar painel|Cancelar|Sair)/ }).filter({ visible: true });
          if (!(await x.count())) { como.push("sem botão de fechar"); await page.keyboard.press("Escape"); await page.waitForTimeout(400); if (!(await fechou())) await abrir(); await page.waitForTimeout(300); continue; }
          await x.last().click();
        } else if (forma === "Esc") await page.keyboard.press("Escape");
        else await page.mouse.click(width < 500 ? 4 : 80, width < 500 ? 130 : 400); // canvas livre, fora de janela e painel
        await page.waitForTimeout(500);
        const ok = await fechou();
        como.push(`${forma}: ${ok ? "fecha" : "não fecha"}`);
        if (!ok) {
          await page.keyboard.press("Escape");
          await fecharPainel(page);
          if (!(await fechou())) await abrir(); // o mesmo botão alterna o painel
          await page.waitForTimeout(400);
          if (!(await fechou())) { como.push("(ficou aberto)"); break; }
        }
      }
      expect(apareceu.length > 0 && como.join("; ") === quer, `${rotulo} -> ${apareceu.length ? apareceu.join(", ") : "nada de novo na tela"}; ${como.join("; ")}`);
    };
    const passo = async (rotulo, quer, f) => {
      try {
        const visto = await f();
        expect(quer.test(visto), `${rotulo} -> ${visto}`);
      } catch (e) {
        expect(false, `${rotulo}: ${e.message.split("\n")[0]}`);
      }
    };
    // Como cada janela ou painel fecha (o que se espera, igual antes e depois deste PR).
    const DIALOGO = "botão: fecha; Esc: fecha; clique fora: não fecha";
    const PAINEL = "botão: fecha; Esc: não fecha; clique fora: não fecha";
    const COMPARTILHAR = "botão: fecha; Esc: fecha; clique fora: fecha";
    const como = (nome) =>
      /Compartilhar/.test(nome) ? COMPARTILHAR : /Chamada|chamada|Atalhos|Exportar|Outros|Limpar/.test(nome) ? DIALOGO : /Estilo do diagrama/.test(nome) ? "sem botão de fechar; Esc: não fecha; clique fora: não fecha" : PAINEL;
    const jan = async (rotulo, abrir) => {
      try {
        await page.goto(`${base}/scene/${id}`);
        await page.locator("canvas").first().waitFor();
        await botao("Menu").waitFor();
        await page.waitForTimeout(900);
        await fecharPainel(page);
        await janela(rotulo, abrir, como(rotulo));
      } catch (e) {
        expect(false, `${rotulo}: ${e.message.split("\n")[0]}`);
      }
      await page.keyboard.press("Escape");
    };
    const visivel = async (name) => (await botao(name).count()) > 0 && (await botao(name).isVisible());

    await passo("Título do desenho (digitar e Enter)", /Teste dos papéis$/, async () => {
      const t = page.getByRole("textbox", { name: "Título do desenho" });
      await t.fill("Teste dos papéis");
      await t.press("Enter");
      await page.waitForTimeout(1200);
      const r = await desenhoGuardado(page, id);
      return `título salvo: ${r.title ?? r.meta?.title ?? r.scene?.title ?? Object.keys(r).join()}`;
    });
    await passo("Documento", /aria-pressed=true/, async () => {
      await botao("Documento").click();
      await page.waitForTimeout(800);
      return `aria-pressed=${await botao("Documento").getAttribute("aria-pressed")}`;
    });
    await passo("Desenho", /aria-pressed=true; canvas à vista: true/, async () => {
      await botao("Desenho").click();
      await page.waitForTimeout(800);
      return `aria-pressed=${await botao("Desenho").getAttribute("aria-pressed")}; canvas à vista: ${await page.locator("canvas").first().isVisible()}`;
    });
    for (const n of ["Chamada", "Comentários", "Código do diagrama", "Histórico", "Slides", "Compartilhar", "Apresentar"]) {
      // A 390 px o cabeçalho só tem "Compartilhar" destes (o resto vai para o Menu); a 1280 px, todos.
      if (await visivel(n)) await jan(`Cabeçalho: ${n}`, () => botao(n).click());
      else expect(width < 768 && n !== "Compartilhar", `Cabeçalho: ${n} ${width < 768 && n !== "Compartilhar" ? "fica no Menu" : "tem de estar à vista"} a ${width} px`);
    }
    await passo("Cabeçalho ou menu: Tema escuro e volta", /^dark, depois light$/, async () => {
      const escuro = () => page.evaluate(() => `${localStorage.getItem("oute-draw-theme")}`);
      if (await visivel("Tema escuro")) await botao("Tema escuro").click();
      else await menu("Tema escuro");
      await page.waitForTimeout(500);
      const a = await escuro();
      if (await visivel("Tema claro")) await botao("Tema claro").click();
      else await menu("Tema claro");
      await page.waitForTimeout(500);
      return `${a}, depois ${await escuro()}`;
    });
    const estiloAside = page.getByRole("complementary", { name: "Estilo do diagrama" });
    // A partir de 768 px o painel fica à vista sem nada selecionado; abaixo disso abre e fecha pelo botão.
    if (width < 768) await jan("Estilo do diagrama (botão)", () => botao("Estilo do diagrama").click());
    else await passo("Estilo do diagrama", /: true$/, async () => `painel à vista sem botão: ${await estiloAside.isVisible()}`);
    await passo("Estilo do diagrama: cada botão do painel", /^[1-9]\d+: (?!.*NÃO marcado)/, async () => {
      await page.goto(`${base}/scene/${id}`);
      if (width < 768) await botao("Estilo do diagrama").click();
      await estiloAside.waitFor();
      await page.waitForTimeout(1200);
      const ditos = [];
      const n = await estiloAside.getByRole("button").or(estiloAside.getByRole("radio")).count();
      for (let i = 0; i < n; i++) {
        const c = estiloAside.getByRole("button").or(estiloAside.getByRole("radio")).nth(i);
        const nome = (await c.innerText()).trim() || (await c.getAttribute("aria-label"));
        if (await c.isDisabled()) {
          ditos.push(`${nome} (desligado)`);
          continue;
        }
        await c.click();
        await page.waitForTimeout(900);
        const marcado = (await c.getAttribute("aria-checked")) ?? (await c.getAttribute("aria-pressed"));
        ditos.push(`${nome}${marcado === "true" ? " (marcado)" : marcado === null ? "" : " (NÃO marcado)"}`);
      }
      return `${n}: ${ditos.join(", ")}`;
    });
    await page.goto(`${base}/scene/${id}`);
    await botao("Menu").waitFor();
    await page.waitForTimeout(900);
    await fecharPainel(page);

    for (const n of ["Seleção", "Mover o papel", "Retângulo", "Losango", "Elipse", "Seta", "Linha", "Traço livre", "Texto", "Borracha", "Slide", "Laser", "Manter ferramenta ativa"]) {
      await passo(`Barra: ${n}`, /aria-pressed=true/, async () => {
        await botao(n).click();
        await page.waitForTimeout(150);
        const ligado = n === "Manter ferramenta ativa" ? "Desbloquear ferramenta" : n;
        const p = await botao(ligado).getAttribute("aria-pressed");
        if (ligado !== n) await botao(ligado).click();
        await botao("Seleção").click();
        return `aria-pressed=${p}`;
      });
    }
    await passo("Barra: Imagem", /^abre a escolha/, async () => {
      // No Chromium o editor pede o arquivo por `showOpenFilePicker`, sem evento: a função é trocada por uma que anota.
      await page.evaluate(() => (window.showOpenFilePicker &&= async () => { window.__pediu = true; throw new DOMException("", "AbortError"); }));
      const escolha = page.waitForEvent("filechooser", { timeout: 5000 }).catch(() => null);
      await botao("Imagem").click();
      const c = await Promise.race([escolha, page.waitForFunction(() => window.__pediu, null, { timeout: 5000 })]);
      if (!c) throw new Error("nenhum pedido de arquivo");
      await page.keyboard.press("Escape");
      await botao("Seleção").click();
      return "abre a escolha de arquivo (nenhum enviado)";
    });
    await jan("Barra: Biblioteca", () => botao("Biblioteca").click());

    await page.goto(`${base}/scene/${id}`); // sem a Biblioteca aberta sobre o dock
    await botao("Menu").waitFor();
    await page.waitForTimeout(900);
    await fecharPainel(page);
    const zoom = async () => (await page.locator('button[title="Zoom 100%"]').first().innerText()).trim();
    for (const n of ["Aproximar", "Afastar", "Caber na tela"]) {
      await passo(`Dock: ${n}`, n === "Caber na tela" ? /zoom \d+% -> \d+%/ : /zoom (\d+)% -> (?!\1%)\d+%/, async () => {
        const a = await zoom();
        await botao(n).click();
        await page.waitForTimeout(600);
        return `zoom ${a} -> ${await zoom()}`;
      });
    }
    await passo("Dock: Zoom (percentual)", /-> 100%$/, async () => {
      const a = await zoom();
      await page.locator('button[title="Zoom 100%"]').first().click();
      await page.waitForTimeout(600);
      return `zoom ${a} -> ${await zoom()}`;
    });
    await caber(page);
    await passo("Dock: Desfazer e Refazer (depois de um retângulo novo)", /^elementos (\d+), \d+, \1, \d+$/, async () => {
      const n0 = (await cena(page, id)).length;
      // Com a ferramenta fixa o retângulo nasce sem seleção: a folha "Propriedades" (a 390 px) não cobre o dock.
      await botao("Manter ferramenta ativa").click();
      await botao("Retângulo").click();
      const [x, y] = width < 500 ? [200, 620] : [600, 650];
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + 90, y + 50, { steps: 5 });
      await page.mouse.up();
      const n1 = (await esperar(page, id, (e) => e.length === n0 + 1)).length;
      await botao("Seleção").click();
      await botao("Desfazer").click();
      const n2 = (await esperar(page, id, (e) => e.length === n0)).length;
      await botao("Refazer").click();
      const n3 = (await esperar(page, id, (e) => e.length === n0 + 1)).length;
      expect(n1 === n0 + 1 && n2 === n0 && n3 === n0 + 1, "desfazer tira e refazer devolve o retângulo");
      return `elementos ${n0}, ${n1}, ${n2}, ${n3}`;
    });
    await jan("Rodapé: Atalhos de teclado", () => botao("Atalhos de teclado").click());

    await botao("Menu").click();
    await page.waitForTimeout(400);
    const itensMenu = (await page.getByRole("menuitem").allInnerTexts()).length;
    expect(itensMenu === 16, `Menu -> ${itensMenu} itens`);
    await page.keyboard.press("Escape");
    await page.waitForTimeout(300);
    expect((await page.getByRole("menuitem").count()) === 0, "Menu, Esc -> fecha");
    for (const n of ["Apresentar", "Entrar na chamada", "Comentários", "Histórico de versões", "Slides", "Código do diagrama", "Buscar no desenho", "Exportar imagem…", "Outros formatos…", "Atalhos de teclado", "Limpar o desenho"]) {
      await jan(`Menu: ${n}`, () => menu(n));
    }
    await passo("Menu: Abrir arquivo…", /^abre a escolha/, async () => {
      const escolha = page.waitForEvent("filechooser", { timeout: 5000 });
      await menu("Abrir arquivo…");
      await escolha;
      return "abre a escolha de arquivo (nenhum enviado)";
    });
    await passo("Menu: Salvar em arquivo", /\.draw$/, async () => {
      const baixa = page.waitForEvent("download", { timeout: 8000 });
      await menu("Salvar em arquivo");
      return `baixa um arquivo .${(await baixa).suggestedFilename().split(".").pop()}`;
    });
    await passo("Menu: Destravar tudo", /^0 elementos travados/, async () => {
      await menu("Destravar tudo");
      await page.waitForTimeout(600);
      return `${(await cena(page, id)).filter((e) => e.locked).length} elementos travados depois`;
    });
    await passo("Menu: Voltar aos desenhos", /^rota \/w\/[^/]+$/, async () => {
      await menu("Voltar aos desenhos");
      await page.waitForTimeout(800);
      return `rota ${new URL(page.url()).pathname}`;
    });
    await passo("Cabeçalho: Voltar aos desenhos", /^rota \/w\/[^/]+$/, async () => {
      await page.goto(`${base}/scene/${id}`);
      await botao("Voltar aos desenhos").click();
      await page.waitForTimeout(800);
      return `rota ${new URL(page.url()).pathname}`;
    });
    await ctx.close();
  }
}

if (so.includes("larguras")) {
  for (const width of [768, 900, 1100]) {
    const { ctx, page } = await desenho(width, "escuro");
    const dentro = async (loc) => {
      const c = await loc.boundingBox();
      return !!c && c.x >= 0 && c.x + c.width <= width + 0.5;
    };
    const props = await selecionarTudo(page, width);
    await page.waitForTimeout(500);
    expect((await dentro(props)) && (await dentro(props.getByRole("button", { name: "IA", exact: true }))), `${width} px escuro: Propriedades aberto e o chip IA inteiros na janela`);
    await shot(page, PR, `05-editor-propriedades-papel-${tagEng}escuro-aberto-depois-${width}`);
    await page.mouse.click(width / 2, 760);
    await page.waitForTimeout(500);
    expect((await props.count()) === 0, `${width} px escuro: clique no desenho vazio fecha Propriedades`);
    await shot(page, PR, `05-editor-propriedades-papel-${tagEng}escuro-fechado-depois-${width}`);
    const estilo = page.getByRole("complementary", { name: "Estilo do diagrama" });
    await estilo.waitFor();
    await page.waitForTimeout(900);
    const pontos = await estilo.getByRole("radiogroup", { name: "Estilo do time", exact: true }).getByRole("radio").first().evaluate((el) => el.querySelectorAll("[class*='rounded-full']").length);
    expect((await dentro(estilo)) && pontos === 8, `${width} px escuro: Estilo do diagrama inteiro na janela, ${pontos} pontos de cor`);
    await shot(page, PR, `05-editor-estilo-do-diagrama-${tagEng}escuro-aberto-depois-${width}`);
    await ctx.close();
  }
}

await b.close();
log(falhas ? `\n${falhas} falha(s)` : "\ntudo ok");
process.exit(falhas ? 1 : 0);
