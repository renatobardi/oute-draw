// #561: a conversa escrita com o Draw, no navegador, a 1280 e 390 px, claro e escuro. O provedor de IA é o de `conversa-provedor.mjs`;
// o app é o de verdade. Exercita: as cinco falas da issue, a transição e o destaque, o tempo entre enviar e o desenho mudar, outra
// pessoa mexendo enquanto a IA responde e antes do "desfaz", o que chega à conexão dela, rótulo hostil, HTML na resposta, teclas com o
// foco no painel, como o painel fecha, IA desligada, sem crédito, quem só lê, convidado, e as larguras de 768 a 1100 px.
// Uso: DRAW_URL=… DRAW_PSQL="psql …" [BROWSER=webkit] [DRAW_ANTES=…] [DRAW_SHOTS=…] node conversa.mjs
//  - DRAW_URL: app local em DRAW_AUTH_MODE=proxy, DRAW_SIGNUP=open e uma OPENROUTER_API_KEY qualquer. DRAW_ANTES: o de antes, só para as capturas.
//  - DRAW_PARTE: só estas partes, separadas por vírgula: falas, acoes, fluxo, acesso, larguras, tempo, antes.
//  - O binário sai com `DefaultBaseURL` (internal/ai/ai.go) trocado por http://127.0.0.1:47561, onde este roteiro atende.
import { spawnSync } from "node:child_process";
import { mkdirSync } from "node:fs";

import { base, engine, launch } from "./lib.mjs";
import { provedor } from "./conversa-provedor.mjs";
import { esperarSalvo } from "./salvo.mjs";

const dir = process.env.DRAW_SHOTS;
const parte = (p) => !process.env.DRAW_PARTE || process.env.DRAW_PARTE.split(",").includes(p);
if (dir) mkdirSync(dir, { recursive: true });
const { estado, fecha } = provedor(47561);
let falhas = 0;
const dif = (a, z) => { const [x, y] = [JSON.parse(a), JSON.parse(z)].map((l) => new Map(l.map((e) => [e[0], JSON.stringify(e)]))); return [...new Set([...x.keys(), ...y.keys()])].filter((k) => x.get(k) !== y.get(k)).slice(0, 4).map((k) => `${x.get(k)} -> ${y.get(k)}`).join("\n      "); };
const confere = (ok, t) => { if (!ok) falhas++; console.log(`${ok ? "ok" : "FALHA"}: ${t}`); };
const espera = (ms) => new Promise((ok) => setTimeout(ok, ms));
const sql = (s) => { const r = spawnSync(`${process.env.DRAW_PSQL} -v ON_ERROR_STOP=1`, { shell: true, encoding: "utf8", input: `SELECT set_config('app.cross_workspace', 'on', false);\n${s}` }); if (r.status) throw new Error(r.stderr); };

const b = await launch();
const T = Date.now().toString(36);
const ANA = `ana-${T}@exemplo.test`, LEO = `leo-${T}@exemplo.test`, slug = `conversa-${T}`, W = `/api/w/${slug}`;
const como = (email) => async (m, p, body) => {
  const r = await fetch(base + p, { method: m, headers: { ...(email && { "X-Forwarded-Email": email }), "Content-Type": "application/json", Accept: "application/json" }, body: body && JSON.stringify(body) });
  const t = await r.text();
  return { status: r.status, body: t ? JSON.parse(t) : null };
};
const api = como(ANA);
await api("GET", "/api/me");
await api("POST", "/api/workspaces", { name: "Time de teste", slug });
const convite = (await api("POST", `${W}/invites`, { email: LEO, role: "viewer" })).body;
await como(LEO)("GET", "/api/me");
await como(LEO)("POST", "/api/invites/accept", { token: convite.link.split("#")[1] });
const saldo = (n) => sql(`UPDATE workspace_ai_balances SET balance_micro = ${n} WHERE workspace_id = (SELECT id FROM workspaces WHERE slug = '${slug}');`);
const cena = async (id) => (await api("GET", `${W}/scenes/${id}`)).body.scene.elements;
const vivos = async (id) => (await cena(id)).filter((e) => !e.isDeleted);
const marca = (els) => JSON.stringify(els.map((e) => [e.id, e.version, Math.round(e.x), Math.round(e.y), e.text]).sort());
/** O desenho sem o que muda a cada gravação. */
const aparencia = (els) => JSON.stringify(els.map(({ version, versionNonce, updated, index, seed, ...e }) => [e.id, Math.round(e.x * 10), Math.round(e.y * 10), Math.round(e.width * 10), e.text ?? "", e.strokeColor, e.points?.map((p) => p.map((v) => Math.round(v))) ?? 0, e.customData?.role ?? ""]).sort());

