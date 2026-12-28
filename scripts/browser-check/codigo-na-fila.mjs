// #414, critério 4: o código do modelo fica na fila até o painel de código tratá-lo. A prova no navegador, contra o app local:
//  1. o caso real de menos de 100 ms, sem esticar o `setTimeout`: o script clica em "Voltar aos desenhos" no instante em que o
//     painel de código aparece (um observador de DOM, na mesma tarefa), confere que o timer de 100 ms foi limpo antes de disparar
//     e que o desenho reaberto traz o código desenhado;
//  2. o teclado com a janela aberta: "Novo desenho" (Delete, Backspace, setas, Tab, Esc) e o painel de código no editor, com o
//     desenho todo selecionado e o foco em cada controle do painel: o desenho salvo não muda;
//  3. as larguras de 768 a 1100 px (e 1023 e 1024, a borda do botão da barra) com o painel aberto e fechado;
//  4. os botões e links da janela "Novo desenho" e do painel de código.
// Uso: PLAYWRIGHT_CORE=… DRAW_URL=… [BROWSER=firefox|chromium|webkit] [PLAYWRIGHT_EXECUTABLE=…] [DRAW_PR=n] [DRAW_SHOTS=pasta] node codigo-na-fila.mjs
//  - DRAW_URL: app local em DRAW_AUTH_MODE=dev. Dados de teste só: o repositório é público.
//  - PLAYWRIGHT_EXECUTABLE: o executável do navegador, quando o do Playwright não abre (o WebKit sem as bibliotecas do sistema).
//  - DRAW_FASE=antes: o mesmo roteiro contra um app da `main`; os casos que a correção resolve falham (é o esperado) e as capturas levam `antes`.
//  - DRAW_SO=1,2,3,4: só essas seções.
import { mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";

const pw = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE ?? "playwright-core");
const eng = process.env.BROWSER ?? "firefox";
const scheme = "http"; // só a máquina local
const base = process.env.DRAW_URL ?? `${scheme}://127.0.0.1:8099`;
const FASE = process.env.DRAW_FASE ?? "depois";
const PR = process.env.DRAW_PR ?? "0";
const so = (process.env.DRAW_SO ?? "1,2,3,4").split(",");
const dir = join(process.env.DRAW_SHOTS ?? "docs/design/capturas", `pr-${PR}`);
let falhas = 0;
const confere = (ok, t, extra = "") => { if (!ok) falhas++; console.log(`${ok ? "ok" : "FALHA"}: ${t}${extra ? ` (${extra})` : ""}`); };
const nota = (t) => console.log(`visto: ${t}`);

const b = await pw[eng].launch(process.env.PLAYWRIGHT_EXECUTABLE ? { executablePath: process.env.PLAYWRIGHT_EXECUTABLE } : {});
console.log(`== ${eng} ${b.version()} (${FASE})`);

const CODE = "flowchart LR\n  A[Cliente] --> B[API]\n  B --> C[Banco]";
const NOMES = ["Cliente", "API", "Banco"];

/** Marca os timers de 100 ms (o do painel de código) e arma o clique em "Voltar aos desenhos" para o instante em que o painel aparece. */
const gancho = () => {
  const t = { timers: [], mark: null, clicked: null, path: null };
  window.__t = t;
  const st = window.setTimeout.bind(window);
  const ct = window.clearTimeout.bind(window);
  window.setTimeout = (fn, d, ...a) => {
    if (d !== 100) return st(fn, d, ...a);
    const rec = { at: performance.now(), cleared: null, fired: null, id: null };
    t.timers.push(rec);
    rec.id = st(() => { rec.fired = performance.now(); fn(...a); }, d);
    return rec.id;
  };
  window.clearTimeout = (id) => {
    const r = t.timers.find((x) => x.id === id);
    if (r && r.fired === null && r.cleared === null) r.cleared = performance.now();
    return ct(id);
  };
  window.__arma = () => {
    const mo = new MutationObserver(() => {
      const ta = document.querySelector('textarea[aria-label="Código do diagrama"]');
      const voltar = document.querySelector('button[aria-label="Voltar aos desenhos"]');
      if (location.pathname.includes("/scene/") && ta && voltar) {
        mo.disconnect();
        t.mark = performance.now();
        t.path = location.pathname;
        voltar.click();
        t.clicked = performance.now();
      }
    });
    mo.observe(document.documentElement, { childList: true, subtree: true });
  };
};

