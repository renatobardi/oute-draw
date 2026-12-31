// #462 (vários estilos por workspace), critério 4: o que os PRs #475 e #487 deixaram aberto na prova de tela.
// Para cada janela e painel do editor, abre-o e exercita cada controle de dentro (clicar, preencher, escolher), diz o que
// mudou, como a janela fecha (X, Cancelar, Esc, clique fora) e o teclado com ela aberta (o desenho guardado não muda).
// Em Configurações, confirma "Sair do workspace" e "Excluir o workspace" num workspace descartável (não no de teste
// principal). O nome de estilo hostil é conferido no painel do editor e na lista de Configurações.
// Escreve `acoes-janelas-<navegador>-<tema>-<largura>.md` e as capturas em `docs/design/capturas/pr-<DRAW_PR>/`.
// Dados de teste só: o repositório é público. O app precisa de `DRAW_AUTH_MODE=dev DRAW_SIGNUP=open`.
// Uso: PLAYWRIGHT_CORE=… DRAW_URL=… DRAW_PR=<n> [BROWSER=chromium|webkit|firefox] [DRAW_TEMA=claro|escuro] [DRAW_LARGURA=1280|390]
//      [DRAW_SO=compartilhar,historico,…] node estilos-janelas.mjs
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { elements } from "./caber-lib.mjs";
import { api, base, engine, launch, log, open, shot, shots } from "./lib.mjs";
import { esperarSalvo } from "./salvo.mjs";

const PR = Number(process.env.DRAW_PR ?? 0);
const TEMAS = process.env.DRAW_TEMA ? [process.env.DRAW_TEMA] : ["claro", "escuro"];
const LARGURAS = process.env.DRAW_LARGURA ? [Number(process.env.DRAW_LARGURA)] : [1280, 390];
const SO = process.env.DRAW_SO ? process.env.DRAW_SO.split(",") : null;
const quer = (n) => !SO || SO.includes(n);
// O nome da captura leva o navegador antes da largura, como no PR #487 (o Chromium não leva sufixo).
const navTag = engine === "chromium" ? "" : `-${engine}`;
const tagEng = engine === "chromium" ? "chromium" : engine;
const WS = "oute"; // sempre o workspace de teste: o app lembra o último workspace usado, e a API sem prefixo segue o padrão
const HOSTIL = '<img src=x onerror=window.__hostil=1>'; // o servidor limita o nome (MaxPresetTitle)
const CODE = 'a "Gateway" [icone: servidor, papel: servico]\nb "Banco" [icone: banco, papel: dados]\na > b : SQL';

let falhas = 0;
const expect = (cond, m) => {
  log(cond ? "ok   " : "FALHA", m);
  if (!cond) {
    falhas++;
    process.exitCode = 1;
  }
};

/** Controles de uma raiz: botões, links, campos, listas, abas e chaves visíveis. */
const SEL = 'button:visible, a[href]:visible, input:visible, select:visible, textarea:visible, [role="tab"]:visible, [role="switch"]:visible, [role="checkbox"]:visible, [role="radio"]:visible';
const rotulo = async (loc) =>
  ((await loc.getAttribute("aria-label")) || (await loc.getAttribute("title")) || (await loc.innerText().catch(() => "")) || (await loc.getAttribute("placeholder")) || (await loc.getAttribute("value")) || (await loc.getAttribute("name")) || "(sem nome)").trim().replace(/\s+/g, " ").slice(0, 70);

async function estado(page, raiz) {
  return page.evaluate((sel) => {
    const r = document.querySelector(sel);
    const dlg = [...document.querySelectorAll("dialog[open]")].map((d) => d.querySelector("h2")?.textContent ?? "").join("|");
    return {
      dlg,
      raiz: r ? (r.innerText || "").replace(/\s+/g, " ").slice(0, 400) : null,
      url: location.pathname,
      avisos: [...document.querySelectorAll('[role="status"],[role="alert"]')].map((e) => e.textContent.trim()).filter(Boolean).join(" | ").slice(0, 200),
      ligados: r ? [...r.querySelectorAll("[aria-pressed=true],[aria-checked=true],[aria-selected=true],input:checked")].length : 0,
      desligados: r ? [...r.querySelectorAll("button:disabled,input:disabled")].length : 0,
    };
  }, raiz);
}