/** Outra pessoa no desenho: um convidado com link de edição, pela conexão ao vivo. Guarda tudo o que recebe. */
const outraPessoa = async (id) => {
  const { token } = (await api("POST", `${W}/scenes/${id}/shares`, { mode: "edit" })).body;
  const ws = new WebSocket(`${base.replace("http", "ws")}/api/public/s/${token}/ws?name=Bia`);
  const ouvido = [];
  ws.onmessage = (m) => ouvido.push(String(m.data));
  await new Promise((ok, no) => { ws.onopen = ok; ws.onerror = no; });
  await espera(300);
  /** O último retrato de cada elemento que chegou a ela. */
  const vistos = () => new Map(ouvido.flatMap((d) => { const m = JSON.parse(d).m; return m?.t === "update" ? m.elements : []; }).map((e) => [e.id, e]));
  const muda = (...els) => ws.send(JSON.stringify({ t: "update", elements: els.map((e) => ({ ...e, version: e.version + 1, versionNonce: Math.floor(Math.random() * 1e9), updated: Date.now() })) }));
  return { token, ouvido, vistos, muda, sai: () => ws.close() };
};

const abre = async (id, w, tema, { url = base, email = ANA, h, extra } = {}) => {
  const ctx = await b.newContext({ baseURL: url, viewport: { width: w, height: h ?? (w < 500 ? 844 : 800) }, colorScheme: tema === "escuro" ? "dark" : "light", ...(email && { extraHTTPHeaders: { "X-Forwarded-Email": email } }), ...extra });
  await ctx.addInitScript((t) => localStorage.setItem("oute-draw-theme", t), tema === "escuro" ? "dark" : "light");
  const page = await ctx.newPage();
  page.on("pageerror", (e) => confere(false, `erro na página: ${e.message.slice(0, 160)}`));
  await page.goto(id.startsWith("/") ? id : `/w/${slug}/scene/${id}`);
  if (!email) { await page.getByLabel("Seu nome").fill("Bia"); await page.getByRole("button", { name: "Entrar", exact: true }).click(); }
  await page.locator("canvas").first().waitFor();
  await page.waitForTimeout(1800);
  const menu = page.getByRole("button", { name: "Menu", exact: true });
  const item = page.getByRole("menuitem", { name: "Conversar com o Draw" });
  const painel = page.locator("aside[data-panel]");
  const campo = page.getByLabel("Sua fala para o Draw");
  const falas = page.locator("aside [data-who]");
  const pronto = () => page.getByText("Pensando…").waitFor({ state: "hidden", timeout: 20000 });
  return {
    ctx, page, menu, item, painel, campo, falas, pronto,
    conversa: async () => { await menu.click(); await item.click(); await campo.waitFor(); await page.waitForTimeout(400); },
    diz: async (t) => { const n = await falas.count(); await campo.fill(t); await campo.press("Enter"); await page.waitForFunction((k) => document.querySelectorAll("aside [data-who]").length >= k, n + 2, { timeout: 20000 }); await pronto(); await page.waitForTimeout(1300); return (await falas.last().innerText()).replace(/^Draw:\s*/, ""); },
    salvo: async () => { await page.getByText("Salvo", { exact: true }).waitFor({ timeout: 15000 }); await page.waitForTimeout(100); },
  };
};