const open = async ({ width = 1280, height, theme = "claro", comGancho = false } = {}) => {
  const ctx = await b.newContext({ viewport: { width, height: height ?? (width < 500 ? 844 : 800) }, colorScheme: theme === "escuro" ? "dark" : "light" });
  await ctx.addInitScript((t) => localStorage.setItem("oute-draw-theme", t), theme === "escuro" ? "dark" : "light");
  if (comGancho) await ctx.addInitScript(gancho);
  const page = await ctx.newPage();
  page.on("pageerror", (e) => console.log("    erro na página:", e.message.slice(0, 160)));
  return { ctx, page };
};
const shot = async (page, name) => { mkdirSync(dir, { recursive: true }); await page.screenshot({ path: join(dir, `${name}.png`) }); };
const idDe = (page) => page.url().split("/scene/")[1]?.split(/[/?#]/)[0];
const cena = async (ctx, id) => {
  const j = await (await ctx.request.get(`${base}/api/scenes/${id}`)).json();
  return (j.scene?.elements ?? j.elements ?? []).filter((e) => !e.isDeleted);
};
const lista = async (ctx) => JSON.stringify((await (await ctx.request.get(`${base}/api/scenes`)).json()).map((s) => [s.id, s.title, s.version]).sort());
const textos = (els) => els.filter((e) => e.type === "text").map((e) => e.text);
const forma = (els) => els.map((e) => `${e.type}@${Math.round(e.x)},${Math.round(e.y)}`).join(" ");
/** Espera o desenho salvo (o editor salva depois de uns segundos) até `ok(els)` ou o prazo. */
const salvo = async (ctx, id, ok, ms = 12000) => {
  const fim = Date.now() + ms;
  let els = [];
  while (Date.now() < fim) { els = await cena(ctx, id); if (ok(els)) return els; await new Promise((r) => setTimeout(r, 400)); }
  return els;
};
const assenta = async (page, ctx, id) => { await page.waitForTimeout(3000); return cena(ctx, id); };

const abreDialogo = async (page) => {
  await page.goto(`${base}/`);
  await page.getByRole("button", { name: "Novo desenho" }).first().click();
  await page.locator("dialog[open]").waitFor();
};
const colar = async (page, code) => {
  await page.getByRole("button", { name: /Colar código/ }).click();
  await page.locator("dialog[open] textarea").fill(code);
};
const painelCodigo = (page) => page.locator('textarea[aria-label="Código do diagrama"]');
/** Abre o painel de código pelo botão da barra (a partir de 1024 px) ou, abaixo disso, pelo Menu. */
const abrePainel = async (page) => {
  if (await painelCodigo(page).isVisible().catch(() => false)) return;
  const barra = page.getByRole("button", { name: "Código do diagrama" });
  if (await barra.isVisible().catch(() => false)) await barra.click();
  else { await page.getByRole("button", { name: "Menu" }).click(); await page.getByRole("menuitem", { name: "Código do diagrama" }).click(); }
  await painelCodigo(page).waitFor();
};
const fechaPainel = async (page) => { await page.getByRole("button", { name: "Fechar painel" }).click(); await painelCodigo(page).waitFor({ state: "detached" }); };
/** Cria um desenho pelo "Colar código" e devolve o id, com o editor aberto e o código já desenhado. */
const desenhoPeloCodigo = async (page, ctx, code = CODE) => {
  await abreDialogo(page);
  await colar(page, code);
  await page.getByRole("button", { name: "Desenhar", exact: true }).click();
  await page.locator("canvas").first().waitFor();
  const id = idDe(page) ?? await page.waitForURL(/\/scene\//).then(() => idDe(page));
  await salvo(ctx, id, (e) => textos(e).length >= 3);
  return id;
};
/** O mesmo desenho, copiado para uma cena nova (para cada caso começar do mesmo ponto). */
const copia = async (ctx, els, title) => (await (await ctx.request.post(`${base}/api/scenes`, { data: { title, elements: els } })).json()).id;
const secao = async (n, corpo) => {
  if (!so.includes(String(n))) return;
  try { await corpo(); } catch (e) { falhas++; console.log(`FALHA: a seção ${n} parou: ${String(e.message).split("\n")[0].slice(0, 200)}`); }
};

// ---------------------------------------------------------------------------------------------------------------------
// 1. Fechar nos primeiros 100 ms: sem esticar o setTimeout.
await secao(1, async () => {
  console.log("-- 1. fechar o editor antes dos 100 ms do painel");
  for (const width of [1280, 390]) {
    const { ctx, page } = await open({ width, comGancho: true });
    await abreDialogo(page);
    await colar(page, CODE);
    await page.evaluate(() => window.__arma());
    await page.getByRole("button", { name: "Desenhar", exact: true }).click();
    await page.waitForFunction(() => window.__t.clicked !== null, null, { timeout: 15000 });
    await page.waitForURL((u) => !u.pathname.includes("/scene/"));
    const t = await page.evaluate(() => window.__t);
    const timer = t.timers.find((x) => x.at >= t.mark - 50 && x.at <= t.mark + 50);
    const vida = timer && timer.cleared !== null ? timer.cleared - timer.at : null;
    confere(!!timer && timer.fired === null && vida !== null && vida < 100, `${width} px: o timer de 100 ms do painel foi limpo antes de disparar (o código não foi desenhado)`, timer ? `criado e limpo em ${vida === null ? "—" : vida.toFixed(1)} ms; clique ${((t.clicked - t.mark)).toFixed(1)} ms depois de o painel aparecer` : "sem timer");
    await page.waitForTimeout(600);
    const id = t.path.split("/scene/")[1];
    await page.goBack();
    await page.locator("canvas").first().waitFor();
    const els = await salvo(ctx, id, (e) => textos(e).length >= 3);
    confere(NOMES.every((n) => textos(els).includes(n)) && els.filter((e) => e.type === "arrow").length === 2, `${width} px: reabrir o desenho o mostra desenhado (Cliente, API, Banco e 2 setas)`, `${textos(els).join(",") || "vazio"}; ${els.length} elementos`);
    await page.waitForTimeout(1200);
    await shot(page, `05-editor-codigo-reaberto-${eng}-${FASE}-${width}`);
    // Sair e voltar de novo: o código já tratado não é desenhado outra vez.
    await page.getByRole("button", { name: "Voltar aos desenhos" }).click();
    await page.waitForURL((u) => !u.pathname.includes("/scene/"));
    await page.goBack();
    await page.locator("canvas").first().waitFor();
    await page.waitForTimeout(3500);
    const de_novo = await cena(ctx, id);
    confere(de_novo.length === els.length, `${width} px: sair e voltar de novo não desenha o código outra vez`, `${els.length} e ${de_novo.length} elementos`);
    await ctx.close();
  }
});

// ---------------------------------------------------------------------------------------------------------------------
// 2. Teclado com a janela aberta.
const TECLAS = ["Delete", "Backspace", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Tab", "Shift+Tab", "Escape"];
await secao(2, async () => {
  console.log("-- 2. teclado com a janela aberta");
  {
    // "Novo desenho": o que há atrás é a lista de desenhos.
    const { ctx, page } = await open();
    await abreDialogo(page);
    const antes = await lista(ctx);
    const cartoes = await page.locator("main button, main a").count();
    for (const k of TECLAS.slice(0, 7)) { await page.keyboard.press(k); await page.waitForTimeout(80); }
    for (const k of ["Tab", "Tab", "Shift+Tab"]) await page.keyboard.press(k);
    const dentro = await page.evaluate(() => !!document.activeElement?.closest("dialog[open]"));
    confere(await page.locator("dialog[open]").count() === 1 && dentro, "Novo desenho: Delete, Backspace, setas e Tab não fecham a janela e o foco fica dentro dela");
    confere(await lista(ctx) === antes, "Novo desenho: a lista de desenhos atrás não muda (mesmos ids, títulos e versões)");
    confere(await page.locator("main button, main a").count() === cartoes, "Novo desenho: a página atrás tem os mesmos botões e links", `${cartoes}`);
    // Com o campo do código no foco: as teclas editam o texto, nada mais.
    await page.getByRole("button", { name: /Colar código/ }).click();
    await page.locator("dialog[open] textarea").focus();
    for (const k of ["Delete", "Backspace", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"]) await page.keyboard.press(k);
    confere(await lista(ctx) === antes && await page.locator("dialog[open]").count() === 1, "Novo desenho, com o campo do código no foco: as mesmas teclas não mudam a lista nem fecham a janela");
    await page.keyboard.press("Escape");
    await page.locator("dialog[open]").waitFor({ state: "detached" });
    confere(await lista(ctx) === antes, "Novo desenho: Esc fecha a janela e a lista segue igual");
    await ctx.close();
  }
  {
    // O painel de código no editor, com o desenho todo selecionado.
    const { ctx, page } = await open();
    const id0 = await desenhoPeloCodigo(page, ctx);
    const origem = await cena(ctx, id0);
    await page.close();
    const alvos = [
      ["campo do código", (p) => painelCodigo(p), TECLAS],
      ["botão Aplicar", (p) => p.getByRole("button", { name: "Aplicar" }), TECLAS],
      ["botão Fechar painel", (p) => p.getByRole("button", { name: "Fechar painel" }), TECLAS],
      ["lista Direção", (p) => p.locator("select").first(), ["Delete", "Backspace", "Tab", "Shift+Tab", "Escape"]],
    ];
    for (const [nome, achar, teclas] of alvos) {
      const falharam = [];
      for (const k of teclas) {
        const page2 = await ctx.newPage();
        const id = await copia(ctx, origem, `teclado ${nome} ${k}`);
        await page2.goto(`${base}/scene/${id}`);
        await page2.locator("canvas").first().waitFor();
        await page2.waitForTimeout(1500);
        await abrePainel(page2);
        const ref = forma(await cena(ctx, id));
        await page2.mouse.click(640, 700);
        await page2.keyboard.press("Control+KeyA");
        await achar(page2).focus();
        await page2.keyboard.press(k);
        await page2.waitForTimeout(3300);
        const depois = forma(await cena(ctx, id));
        if (depois !== ref) falharam.push(`${k} → ${depois ? depois.split(" ").length : 0} de ${ref.split(" ").length} elementos${depois ? ", movidos" : ", apagados"}`);
        await page2.close();
      }
      confere(falharam.length === 0, `painel de código, foco no ${nome}: ${teclas.join(", ")} deixam o desenho como estava`, falharam.join("; "));
    }
    await ctx.close();
  }
});

// ---------------------------------------------------------------------------------------------------------------------
// 3. Larguras de 768 a 1100 px com o painel aberto e fechado.
await secao(3, async () => {
  console.log("-- 3. larguras entre 768 e 1100 px");
  const { ctx, page: p0 } = await open();
  const id = await desenhoPeloCodigo(p0, ctx);
  await p0.close();
  const medir = () => {
    const vw = innerWidth, vh = innerHeight;
    const visiveis = [...document.querySelectorAll("button, select, textarea, a")].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== "hidden"; });
    const fora = visiveis.filter((e) => { const r = e.getBoundingClientRect(); return r.left < -0.5 || r.right > vw + 0.5; }).map((e) => (e.getAttribute("aria-label") || e.textContent.trim()).slice(0, 24));
    const coberto = [...document.querySelectorAll('[data-panel] button, [data-panel] select, [data-panel] textarea')].filter((e) => {
      const r = e.getBoundingClientRect();
      if (r.width === 0 || r.bottom > vh || r.top < 0) return false;
      const topo = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return !(topo === e || e.contains(topo));
    }).map((e) => (e.getAttribute("aria-label") || e.textContent.trim()).slice(0, 24));
    const rolagem = document.documentElement.scrollWidth - vw;
    const painel = document.querySelector("[data-panel]")?.getBoundingClientRect();
    return { fora, coberto, rolagem, painel: painel ? [Math.round(painel.left), Math.round(painel.right), Math.round(painel.top), Math.round(painel.bottom)] : null, vw, vh };
  };
  for (const width of [768, 900, 1023, 1024, 1100]) {
    for (const estado of ["aberto", "fechado"]) {
      const page = await ctx.newPage();
      await page.setViewportSize({ width, height: 800 });
      await page.goto(`${base}/scene/${id}`);
      await page.locator("canvas").first().waitFor();
      await page.waitForTimeout(1500);
      if (estado === "aberto") await abrePainel(page);
      else if (await painelCodigo(page).isVisible().catch(() => false)) await fechaPainel(page);
      await page.waitForTimeout(500);
      const m = await page.evaluate(medir);
      const noBotao = await page.getByRole("button", { name: "Código do diagrama" }).isVisible().catch(() => false);
      confere(m.fora.length === 0 && m.coberto.length === 0 && m.rolagem <= 0, `${width} px, painel ${estado}: nenhum botão sai da largura, nada do painel fica coberto, sem rolagem lateral`, `fora: ${m.fora.join(",") || "—"}; cobertos: ${m.coberto.join(",") || "—"}; sobra ${m.rolagem}px; painel x ${m.painel ? m.painel.slice(0, 2).join("–") : "—"}; botão "Código do diagrama" na barra: ${noBotao ? "sim" : "não (abre pelo Menu)"}`);
      if ([768, 1100].includes(width)) await shot(page, `05-editor-codigo-${estado}-${eng}-${FASE}-${width}`);
      await page.close();
    }
  }
  await ctx.close();
});

// ---------------------------------------------------------------------------------------------------------------------
// 4. Os botões e links da janela "Novo desenho" e do painel de código.
await secao(4, async () => {
  console.log("-- 4. botões e links");
  const { ctx, page } = await open();
  await abreDialogo(page);
  const nomes = await page.locator("dialog[open] button").evaluateAll((els) => els.map((e) => (e.getAttribute("aria-label") || e.firstElementChild?.textContent || e.textContent).trim()));
  confere(["Em branco", "Descrever para a IA", "Colar código", "Arquitetura", "Fluxo", "Sequência", "Modelo de dados", "Roadmap", "Retro", "Cancelar", "Fechar"].every((n) => nomes.some((x) => x.startsWith(n))), "Novo desenho: os 11 botões esperados estão na janela", nomes.map((n) => n.slice(0, 18)).join(" | "));
  confere(await page.locator("dialog[open] a").count() === 0, "Novo desenho: a janela não tem link");
  const ia = page.getByRole("button", { name: /Descrever para a IA/ });
  const iaLigada = !(await ia.isDisabled());
  nota(`"Descrever para a IA": ${iaLigada ? "ligado" : "desligado"} neste servidor; dica "${(await ia.locator("span").last().textContent()).slice(0, 70)}"`);
  const colarBtn = page.getByRole("button", { name: /Colar código/ });
  await colarBtn.click();
  confere(await colarBtn.getAttribute("aria-expanded") === "true" && await page.locator("dialog[open] textarea").count() === 1, `"Colar código" abre o campo (aria-expanded=true)`);
  await colarBtn.click();
  confere(await colarBtn.getAttribute("aria-expanded") === "false" && await page.locator("dialog[open] textarea").count() === 0, `"Colar código" de novo fecha o campo`);
  await shot(page, `01-home-novo-desenho-${eng}-${FASE}-1280`);

  // Código com erro: a janela mostra o erro e nada é criado.
  const antes = await lista(ctx);
  await colar(page, "A > ");
  await page.getByRole("button", { name: "Desenhar", exact: true }).click();
  await page.locator("dialog[open] [role=alert]").waitFor();
  confere(await lista(ctx) === antes && await page.locator("dialog[open]").count() === 1, `"Desenhar" com código errado mostra o erro na janela e não cria desenho`, (await page.locator("dialog[open] [role=alert]").textContent()).trim().slice(0, 60));

  // As formas de fechar: botão, Esc e clique fora.
  const fecha = async (nome, agir, deveFechar = true) => {
    await agir();
    const fechou = await page.locator("dialog[open]").waitFor({ state: "detached", timeout: 2500 }).then(() => true, () => false);
    if (deveFechar) confere(fechou, `fecha por ${nome}`, fechou ? "" : "a janela continua aberta");
    else confere(!fechou, `${nome} não fecha a janela (nunca fechou: ela não usa \`closeOnBackdrop\`; guarda o código colado)`);
    await abreDialogo(page);
  };
  await fecha(`botão "Fechar"`, () => page.locator("dialog[open]").getByRole("button", { name: "Fechar", exact: true }).click());
  await fecha(`botão "Cancelar"`, () => page.locator("dialog[open]").getByRole("button", { name: "Cancelar", exact: true }).click());
  await fecha("Esc", () => page.keyboard.press("Escape"));
  await fecha("clique fora", () => page.mouse.click(8, 400), false);
  confere(await lista(ctx) === antes, "as formas de fechar (e o clique fora) não criam desenho");

  // "Em branco".
  await page.getByRole("button", { name: /Em branco/ }).click();
  await page.locator("canvas").first().waitFor();
  const idBranco = idDe(page);
  await page.waitForTimeout(1500);
  confere(await page.getByText("Comece seu desenho").first().isVisible().catch(() => false) || (await cena(ctx, idBranco)).length === 0, `"Em branco" abre o editor com o papel vazio`);
  await shot(page, `05-editor-em-branco-${eng}-${FASE}-1280`);

  // "Descrever para a IA": o mesmo papel vazio, com o diálogo de IA do editor para quem tem IA.
  if (iaLigada) {
    await abreDialogo(page);
    await ia.click();
    await page.locator("canvas").first().waitFor();
    await page.waitForTimeout(1500);
    const idIa = idDe(page);
    const abriuDialogo = await page.locator("dialog[open]").count();
    confere(!!idIa && idIa !== idBranco && (await cena(ctx, idIa)).length === 0, `"Descrever para a IA" abre o editor com um papel vazio`, `diálogo de IA aberto no editor: ${abriuDialogo ? "sim" : "não"}`);
  }

  // Os seis modelos.
  for (const nome of ["Arquitetura", "Fluxo", "Sequência", "Modelo de dados", "Roadmap", "Retro"]) {
    await abreDialogo(page);
    // O nome exato do cartão: "Fluxo" não pode pegar o "Fluxograma".
    await page.locator("dialog[open] [role=group][aria-label=Modelos] button").filter({ has: page.getByText(nome, { exact: true }) }).click();
    await page.getByRole("button", { name: "Criar desenho" }).click(); // #418: modelo primeiro, estilo depois
    await page.locator("canvas").first().waitFor();
    const id = idDe(page) ?? await page.waitForURL(/\/scene\//).then(() => idDe(page));
    const els = await salvo(ctx, id, (e) => e.length > 0, 8000);
    const titulo = (JSON.parse(await lista(ctx)).find((r) => r[0] === id) ?? [])[1];
    confere(els.length > 0 && titulo === nome && (await painelCodigo(page).count() === 1) === ["Arquitetura", "Fluxo", "Sequência"].includes(nome), `modelo "${nome}": cria o desenho com o título e os elementos do modelo; o painel de código abre nos modelos por código (Arquitetura, Fluxo e Sequência)`, `${els.length} elementos; título "${titulo}"`);
  }

  // O painel de código.
  const id = await desenhoPeloCodigo(page, ctx);
  await page.waitForTimeout(800);
  confere(await painelCodigo(page).isVisible() && (await painelCodigo(page).inputValue()).includes("Cliente"), "painel de código: aberto pelo código colado, com o texto do desenho");
  const pedir = page.getByRole("button", { name: "Pedir à IA" });
  if (iaLigada) {
    await pedir.click();
    await page.locator("dialog[open]").waitFor({ timeout: 4000 }).catch(() => undefined);
    const abriu = await page.locator("dialog[open]").count();
    await page.keyboard.press("Escape");
    await page.locator("dialog[open]").waitFor({ state: "detached", timeout: 3000 }).catch(() => undefined);
    confere(abriu === 1 && await page.locator("dialog[open]").count() === 0 && await painelCodigo(page).isVisible(), `painel de código: "Pedir à IA" abre o diálogo de IA, Esc o fecha e o painel segue aberto`);
  } else confere(await pedir.count() === 0, `painel de código: "Pedir à IA" não aparece sem IA no servidor`);
  await page.locator("select").first().selectOption({ label: "Para baixo" });
  await page.waitForTimeout(800);
  confere((await painelCodigo(page).inputValue()).includes("direcao: baixo"), `painel de código: "Direção" troca o código para baixo e redesenha`);
  const aposDirecao = await salvo(ctx, id, (e) => new Set(e.filter((x) => x.type === "rectangle").map((x) => Math.round(x.x))).size === 1);
  confere(new Set(aposDirecao.filter((x) => x.type === "rectangle").map((x) => Math.round(x.x))).size === 1, `painel de código: com a direção para baixo, os três nós ficam na mesma coluna`);
  const edita = async (extra) => { await painelCodigo(page).fill(`${await painelCodigo(page).inputValue()}\n${extra}`); };
  await edita('D "Fila"\nC > D');
  await page.getByRole("button", { name: "Aplicar" }).click();
  confere((await salvo(ctx, id, (e) => textos(e).includes("Fila"))).some((e) => e.text === "Fila"), `painel de código: "Aplicar" desenha o nó novo (Fila)`);
  await edita('E "Cache"\nA > E');
  await painelCodigo(page).press("Control+Enter");
  confere((await salvo(ctx, id, (e) => textos(e).includes("Cache"))).some((e) => e.text === "Cache"), "painel de código: Ctrl+Enter aplica (Cache)");
  // Erro de sintaxe e o link da linha.
  await painelCodigo(page).fill("A > ");
  await page.getByRole("button", { name: "Aplicar" }).click();
  const alerta = page.locator("[data-panel] [role=alert]");
  await alerta.waitFor();
  await alerta.getByRole("button").first().click();
  confere(await page.evaluate(() => document.activeElement?.getAttribute("aria-label") === "Código do diagrama"), "painel de código: o link \"Linha 1, coluna …\" leva o foco ao campo", (await alerta.textContent()).trim().slice(0, 50));
  // "Usar o do desenho": o campo tem edição não aplicada e o desenho muda por outro caminho (desfazer no canvas).
  await painelCodigo(page).fill(await painelCodigo(page).inputValue() + "\n# edição");
  await page.mouse.click(640, 700);
  await page.keyboard.press("Control+KeyZ");
  const usar = page.getByRole("button", { name: "Usar o do desenho" });
  await usar.waitFor({ timeout: 6000 }).catch(() => undefined);
  if (await usar.count()) {
    await usar.click();
    confere(await page.getByRole("button", { name: "Usar o do desenho" }).count() === 0 && !(await painelCodigo(page).inputValue()).includes("# edição"), `painel de código: "Usar o do desenho" troca o campo pelo código do desenho e o aviso some`);
  } else confere(false, `painel de código: o aviso "O desenho mudou" com "Usar o do desenho" aparece`);
  // Como o painel fecha.
  await fechaPainel(page);
  confere(await painelCodigo(page).count() === 0, `painel de código: "Fechar painel" fecha`);
  await abrePainel(page);
  await painelCodigo(page).focus();
  await page.keyboard.press("Escape");
  await page.waitForTimeout(400);
  nota(`painel de código: Esc com o foco no campo ${await painelCodigo(page).count() ? "não fecha o painel" : "fecha o painel"}`);
  await page.mouse.click(640, 700);
  await page.waitForTimeout(300);
  nota(`painel de código: clique no canvas ${await painelCodigo(page).count() ? "não fecha o painel" : "fecha o painel"}`);
  await shot(page, `05-editor-codigo-aberto-${eng}-${FASE}-1280`);
  await ctx.close();
});

await b.close();
console.log(falhas ? `\n${falhas} falha(s)` : "\ntudo ok");
process.exit(falhas ? 1 : 0);