function diferenca(a, b, extra) {
  const m = [];
  if (a.dlg !== b.dlg) m.push(`janela: “${a.dlg}” → “${b.dlg}”`);
  if (a.url !== b.url) m.push(`endereço: ${a.url} → ${b.url}`);
  if (a.raiz !== b.raiz) m.push(b.raiz === null ? "a janela ou o painel fechou" : `texto de dentro mudou: “${(b.raiz ?? "").slice(0, 110)}”`);
  if (a.ligados !== b.ligados) m.push(`marcados: ${a.ligados} → ${b.ligados}`);
  if (a.desligados !== b.desligados) m.push(`desligados: ${a.desligados} → ${b.desligados}`);
  if (b.avisos && b.avisos !== a.avisos) m.push(`aviso: ${b.avisos}`);
  if (extra) m.push(extra);
  return m.length ? m.join("; ") : "nada visível mudou";
}

const b = await launch();

let alfaId = null;
let nEstilos = 0;
/** Os estilos de teste, uma vez por contexto (o nome repetido devolve 409 e segue). */
async function estilos(page) {
  const padrao = (await api(page, "GET", `/api/w/${WS}/team-styles`)).body.default;
  const est = async (name, strong) =>
    (await api(page, "POST", `/api/w/${WS}/team-styles`, { ...padrao, name, palette: { ...padrao.palette, servico: { name: "Serviço", stroke: strong, soft: "#e0efff" } }, color: "strong", finish: "sketch", connector: "straight", text: "m" })).status;
  await est("Cliente Alfa", "#7a3db8");
  await est(HOSTIL, "#0a5cad");
  const lista = (await api(page, "GET", `/api/w/${WS}/team-styles`)).body.styles;
  alfaId = lista.find((x) => x.name === "Cliente Alfa").id;
  nEstilos = lista.length;
  return lista;
}

/** Um desenho novo a cada janela: o que uma janela faz (Limpar, Aplicar) não vaza para a seguinte. */
async function novaCena(page) {
  const id = (await api(page, "POST", `/api/w/${WS}/scenes`, { title: "Arquitetura Alfa", elements })).body.id;
  await api(page, "PATCH", `/api/w/${WS}/scenes/${id}`, { styleId: alfaId });
  await api(page, "POST", `/api/w/${WS}/scenes/${id}/versions`, { label: "Versão de teste" });
  return id;
}

async function noEditor(page, id) {
  // O WebKit sem tela, com outras cargas na máquina, às vezes passa de 30 s: uma segunda tentativa, com mais prazo.
  for (const prazo of [45000, 90000]) {
    try {
      await page.goto(`${base}/w/${WS}/scene/${id}`);
      await page.getByRole("button", { name: "Caber na tela" }).waitFor({ timeout: prazo });
      break;
    } catch (e) {
      if (prazo === 90000) throw e;
    }
  }
  await page.waitForTimeout(900);
}

/** Abre um botão do cabeçalho; sem ele à vista (390 px), pelo item do Menu. */
async function abrir(page, botao, item) {
  const direto = page.getByRole("button", { name: botao, exact: true });
  if (await direto.first().isVisible().catch(() => false)) return direto.first().click();
  await page.getByRole("button", { name: "Menu" }).click();
  await page.getByRole("menuitem", { name: item ?? botao }).click();
}