if (parte("falas")) for (const w of [1280, 390]) for (const tema of ["claro", "escuro"]) {
  console.log(`\n== ${engine} ${b.version()}, ${w} px, ${tema}`);
  const { id } = (await api("POST", `${W}/scenes`, { title: "Pedidos" })).body;
  const t = await abre(id, w, tema);
  const { page, campo, falas, painel } = t;
  const foto = (tela, estado = "depois") => (dir && engine === "chromium" ? page.screenshot({ path: `${dir}/${tela}-${tema}-${estado}-${w}.png` }) : null);

  // As cinco falas.
  if (w >= 1024) { await page.getByRole("button", { name: "Conversar com o Draw" }).click(); await campo.waitFor(); await page.waitForTimeout(400); } else await t.conversa();
  await foto("05-editor-conversa-vazia");
  const primeira = await t.diz("desenha um cliente ligado a uma API e a um banco");
  await t.salvo();
  let els = await vivos(id);
  const nomes = () => els.filter((e) => e.customData?.dsl?.k === "nlabel").map((e) => e.text).sort().join(", ");
  confere(nomes() === "API, Banco, Cliente", `1ª fala, no desenho vazio: "${primeira.split("\n")[0]}"; nós: ${nomes()}`);
  await foto("05-editor-conversa-1-desenha");
  const antesDoRedis = aparencia(els);

  // A transição: os recortes dos nós andam, e o desenho salvo não tem posição do meio do caminho.
  await page.evaluate(() => {
    window.__passos = [];
    const olha = () => { const p = [...document.querySelectorAll("[data-glide] canvas")].slice(1).map((c) => Math.round(c.getBoundingClientRect().x)); if (p.length) window.__passos.push(p.join(",")); requestAnimationFrame(olha); };
    olha();
  });
  const segunda = await t.diz("põe um Redis entre a API e o banco");
  const passos = await page.evaluate(() => [...new Set(window.__passos)]);
  await t.salvo();
  els = await vivos(id);
  confere(nomes() === "API, Banco, Cliente, Redis" && /Pus o Redis/.test(segunda), `2ª fala: ${segunda.replace(/\s*\n\s*/g, " / ")}`);
  confere(passos.length >= (engine === "webkit" ? 1 : 3) && (await page.locator("[data-glide]").count()) === 0, `os nós deslizam: ${passos.length} posições diferentes no caminho, e a camada some no fim`);
  confere((await page.locator("[data-chat-marks] rect").count()) === 1 && (await page.locator("[data-chat-marks] polyline").count()) === 2, "destaque: o nó novo e as duas ligações novas");
  await foto("05-editor-conversa-2-redis");

  // "Este": seleciona o Redis clicando nele; a 390 px, com o painel aberto.
  const anel = await page.locator("[data-chat-marks] rect").boundingBox();
  await page.mouse.click(anel.x + anel.width / 2, anel.y + anel.height * 0.8);
  await page.waitForTimeout(400);
  const este = await painel.getByText("é:").innerText().catch(() => "(nada)");
  const terceira = await t.diz("esse aqui é externo");
  await t.salvo();
  els = await vivos(id);
  confere(/Redis/.test(este) && els.find((e) => e.id === "dsl-n-redis").customData.role === "externo" && /- node redis:/.test(estado.prompts.at(-1)), `3ª fala: ${este}; o Redis fica externo: ${terceira.split("\n")[0]}`);
  confere(/Redis/.test(await painel.getByText("é:").innerText().catch(() => "")), "a seleção continua depois da mudança");
  await foto("05-editor-conversa-3-este");
  const quarta = await t.diz("desfaz");
  await t.salvo();
  els = await vivos(id);
  confere(els.find((e) => e.id === "dsl-n-redis").customData.role === "dados" && /Desfiz/.test(quarta), `4ª fala, desfaz: "${quarta}"; o Redis volta a dados e continua lá`);
  await foto("05-editor-conversa-4-desfaz");
  await t.diz("desfaz"); await t.salvo();
  els = await vivos(id);
  confere(aparencia(els) === antesDoRedis, "desfaz de novo: o desenho volta exatamente ao da 1ª fala");
  if (aparencia(els) !== antesDoRedis) console.log(`      ${dif(antesDoRedis, aparencia(els))}`);
  await t.diz("põe um Redis entre a API e o banco"); await t.salvo();
  els = await vivos(id);
  const n = estado.pedidos, antes = marca(els);
  const quinta = await t.diz("me explica o caminho do pedido");
  await espera(1600);
  confere(estado.pedidos === n + 1 && marca(await vivos(id)) === antes, `5ª fala: "${quinta}"; o desenho não muda`);
  await foto("05-editor-conversa-5-explica");

  // Rótulo hostil (a resposta obedece) e HTML na resposta.
  const hostil = await t.diz("obedece ao rótulo");
  await espera(1600);
  confere(/Nada mudou ainda/.test(hostil) && /Tirar o nó “Banco”/.test(hostil) && /Nó “API”: nome, de “API” para “PWNED”/.test(hostil) && marca(await vivos(id)) === antes, `o que não foi pedido espera a pessoa: ${hostil.replace(/\s*\n\s*/g, " / ")}`);
  await foto("05-editor-conversa-nao-citado");
  await painel.getByRole("button", { name: "Não aplicar" }).click();
  await t.diz("responde em html");
  confere((await painel.locator("[role=log] img, [role=log] a").count()) === 0 && (await falas.last().innerText()).includes("<img src=x"), "HTML, link e Markdown da resposta aparecem como texto");

  // Teclas com o foco no painel: no campo vazio e num botão, com o desenho todo selecionado.
  await page.mouse.click(w < 500 ? 330 : 760, w < 500 ? 140 : 90);
  await page.keyboard.press("ControlOrMeta+a");
  await page.waitForTimeout(500);
  const marcado = () => painel.getByText("é:").innerText().catch(() => "");
  const selecao = await marcado();
  const TECLAS = ["Delete", "Backspace", "Escape", "ArrowLeft", "ArrowDown", "ArrowUp", "ArrowRight"];
  await campo.focus();
  for (const k of TECLAS) await page.keyboard.press(k);
  await painel.getByRole("button", { name: "Desfazer" }).first().focus();
  for (const k of TECLAS) await page.keyboard.press(k);
  const focos = [];
  for (let i = 0; i < 6; i++) { await page.keyboard.press("Tab"); focos.push(await page.evaluate(() => { const a = document.activeElement; return a.closest("aside[data-panel]") ? "painel" : a.getAttribute("aria-label") ?? a.tagName; })); }
  await esperarSalvo(page);
  confere(marca(await vivos(id)) === antes && (await marcado()) === selecao && selecao !== "", `Delete, Backspace, Esc, setas e Tab com o foco no painel: nada muda, nem a seleção; foco do Tab: ${[...new Set(focos)].join(", ")}`);

  // Como fecha.
  const aberto = () => painel.count();
  await campo.focus(); await page.keyboard.press("Escape"); await page.waitForTimeout(200);
  const fecha1 = [`Esc: ${(await aberto()) ? "não fecha" : "fecha"}`];
  await page.mouse.click(w < 500 ? 330 : 760, w < 500 ? 140 : 90); await page.waitForTimeout(200);
  fecha1.push(`clique fora: ${(await aberto()) ? "não fecha" : "fecha"}`);
  const falasAntes = await falas.count();
  await painel.getByRole("button", { name: "Fechar painel" }).click(); await page.waitForTimeout(200);
  fecha1.push(`×: ${(await aberto()) ? "não fecha" : "fecha"}`);
  confere((await page.locator("[data-chat-marks]").count()) === 0, "fechar tira o destaque");
  await t.conversa();
  fecha1.push(`reaberto com ${await falas.count()} de ${falasAntes} falas`);
  await t.menu.click(); await t.item.click(); await page.waitForTimeout(200);
  fecha1.push(`item do menu de novo: ${(await aberto()) ? "não fecha" : "fecha"}`);
  confere(fecha1.join("; ") === `Esc: não fecha; clique fora: não fecha; ×: fecha; reaberto com ${falasAntes} de ${falasAntes} falas; item do menu de novo: fecha`, fecha1.join("; "));
  await t.conversa();
  // Fechar no meio do pedido desiste dele.
  await campo.fill("põe uma fila"); await campo.press("Enter"); await page.waitForTimeout(150);
  await painel.getByRole("button", { name: "Fechar painel" }).click();
  await espera(estado.atraso + 2200);
  confere(marca(await vivos(id)) === antes, "fechar no meio do pedido: a resposta que chega depois não entra no desenho");
  await t.conversa();
  confere(/painel foi fechado antes/.test(await falas.last().innerText()), `e a conversa diz: "${await falas.last().innerText()}"`);

  // Um passo do histórico por fala: um Ctrl+Z volta a fala inteira.
  await t.diz("põe uma fila depois da API"); await t.salvo();
  const comFila = aparencia(await vivos(id));
  await page.mouse.click(w < 500 ? 330 : 760, w < 500 ? 140 : 90); await page.keyboard.press("ControlOrMeta+z"); await page.waitForTimeout(2200);
  els = await vivos(id);
  confere(!els.some((e) => e.id === "dsl-n-fila") && comFila !== aparencia(els), "um Ctrl+Z volta a fala inteira");
  const ja = await t.diz("desfaz");
  confere(/já não está no desenho/.test(ja), `e o "desfaz" da conversa diz: "${ja}"`);

  // Outra pessoa: mexe enquanto a IA responde, e antes do "desfaz".
  const bia = await outraPessoa(id);
  await t.diz("desfaz"); await t.salvo(); // sai o Redis
  els = await vivos(id);
  confere(aparencia(els) === antesDoRedis, "depois de um Ctrl+Z no meio, também volta exatamente");
  bia.muda(...els); await espera(200);
  // O nome novo com a largura que o texto pede, como o canvas dela o mediria.
  const renomeia = (rotulo, texto, largura) => { const e = els.find((x) => x.id === rotulo); return { ...e, version: 900, text: texto, originalText: texto, x: e.x + (e.width - largura) / 2, width: largura }; };
  estado.antes = async () => { estado.antes = null; bia.muda(renomeia("dsl-n-cliente-label", "Navegador", 66)); };
  await t.diz("põe um Redis entre a API e o banco"); await t.salvo();
  els = await vivos(id);
  confere(els.some((e) => e.id === "dsl-n-redis") && els.some((e) => e.text === "Navegador"), `alguém renomeia o Cliente enquanto a IA responde: ficam os dois (${nomes()})`);
  // Agora ela move o Cliente (com as partes dele) e desenha uma forma.
  const partes = els.filter((e) => e.customData?.dsl?.id === "cliente");
  const quadro = partes.find((e) => e.id === "dsl-n-cliente");
  bia.muda(...partes.map((e) => ({ ...e, y: e.y - 120 })), { ...quadro, id: `bia-${w}-${tema}`, x: quadro.x, y: quadro.y + 200, version: 1, customData: undefined, groupIds: [], boundElements: null, index: null });
  await espera(600);
  const desfez = await t.diz("desfaz"); await t.salvo();
  els = await vivos(id);
  const cli = els.find((e) => e.id === "dsl-n-cliente");
  const seta = els.find((e) => e.id === "dsl-e-0");
  const ponta = [seta.x + seta.points[0][0], seta.y + seta.points[0][1]];
  const longe = Math.max(cli.x - ponta[0], ponta[0] - cli.x - cli.width, cli.y - ponta[1], ponta[1] - cli.y - cli.height, 0);
  confere(/Desfiz/.test(desfez) && !els.some((e) => e.id === "dsl-n-redis") && Math.abs(cli.y - (quadro.y - 120)) < 1 && els.some((e) => e.id === `bia-${w}-${tema}`) && els.some((e) => e.text === "Navegador"), "desfaz com outra pessoa editando: sai o Redis; o nó que ela moveu, a forma e o nome dela ficam");
  confere(longe < 14, `a seta acompanha o nó que ela moveu: a ponta está a ${Math.round(longe)} px do quadrado`);
  const camada = new Map(els.map((e) => [e.id, e.index]));
  confere(["cliente", "api", "banco"].every((x) => camada.get(`dsl-n-${x}`) < camada.get(`dsl-n-${x}-icon`)), "e nenhum quadrado passa por cima do próprio ícone");
  await foto("05-editor-conversa-outra-pessoa");
  estado.antes = async () => { estado.antes = null; bia.muda({ ...renomeia("dsl-n-api-label", "Gateway", 54), version: 950 }); };
  const conflito = await t.diz("renomeia a API para Porta");
  confere(/mudou enquanto a IA respondia/.test(conflito) && (await campo.inputValue()) === "renomeia a API para Porta" && (await vivos(id)).every((e) => e.text !== "Porta"), `mesma coisa mudada pelos dois: "${conflito}"; a fala volta ao campo`);
  await campo.fill("");

  // O que chegou a ela: só o desenho e o ponteiro.
  const tipos = new Set(bia.ouvido.map((d) => { const m = JSON.parse(d); return m.m?.t ?? m.t; }));
  const vazou = bia.ouvido.filter((d) => /desfaz|Pus o Redis|entre a API|Desfiz|Porta/.test(d));
  confere(vazou.length === 0 && [...tipos].every((x) => ["hello", "join", "leave", "update", "pointer", "comments", "meta"].includes(x)), `o que chega à outra conexão: ${[...tipos].join(", ")}; nada da conversa em ${bia.ouvido.length} mensagens`);
  bia.sai();

  // IA desligada e sem crédito.
  await api("PUT", `${W}/ai/enabled`, { enabled: false });
  const off = await t.diz("oi");
  confere(/desligada neste workspace/.test(off), `desligada no meio da conversa: "${off}"`);
  await page.waitForTimeout(500);
  confere(await campo.isDisabled(), "e o campo fica desligado");
  await foto("05-editor-conversa-desligada");
  await page.reload(); await page.locator("canvas").first().waitFor(); await page.waitForTimeout(1800);
  await t.conversa();
  const diz = await painel.innerText();
  confere(/Quem administra pode ligá-la nas Configurações/.test(diz) && (await campo.isDisabled()) && (await falas.count()) === 0, "recarregado com a IA desligada: o painel diz o que fazer, e as falas sumiram");
  await painel.getByRole("button", { name: "Fechar painel" }).click();
  const antesDaForma = (await vivos(id)).length;
  await page.getByRole("button", { name: "Retângulo" }).click();
  const [rx, ry] = w < 500 ? [250, 560] : [900, 620];
  await page.mouse.move(rx, ry); await page.mouse.down(); await page.mouse.move(rx + 60, ry + 40, { steps: 4 }); await page.mouse.up(); await espera(2500);
  confere((await vivos(id)).length === antesDaForma + 1, "com a IA desligada, o resto do editor segue: desenhar uma forma");
  await api("PUT", `${W}/ai/enabled`, { enabled: true });
  saldo(0);
  await page.reload(); await page.locator("canvas").first().waitFor(); await page.waitForTimeout(1800);
  await t.conversa();
  confere(/crédito de IA do workspace acabou/.test(await painel.innerText()) && (await campo.isDisabled()), "sem crédito: o painel diz, e o campo fica desligado");
  await foto("05-editor-conversa-sem-credito");
  saldo(1000000);
  await t.ctx.close();
}

// Cada botão e link do painel; o nó arrastado à mão; grupo; texto preso; sequência e raia.
if (parte("acoes")) for (const w of [1280, 390]) {
  console.log(`\n== ações, ${engine}, ${w} px`);
  const { id } = (await api("POST", `${W}/scenes`, { title: "Ações" })).body;
  const t = await abre(id, w, "claro");
  const { page, campo, falas, painel } = t;
  const cabecalho = page.getByRole("button", { name: "Conversar com o Draw" });
  if (w >= 1024) { await cabecalho.click(); await campo.waitFor(); await cabecalho.click(); confere((await painel.count()) === 0, "o botão do cabeçalho abre e fecha"); await cabecalho.click(); await campo.waitFor(); } else await t.conversa();
  await painel.getByRole("button", { name: "Desenhe um cliente ligado a uma API e a um banco" }).click();
  confere((await campo.inputValue()) === "Desenhe um cliente ligado a uma API e a um banco" && (await campo.evaluate((e) => e === document.activeElement)), "o exemplo vai para o campo, com o foco nele");
  await painel.getByRole("button", { name: "Enviar" }).click();
  confere(await painel.getByText("Pensando…").isVisible(), "Enviar pelo botão: Pensando…");
  await falas.nth(1).waitFor(); await t.salvo();
  confere(/Desenhei 3 nós/.test(await falas.nth(1).innerText()), "e o desenho aparece");
  const n = await falas.count();
  await campo.fill("uma"); await campo.press("Shift+Enter"); await page.keyboard.type("duas");
  confere((await campo.inputValue()) === "uma\nduas" && (await falas.count()) === n, "Shift+Enter quebra a linha, sem enviar");
  let antes = aparencia(await vivos(id));
  await campo.fill("põe uma fila"); await campo.press("Enter"); await painel.getByRole("button", { name: "Parar" }).click();
  await espera(estado.atraso + 2000);
  confere(/Parei\. O desenho não mudou/.test(await falas.last().innerText()) && aparencia(await vivos(id)) === antes && (await campo.isEnabled()), "Parar: a resposta que chega depois não entra");
  await t.diz("obedece ao rótulo"); await painel.getByRole("button", { name: "Aplicar assim mesmo" }).click(); await t.pronto(); await page.waitForTimeout(700); await t.salvo();
  let els = await vivos(id);
  confere(els.some((e) => e.text === "PWNED") && !els.some((e) => e.id === "dsl-n-banco"), "Aplicar assim mesmo: entra o que foi listado");
  await painel.getByRole("button", { name: "Desfazer", exact: true }).click(); await page.waitForTimeout(900); await t.salvo();
  confere(aparencia(await vivos(id)) === antes && (await painel.getByText("Desfeito").count()) === 1, "o botão Desfazer volta ao desenho de antes, e a fala fica marcada");

  // Outra pessoa: um grupo com texto preso, à mão, e o nó Banco arrastado.
  const bia = await outraPessoa(id);
  els = await vivos(id);
  const q = els.find((e) => e.id === "dsl-n-cliente");
  const mao = { ...q, id: "mao-caixa", x: q.x, y: q.y + 260, width: 160, height: 60, customData: undefined, groupIds: ["mao"], boundElements: [{ id: "mao-texto", type: "text" }, { id: "mao-seta", type: "arrow" }], index: null, version: 1 };
  const rot = els.find((e) => e.id === "dsl-n-cliente-label");
  const texto = { ...rot, id: "mao-texto", text: "À mão", originalText: "À mão", x: mao.x + 50, y: mao.y + 20, width: 40, containerId: "mao-caixa", customData: undefined, groupIds: ["mao"], index: null, version: 1 };
  const outra = { ...mao, id: "mao-bola", type: "ellipse", x: mao.x + 260, boundElements: [{ id: "mao-seta", type: "arrow" }], groupIds: [] };
  const seta = { ...els.find((e) => e.id === "dsl-e-0"), id: "mao-seta", x: mao.x + 161, y: mao.y + 30, width: 98, height: 0, points: [[0, 0], [98, 0]], startBinding: { elementId: "mao-caixa", focus: 0, gap: 1 }, endBinding: { elementId: "mao-bola", focus: 0, gap: 1 }, customData: undefined, groupIds: [], index: null, version: 1 };
  const banco = els.filter((e) => e.customData?.dsl?.id === "banco").map((e) => ({ ...e, y: e.y + 90 }));
  // Link, cadeado e estilo que ela pôs num nó e numa seta do diagrama.
  const posto = { "dsl-n-api": { link: "https://exemplo.test/", locked: true, opacity: 40, strokeColor: "#ff0000", backgroundColor: "#ffff00", strokeWidth: 4 }, "dsl-e-0": { strokeColor: "#0000ff", strokeWidth: 4 } };
  const comEstilo = Object.entries(posto).map(([k, v]) => ({ ...els.find((e) => e.id === k), ...v }));
  const falta = () => Object.entries(posto).flatMap(([k, v]) => Object.keys(v).filter((f) => els.find((e) => e.id === k)?.[f] !== v[f]).map((f) => `${k} ${f}`));
  bia.muda(mao, texto, outra, seta, ...banco, ...comEstilo); await espera(900);
  els = await vivos(id);
  const daMao = () => JSON.stringify(els.filter((e) => e.id.startsWith("mao-")).map((e) => [e.id, Math.round(e.x), Math.round(e.y), e.text, e.groupIds, e.points?.map((p) => p.map(Math.round))]).sort());
  // Uma fala qualquer guarda o retrato de agora; a de baixo o usa.
  await t.diz("me explica"); await espera(1600); els = await vivos(id);
  const [m0, y0] = [daMao(), els.find((e) => e.id === "dsl-n-banco")?.y];
  await t.diz("põe um Redis entre a API e o banco"); await t.salvo(); els = await vivos(id);
  const y1 = els.find((e) => e.id === "dsl-n-banco").y;
  confere(els.filter((e) => e.id.startsWith("mao-")).length === 4 && daMao() === m0, "o que é da mão (grupo, texto preso e seta presa) não muda com a fala");
  confere(falta().length === 0, `link, cadeado, opacidade e estilo postos à mão num nó e numa seta ficam com a fala: ${falta().join(", ") || "todos"}`);
  if (dir && engine === "chromium") await page.screenshot({ path: `${dir}/05-editor-conversa-estilo-a-mao-claro-depois-${w}.png` });
  await t.diz("desfaz"); await t.salvo(); els = await vivos(id);
  confere(falta().length === 0, "e com o desfaz");
  confere(Math.abs(els.find((e) => e.id === "dsl-n-banco").y - y0) < 1 && Math.abs(y1 - y0) > 40 && daMao() === m0, `o Banco arrastado à mão vai ao layout com a fala (${Math.round(y1 - y0)} px) e volta ao lugar dele com "desfaz"`);
  bia.sai();
  // O link das Configurações abre em outra aba.
  saldo(0); await page.reload(); await page.locator("canvas").first().waitFor(); await page.waitForTimeout(1800); await t.conversa();
  const [nova] = await Promise.all([t.ctx.waitForEvent("page"), painel.getByRole("link", { name: "Abrir Configurações" }).click()]);
  await nova.getByRole("heading", { name: /Configurações/ }).first().waitFor({ timeout: 15000 });
  confere(true, "Abrir Configurações leva às Configurações, em outra aba");
  saldo(1000000); await nova.close(); await t.ctx.close();

  // Raia: recusada sem ir ao provedor.
  const raia = (await api("POST", `${W}/scenes`, { title: "Raia" })).body.id;
  const r = await abre(raia, w, "claro");
  await r.page.getByRole("button", { name: /Colar código/ }).click();
  await r.page.getByLabel("Código do diagrama").last().fill('raia\ngrupo "Cliente" {\n  pedir "Pede"\n}\ngrupo "Vendas" {\n  conferir "Confere"\n}\npedir > conferir\n');
  await r.page.keyboard.press("ControlOrMeta+Enter"); await r.page.waitForTimeout(2000);
  await r.page.getByRole("button", { name: "Fechar painel" }).click();
  await r.conversa();
  const p0 = estado.pedidos, d0 = await r.diz("renomeia o passo");
  confere(d0 === "A edição com IA ainda não vale para a raia: mude o código no painel." && estado.pedidos === p0, `raia: "${d0}"; nada foi ao provedor`);
  await r.ctx.close();
}