const SUPERFICIES = [
  { n: "compartilhar", nome: "Compartilhar", janela: true, abrir: (p) => abrir(p, "Compartilhar") },
  { n: "historico", nome: "Histórico", janela: false, abrir: (p) => abrir(p, "Histórico", "Histórico de versões") },
  { n: "comentarios", nome: "Comentários", janela: false, abrir: (p) => abrir(p, "Comentários") },
  { n: "codigo", nome: "Código do diagrama", janela: false, abrir: (p) => abrir(p, "Código do diagrama") },
  { n: "apresentar", nome: "Apresentar", janela: false, abrir: (p) => abrir(p, "Apresentar") },
  { n: "slides", nome: "Slides", janela: false, abrir: (p) => abrir(p, "Slides") },
  { n: "biblioteca", nome: "Biblioteca", janela: false, abrir: (p) => p.getByRole("button", { name: "Biblioteca" }).click() },
  { n: "exportar", nome: "Exportar imagem", janela: true, abrir: async (p) => { await p.getByRole("button", { name: "Menu" }).click(); await p.getByRole("menuitem", { name: /Exportar imagem/ }).click(); } },
  { n: "outros", nome: "Outros formatos", janela: true, abrir: async (p) => { await p.getByRole("button", { name: "Menu" }).click(); await p.getByRole("menuitem", { name: /Outros formatos/ }).click(); } },
  { n: "ia", nome: "Gerar diagrama (IA)", janela: true, abrir: async (p) => { await p.getByRole("button", { name: "Menu" }).click(); await p.getByRole("menuitem", { name: /Texto para diagrama/ }).click(); } },
  { n: "atalhos", nome: "Atalhos de teclado", janela: true, abrir: async (p) => { await p.getByRole("button", { name: "Menu" }).click(); await p.getByRole("menuitem", { name: /Atalhos/ }).click(); } },
  { n: "limpar", nome: "Limpar o desenho", janela: true, abrir: async (p) => { await p.getByRole("button", { name: "Menu" }).click(); await p.getByRole("menuitem", { name: /Limpar o desenho/ }).click(); } },
  { n: "chamada", nome: "Chamada", janela: true, abrir: (p) => abrir(p, "Chamada", "Entrar na chamada") },
];

const raizDe = (s) => (s.janela ? "dialog[open]" : "aside:not([aria-label='Estilo do diagrama']):last-of-type");

async function elementosGuardados(page, id) {
  const r = await api(page, "GET", `/api/w/${WS}/scenes/${id}`);
  return JSON.stringify(r.body.scene.elements.map((e) => [e.id, e.x, e.y, e.isDeleted]));
}