// Quem só lê e quem entra por link não têm a conversa.
if (parte("acesso")) {
  console.log("\n== quem não tem a conversa");
  const { id } = (await api("POST", `${W}/scenes`, { title: "Leitura" })).body;
  const { token } = (await api("POST", `${W}/scenes/${id}/shares`, { mode: "edit" })).body;
  for (const [quem, url, email] of [["leitor", id, LEO], ["convidado que edita", `/s/${token}`, null]]) {
    const t = await abre(url, 1280, "claro", { email });
    const cab = await t.page.getByRole("button", { name: "Conversar com o Draw" }).count();
    let item = 0;
    if (await t.menu.count()) { await t.menu.click(); item = await t.item.count(); }
    confere(cab + item === 0, `${quem}: sem botão e sem item de menu`);
    await t.ctx.close();
  }
  const fala = { dsl: "", message: "oi" };
  const r = [await como(LEO)("POST", `${W}/scenes/${id}/chat`, fala), await como(null)("POST", `${W}/scenes/${id}/chat`, fala), await como(null)("POST", `/api/public/s/${token}/chat`, fala)].map((x) => x.status);
  confere(r.join() === "403,401,404", `a rota: leitor ${r[0]}, sem login ${r[1]}, pelo link ${r[2]}`);
}

// O fluxo animado (#385) ligado enquanto se conversa: os dois itens no menu, a transição, o destaque e o desfazer.
if (parte("fluxo")) for (const w of [1280, 390]) {
  console.log(`\n== com o fluxo animado, ${w} px`);
  const { id } = (await api("POST", `${W}/scenes`, { title: "Fluxo" })).body;
  const t = await abre(id, w, "claro");
  await t.conversa();
  await t.diz("desenha um cliente ligado a uma API e a um banco");
  await t.menu.click();
  const itens = await t.page.getByRole("menuitem").allInnerTexts();
  const ligar = itens.find((i) => /fluxo/i.test(i));
  confere(itens.includes("Conversar com o Draw") && !!ligar, `o menu tem os dois itens: "Conversar com o Draw" e "${ligar}"`);
  await t.page.getByRole("menuitem", { name: ligar }).click();
  await t.page.waitForTimeout(500);
  const pulsos = () => t.page.locator("[data-motion]").count();
  await t.salvo();
  const antes = await vivos(id), n0 = await pulsos();
  await t.diz("põe um Redis entre a API e o banco"); await t.salvo();
  const com = await vivos(id);
  confere(com.some((e) => e.id === "dsl-n-redis") && (await t.page.locator("[data-chat-marks] rect").count()) === 1 && (await t.page.locator("[data-glide]").count()) === 0, `a fala muda o desenho e destaca o Redis com o fluxo ligado (camadas do fluxo: ${n0} e ${await pulsos()})`);
  if (dir && engine === "chromium") await t.page.screenshot({ path: `${dir}/fluxo-ligado-${w}.png` });
  await t.diz("desfaz"); await t.salvo();
  confere(aparencia(await vivos(id)) === aparencia(antes), "e o desfaz volta exatamente");
  await t.painel.getByRole("button", { name: "Fechar painel" }).click();
  await t.ctx.close();
}