for (const tema of TEMAS) {
  for (const largura of LARGURAS) {
    const tag = `${tagEng}-${tema}-${largura}`;
    const linhas = [];
    const row = (area, acao, visto) => {
      // A barra invertida se escapa antes da barra vertical, senão `\|` de dentro do texto desfaz o escape (CodeQL js/incomplete-sanitization).
      const cel = (v) => String(v).replace(/\\/g, "\\\\").replace(/\|/g, "\\|").replace(/\n/g, " ");
      linhas.push(`| ${cel(area)} | ${cel(acao)} | ${cel(visto)} |`);
      log(`[${tag}] ${area} · ${acao} → ${visto}`);
    };
    const aberto = await open(b, { width: largura, theme: tema });
    const { ctx } = aberto;
    let page = aberto.page;
    // A máquina das sessões é compartilhada e a carga passa de 10: prazos largos (o padrão de 30 s estourava até em chamada de API).
    ctx.setDefaultTimeout(90000);
    ctx.setDefaultNavigationTimeout(120000);
    const erros = [];
    const preparar = async (p) => {
      p.on("pageerror", (e) => erros.push(String(e).slice(0, 160)));
      p.on("dialog", (d) => d.dismiss().catch(() => undefined));
      await p.addInitScript(() => { window.__hostil = 0; });
    };
    await preparar(page);
    const lista = await estilos(page);
    let id = await novaCena(page);
    row("preparo", "dado de teste", `${lista.length} estilos (Padrão do Draw, Cliente Alfa e um de nome hostil); desenho com o estilo Cliente Alfa; uma versão nomeada`);

    // 1. cada janela e painel do editor: cada controle de dentro, como fecha, teclado.
    for (const s of SUPERFICIES.filter((x) => quer(x.n))) {
      try {
        id = await novaCena(page);
        await noEditor(page, id);
        const raiz = raizDe(s);
        try {
          await s.abrir(page);
          await page.locator(raiz).first().waitFor({ timeout: 4000 });
        } catch (e) {
          row("Editor", s.nome, `não abriu: ${String(e).slice(0, 80)}`);
          continue;
        }
        const total = await page.locator(raiz).first().locator(SEL).count();
        row("Editor", `${s.nome}: inventário dos controles de dentro`, `${total} controles`);
        // Espera o que o painel carrega (a lista de versões, por exemplo): a captura mostra o estado pronto, não "Carregando…".
      await page.waitForFunction(() => !/Carregando/.test(document.querySelector("dialog[open], aside:last-of-type")?.innerText ?? ""), null, { timeout: 15000 }).catch(() => undefined);
      await page.waitForTimeout(400);
      await shot(page, PR, `05-editor-${s.n}-${tema}-aberta${navTag}-${largura}`);
        let entrar = false;
      for (let i = 0; i < total; i++) {
          if (!(await page.locator(raiz).first().isVisible().catch(() => false))) {
            await noEditor(page, id);
            await s.abrir(page).catch(() => undefined);
          }
          const rz = page.locator(raiz).first();
          const c = rz.locator(SEL).nth(i);
          if (!(await c.isVisible().catch(() => false))) continue;
          const nome = await rotulo(c);
          const tipo = await c.evaluate((e) => (e.tagName === "INPUT" ? `input:${e.type}` : e.tagName.toLowerCase()));
          if (/^Fechar/i.test(nome) || nome === "Cancelar") continue; // a seção "como fecha" os exercita
          const antes = await estado(page, raiz);
          let extra = "";
          try {
            if (s.n === "chamada" && /^Entrar na chamada/.test(nome)) {
            // Entrar de fato muda o estado da conexão do usuário de teste: fica para o fim da janela (abaixo). No WebKit
            // sem tela a página cai ao clicar ("Page crashed", medido numa rodada anterior; a causa não foi investigada).
            entrar = true;
            continue;
          }
          if (await c.isDisabled()) {
              row("Editor", `${s.nome}: ${nome} (${tipo})`, "desligado neste estado");
              continue;
            }
            if (tipo === "a") {
              extra = `link para ${await c.getAttribute("href")} (alvo ${(await c.getAttribute("target")) ?? "mesma aba"}); não foi aberto`;
            } else if (tipo === "input:file") {
              extra = "seletor de arquivo; não escolhido";
            } else if (tipo === "input:text" || tipo === "input:password" || tipo === "input:search" || tipo === "textarea" || tipo === "input:number") {
              await c.fill(tipo === "input:number" ? "3" : "texto de teste");
              extra = `preenchido com “${await c.inputValue()}”`;
            } else if (tipo === "select") {
              const ops = await c.locator("option").allTextContents();
              for (const o of ops) await c.selectOption({ label: o });
              extra = `opções: ${ops.join(", ")}`;
            } else if (tipo.startsWith("input:")) {
              await c.click();
            } else {
              await c.click({ timeout: 2500 });
            }
          } catch (e) {
            extra = `não clicou: ${String(e).split("\n")[0].slice(0, 80)}`;
          }
          await page.waitForTimeout(350);
          row("Editor", `${s.nome}: ${nome} (${tipo})`, diferenca(antes, await estado(page, raiz), extra));
          if (await page.locator("dialog[open]").count() > (s.janela ? 1 : 0) || (await estado(page, raiz)).raiz === null) {
            await page.keyboard.press("Escape");
          }
        }
  
        // como a janela fecha
        await noEditor(page, id);
        await s.abrir(page).catch(() => undefined);
        const fecha = [];
        const aberta = async () => (s.janela ? (await page.locator("dialog[open]").count()) > 0 : await page.locator(raiz).first().isVisible().catch(() => false));
        const esperar = () => page.locator(s.janela ? "dialog[open]" : raiz).first().waitFor({ timeout: 8000 }).catch(() => undefined);
        const reabre = async () => { if (!(await aberta())) { await noEditor(page, id); await s.abrir(page).catch(() => undefined); } await esperar(); };
        await esperar();
        const x = page.locator(s.janela ? "dialog[open]" : raiz).first().getByRole("button", { name: /^Fechar/ }).first();
        if (await x.isVisible().catch(() => false)) { await x.click(); await page.waitForTimeout(250); fecha.push(`Fechar (X): ${(await aberta()) ? "NÃO fecha" : "fecha"}`); await reabre(); } else fecha.push("Fechar (X): não há");
        const cancel = page.locator("dialog[open]").getByRole("button", { name: "Cancelar" });
        if (s.janela && (await cancel.count())) { await cancel.first().click(); await page.waitForTimeout(250); fecha.push(`Cancelar: ${(await aberta()) ? "NÃO fecha" : "fecha"}`); await reabre(); } else fecha.push("Cancelar: a janela não tem esse botão");
        await page.keyboard.press("Escape"); await page.waitForTimeout(250); fecha.push(`Esc: ${(await aberta()) ? "NÃO fecha" : "fecha"}`); await reabre();
        if (s.janela) { await page.mouse.click(2, 2); await page.waitForTimeout(250); fecha.push(`clique fora: ${(await aberta()) ? "NÃO fecha" : "fecha"}`); await reabre(); }
        row("Editor", `${s.nome}: como fecha`, fecha.join("; "));
  
        // teclado com a janela aberta
        if (s.janela) {
          await reabre();
          expect(await aberta(), `${tag} ${s.nome} aberta para o teste de teclado`);
          await esperarSalvo(page);
          const g0 = await elementosGuardados(page, id);
          const teclas = ["Delete", "Backspace", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Control+a", "Tab", "Shift+Tab"];
          const dentro = [];
          for (const t of teclas) {
            await page.keyboard.press(t);
            dentro.push(`${t}→${await page.evaluate(() => (document.activeElement?.closest("dialog") ? "dentro" : `FORA (foco em ${document.activeElement?.tagName ?? "nada"})`))}`);
          }
          await esperarSalvo(page);
          const g1 = await elementosGuardados(page, id);
          const tela = await aberta();
          await page.keyboard.press("Escape");
          await page.waitForTimeout(300);
          row("Teclado (editor)", `${s.nome} aberta: Delete, Backspace, setas, Ctrl+A, Tab, Esc`, `${dentro.join(", ")}; desenho guardado igual: ${g0 === g1}; janela aberta antes do Esc: ${tela}`);
          expect(g0 === g1, `${tag} ${s.nome}: teclado não mexeu no desenho`);
        }
        if (entrar) {
          if (engine === "webkit") {
            row("Editor", `${s.nome}: Entrar na chamada (button)`, "não clicado no WebKit sem tela: a página caiu ao clicar numa rodada anterior (\"Page crashed\"); a causa não foi investigada; o clique está exercitado no Chromium");
          } else {
            await reabre();
            const antes = await estado(page, "dialog[open]");
            await page.locator("dialog[open]").getByRole("button", { name: "Entrar na chamada" }).click();
            await page.waitForTimeout(1500);
            row("Editor", `${s.nome}: Entrar na chamada (button)`, diferenca(antes, await estado(page, "dialog[open]"), `botões do cabeçalho com “chamada” no nome: ${await page.getByRole("button", { name: /chamada/i }).evaluateAll((l) => l.map((e) => e.getAttribute("aria-label") ?? e.textContent.trim()).join(", "))}`));
            await shot(page, PR, `05-editor-chamada-${tema}-depois-de-entrar${navTag}-${largura}`);
          }
        }
      } catch (e) {
        row("Editor", `${s.nome}: não concluiu`, String(e).split("\n")[0].slice(0, 160));
        if (/crashed/i.test(String(e))) {
          // A página do WebKit sem tela caiu: uma página nova segue com as janelas que faltam.
          page = await ctx.newPage();
          await preparar(page);
        }
        expect(false, `${tag} ${s.nome} concluiu: ${String(e).split("\n")[0].slice(0, 100)}`);
      }
    }

    // 2. nome hostil no painel de estilo do editor (o painel só existe com um diagrama feito por código)
    if (quer("hostil")) {
      id = await novaCena(page);
      await noEditor(page, id);
      await abrir(page, "Código do diagrama");
      await page.locator("textarea").first().fill(CODE);
      await page.getByRole("button", { name: "Aplicar" }).click();
      await page.waitForTimeout(1500);
      const toggle = page.getByRole("button", { name: "Estilo do diagrama" });
      if (!(await page.getByRole("radiogroup", { name: "Estilo do time" }).isVisible().catch(() => false))) await toggle.first().click().catch(() => undefined);
      await page.waitForTimeout(600);
      const r = await page.evaluate(() => ({ exec: window.__hostil, imgs: document.querySelectorAll("img[src='x'],img[onerror]").length, scripts: [...document.querySelectorAll("script")].filter((s) => s.textContent.includes("__hostil")).length, texto: [...document.querySelectorAll("[role=radiogroup] *")].some((e) => e.children.length === 0 && (e.textContent ?? "").includes("<img src=x")), lista: document.querySelectorAll("[role=radiogroup][aria-label='Estilo do time'] [role=radio], [role=radiogroup][aria-label='Estilo do time'] button").length }));
      row("Editor", "Painel Estilo do diagrama: lista de estilos com nome hostil", `${r.lista} estilos na lista; script executou: ${r.exec ? "SIM" : "não"}; <img> hostil no DOM: ${r.imgs}; <script> hostil no DOM: ${r.scripts}; o nome aparece como texto: ${r.texto}`);
      expect(!r.exec && r.imgs === 0 && r.scripts === 0 && r.texto && r.lista === nEstilos, `${tag} nome hostil no editor é só texto e a lista tem os ${nEstilos} estilos (${r.lista})`);
      await shot(page, PR, `05-editor-estilo-hostil-${tema}${navTag}-${largura}`);
    }

    // 3. Configurações: Sair e Excluir o workspace, num workspace descartável
    if (quer("config") && tema === "claro") {
      const slug = `desc${Date.now().toString(36)}${largura}`;
      const c = await api(page, "POST", "/api/workspaces", { name: `Descartável ${largura}`, slug });
      row("Configurações", "preparo", `workspace descartável /w/${slug} criado pela API (status ${c.status}); o de teste principal não é tocado`);
      await page.goto(`${base}/w/${slug}/configuracoes`);
      await page.getByRole("heading", { name: "Excluir o workspace" }).waitFor();
      await shot(page, PR, `configuracoes-descartavel-${tema}${navTag}-${largura}`);
      // Sair: único dono → o servidor recusa ou a janela avisa
      await page.getByRole("button", { name: /Sair do workspace/ }).first().click();
      await page.locator("dialog[open]").waitFor();
      const texto = (await page.locator("dialog[open]").innerText()).replace(/\s+/g, " ").slice(0, 200);
      const conf = page.locator("dialog[open]").getByRole("button", { name: "Sair do workspace" });
      await conf.click();
      await page.waitForTimeout(800);
      const depois = await estado(page, "dialog[open]");
      const me1 = (await api(page, "GET", "/api/me")).body;
      const seguiu = me1.workspaces.some((x) => x.slug === slug && x.status === "active");
      row("Configurações", "Sair do workspace → confirmar (único dono)", `janela: “${texto}”; depois de confirmar: endereço ${depois.url}, janela “${depois.dlg}”, aviso “${depois.avisos}”; o workspace segue ativo para o usuário (a saída foi recusada): ${seguiu}`);
      // Excluir: digitar o endereço, confirmar
      if (!page.url().includes(slug)) await page.goto(`${base}/w/${slug}/configuracoes`);
      await page.getByRole("button", { name: /Excluir o workspace…/ }).click();
      const dlg = page.locator("dialog[open]");
      await dlg.waitFor();
      const confirma = dlg.getByRole("button", { name: "Excluir o workspace" });
      const antesDigitar = await confirma.isDisabled();
      await dlg.locator("input").first().fill("errado");
      const errado = await confirma.isDisabled();
      await dlg.locator("input").first().fill(slug);
      const certo = await confirma.isDisabled();
      await shot(page, PR, `configuracoes-excluir-workspace-digitado-${tema}${navTag}-${largura}`);
      await confirma.click();
      await page.waitForTimeout(1200);
      const me2 = (await api(page, "GET", "/api/me")).body;
      const ativo = me2.workspaces.some((x) => x.slug === slug && x.status === "active");
      const apagando = me2.deleting.find((x) => x.slug === slug);
      row("Configurações", "Excluir o workspace → digitar o endereço → confirmar", `confirmar desligado: sem digitar ${antesDigitar}, endereço errado ${errado}, endereço certo ${certo}; depois: endereço ${new URL(page.url()).pathname}, no servidor: ativo ${ativo}, em exclusão ${apagando ? `sim (guardado até ${apagando.keepUntil.slice(0, 10)})` : "não"}`);
      expect(antesDigitar && errado && !certo, `${tag} Excluir o workspace só liga com o endereço certo`);
      expect(!ativo && !!apagando, `${tag} confirmar tira o workspace dos ativos e o põe em exclusão`);
      expect(seguiu, `${tag} Sair do único dono é recusado`);
    }

    expect(erros.length === 0, `${tag} sem erro de script na página (${erros.join(" / ") || "nenhum"})`);
    row("geral", "erros de script na página (pageerror)", erros.length ? erros.join(" / ") : "nenhum");
    const dir = join(shots, `pr-${PR}`);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, `acoes-janelas-${tag}.md`), `# Janelas e painéis: ${tagEng}, tema ${tema}, ${largura} px\n\n| Área | Ação | O que se viu |\n|---|---|---|\n${linhas.join("\n")}\n`);
    await ctx.close();
  }
}
await b.close();
log(falhas ? `\n${falhas} falha(s)` : "\ntudo ok");