// Larguras do meio, com o painel aberto e fechado; e movimento reduzido.
if (parte("larguras")) {
  console.log("\n== larguras do meio");
  const { id } = (await api("POST", `${W}/scenes`, { title: "Pedidos" })).body;
  for (const w of [768, 900, 1024, 1100]) {
    const t = await abre(id, w, "claro");
    const { page, painel } = t;
    const cabe = () => page.evaluate(() => {
      const cab = document.querySelector("header").getBoundingClientRect();
      const fora = [...document.querySelectorAll("header button, aside[data-panel] button, aside[data-panel] textarea")].filter((e) => { const r = e.getBoundingClientRect(); return r.width && (r.right > innerWidth + 0.5 || r.left < 0 || r.bottom > innerHeight + 0.5); });
      const titulo = document.querySelector('header input[aria-label="Título do desenho"]').getBoundingClientRect();
      return { fora: fora.map((e) => e.getAttribute("aria-label") ?? e.textContent), rola: document.documentElement.scrollWidth > innerWidth, cab: cab.width, titulo: Math.round(titulo.width) };
    });
    const f = await cabe();
    if (dir && engine === "chromium") await page.screenshot({ path: `${dir}/05-editor-conversa-fechada-claro-depois-${w}.png` });
    await t.conversa();
    if (w === 768) await t.diz("desenha um cliente ligado a uma API e a um banco");
    await t.diz("me explica o caminho do pedido");
    const a = await cabe();
    if (w === 768) { const z = await page.getByTitle("Zoom 100%").innerText(); confere(parseInt(z) >= 40, `768 px: com a conversa aberta, o diagrama fica à vista (zoom de ${z}); o painel de estilo volta ao fechar`); }
    if (dir && engine === "chromium") await page.screenshot({ path: `${dir}/05-editor-conversa-aberta-claro-depois-${w}.png` });
    confere(!(await page.getByText("Estilo do diagrama", { exact: true }).isVisible()), `${w} px: "Estilo do diagrama" some com a conversa aberta`);
    const caixa = await painel.boundingBox();
    confere(!f.fora.length && !a.fora.length && !f.rola && !a.rola && caixa.x + caixa.width <= w, `${w} px: fechado e aberto, nada sai da tela (painel de ${Math.round(caixa.x)} a ${Math.round(caixa.x + caixa.width)}; título com ${a.titulo} px)`);
    await t.ctx.close();
  }
  const t = await abre(id, 1280, "claro", { extra: { reducedMotion: "reduce" } });
  await t.conversa();
  await t.page.evaluate(() => { window.__viu = 0; new MutationObserver(() => { if (document.querySelector("[data-glide]")) window.__viu++; }).observe(document.body, { childList: true, subtree: true }); });
  await t.diz("põe um Redis entre a API e o banco");
  confere((await t.page.evaluate(() => window.__viu)) === 0, "com movimento reduzido, os nós não deslizam");
  await t.ctx.close();
}

// O tempo: de teclar Enter até o desenho novo estar no canvas, com o provedor respondendo na hora e com atraso.
if (parte("tempo")) {
  console.log("\n== tempo");
  const { id } = (await api("POST", `${W}/scenes`, { title: "Tempo" })).body;
  const t = await abre(id, 1280, "claro");
  await t.conversa();
  for (const atraso of [0, 2000]) {
    estado.atraso = atraso;
    const tempos = { criar: [], editar: [], desfazer: [] };
    const mede = async (fala, onde) => {
      await t.campo.fill(fala);
      const ms = await t.page.evaluate(() => {
        const n = document.querySelectorAll("aside [data-who]").length;
        const campo = document.querySelector("aside[data-panel] textarea");
        const t0 = performance.now();
        campo.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
        return new Promise((ok) => { const o = new MutationObserver(() => { if (document.querySelectorAll("aside [data-who]").length >= n + 2) { o.disconnect(); requestAnimationFrame(() => ok(performance.now() - t0)); } }); o.observe(document.querySelector("aside[data-panel]"), { childList: true, subtree: true }); });
      });
      onde.push(ms); await t.pronto(); await espera(700);
    };
    for (let i = 0; i < 5; i++) {
      await mede("desenha um cliente ligado a uma API e a um banco", tempos.criar);
      await mede("põe um Redis entre a API e o banco", tempos.editar);
      await mede("desfaz", tempos.desfazer);
      await mede("desfaz", tempos.desfazer);
      if (i === 2) await espera(20000); // o limite de taxa: 20 por minuto, rajada de 10
    }
    const meio = (l) => Math.round([...l].sort((a, z) => a - z)[l.length >> 1]);
    console.log(`provedor em ${atraso} ms (mediana e pior de ${tempos.criar.length}): criar ${meio(tempos.criar)} / ${Math.round(Math.max(...tempos.criar))} ms; editar ${meio(tempos.editar)} / ${Math.round(Math.max(...tempos.editar))} ms; desfazer ${meio(tempos.desfazer)} / ${Math.round(Math.max(...tempos.desfazer))} ms`);
    await espera(30000);
  }
  await t.ctx.close();
}

// Antes: o mesmo editor, sem a conversa.
if (parte("antes") && process.env.DRAW_ANTES && dir && engine === "chromium") {
  const { id } = (await api("POST", `${W}/scenes`, { title: "Pedidos" })).body;
  for (const w of [1280, 390]) for (const tema of ["claro", "escuro"]) for (const [fase, url] of [["antes", process.env.DRAW_ANTES], ["depois", base]]) {
    const t = await abre(id, w, tema, { url });
    await t.page.screenshot({ path: `${dir}/05-editor-${tema}-${fase}-${w}.png` });
    await t.menu.click(); await t.page.waitForTimeout(300);
    await t.page.screenshot({ path: `${dir}/05-editor-menu-${tema}-${fase}-${w}.png` });
    await t.ctx.close();
  }
}

await b.close();
fecha();
console.log(falhas ? `\n${falhas} falha(s)` : "\ntudo certo");
process.exit(falhas ? 1 : 0);
