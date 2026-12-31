// #288: chamada de voz só entre membros, e convidado marcado na presença, no comentário e no histórico.
// Abre o mesmo desenho em quatro contextos do Chromium, com microfone falso: dois membros (modo dev), um
// convidado por link de leitura e um por link de edição, cujo nome é igual ao do membro. Confere:
//  1. presença: o membro vê os dois convidados marcados; o nome igual ao do membro sai "(convidado)";
//  2. o convidado não tem o botão "Chamada", a barra da chamada nem o "Voltar aos desenhos" (o membro tem);
//  3. com os dois membros em chamada, cada um abre uma conexão de mídia, e a barra mostra com quem;
//  4. os convidados mandam, pela própria conexão ao vivo, o anúncio e a oferta de mídia: nenhum membro abre
//     outra conexão, nenhum recebe a mensagem, e nenhum convidado recebe sinalização da chamada;
//  5. comentário e versão de convidado saem marcados nos painéis do membro;
//  6. a barra da chamada entre 768 e 1100 px, com o painel aberto e fechado, não cobre botão nenhum.
// `DRAW_FASE=antes` contra um app da `main` guarda as capturas de antes e só relata o que viu.
// Uso: PLAYWRIGHT=… node convidado-e-chamada.mjs   (variáveis: DRAW_URL, DRAW_PR, DRAW_SHOTS, DRAW_FASE)
import { mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT ?? "playwright");
const base = process.env.DRAW_URL ?? "http://127.0.0.1:8099";
const dir = join(process.env.DRAW_SHOTS ?? "docs/design/capturas", `pr-${process.env.DRAW_PR ?? "XXX"}`);
const FASE = process.env.DRAW_FASE ?? "depois";
const depois = FASE === "depois";
mkdirSync(dir, { recursive: true });
const log = (...a) => console.log(...a);
let falhas = 0;
const confere = (ok, texto) => {
  if (depois && !ok) falhas++;
  log(`${depois ? (ok ? "ok" : "FALHA") : ok ? "sim" : "não"}: ${texto}`);
};

// Conta as conexões de mídia criadas e guarda a conexão ao vivo da página e o que chega por ela.
const instrumento = () => {
  const RTC = window.RTCPeerConnection;
  window.__RTC = RTC;
  window.__pcs = [];
  window.RTCPeerConnection = function (...args) {
    const pc = new RTC(...args);
    window.__pcs.push(pc);
    return pc;
  };
  window.RTCPeerConnection.prototype = RTC.prototype;
  const WS = window.WebSocket;
  window.__ws = [];
  window.__got = [];
  window.__hello = null;
  window.WebSocket = function (...args) {
    const ws = new WS(...args);
    window.__ws.push(ws);
    ws.addEventListener("message", (ev) => {
      try {
        const m = JSON.parse(ev.data);
        if (m.t === "hello") window.__hello = m;
        if (m.t === "relay" && (m.m?.t === "call" || m.m?.t === "rtc")) window.__got.push({ from: m.from, t: m.m.t });
      } catch {}
    });
    return ws;
  };
  window.WebSocket.prototype = WS.prototype;
  Object.assign(window.WebSocket, { CONNECTING: 0, OPEN: 1, CLOSING: 2, CLOSED: 3 });
};

const b = await chromium.launch({ args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", "--auto-select-desktop-capture-source=Entire screen"] });
const novo = async (width) => {
  const ctx = await b.newContext({ viewport: { width, height: width < 500 ? 844 : 800 }, permissions: ["microphone"] });
  await ctx.addInitScript(instrumento);
  return { ctx, page: await ctx.newPage() };
};
const shot = (page, nome, width) => page.screenshot({ path: join(dir, `${nome}-${FASE}-${width}.png`) });
const pcs = (page) => page.evaluate(() => window.__pcs.filter((p) => p.connectionState !== "closed").length);
const sobre = (page) =>
  page.evaluate(() => {
    const bar = document.querySelector('[aria-label="Chamada em andamento"]');
    if (!bar) return null;
    const r = bar.getBoundingClientRect();
    const hit = [];
    for (const el of document.querySelectorAll("button, a, [role=tab]")) {
      if (bar.contains(el)) continue;
      const o = el.getBoundingClientRect();
      if (o.width === 0 || o.height === 0) continue;
      if (o.left < r.right && o.right > r.left && o.top < r.bottom && o.bottom > r.top) hit.push(el.getAttribute("aria-label") || el.textContent.trim().slice(0, 30));
    }
    return { caixa: [Math.round(r.left), Math.round(r.top), Math.round(r.right), Math.round(r.bottom)], cobre: hit, dentro: r.left >= 0 && r.right <= innerWidth };
  });

for (const width of [1280, 390]) {
  log(`\n== ${width} px`);
  const m1 = await novo(width);
  const post = async (path, data, headers) => (await m1.ctx.request.post(base + path, { data, headers })).json();
  const el = (id, x) => ({ id, type: "rectangle", x, y: 200, width: 160, height: 90, version: 1, versionNonce: 1, isDeleted: false, strokeColor: "#1e1e1e", backgroundColor: "transparent", fillStyle: "solid", strokeWidth: 2, roughness: 0, opacity: 100, angle: 0, seed: 1, groupIds: [], boundElements: [], roundness: null, frameId: null, link: null, locked: false, updated: 1, index: null, strokeStyle: "solid" });
  const id = (await post("/api/scenes", { title: "Chamada e convidado", elements: [el("a", 300), el("b", 560)] })).id;
  const view = await post(`/api/scenes/${id}/shares`, { mode: "view" });
  const edit = await post(`/api/scenes/${id}/shares`, { mode: "edit" });
  const eu = (await (await m1.ctx.request.get(`${base}/api/me`)).json()).user.name;

  await m1.page.goto(`${base}/scene/${id}`);
  await m1.page.getByRole("button", { name: "Compartilhar", exact: true }).waitFor();

  const gv = await novo(width);
  await gv.page.goto(`${base}/s/${view.token}`);
  await gv.page.getByText("Somente leitura").first().waitFor({ state: "attached" });
  const ge = await novo(width);
  await ge.page.goto(`${base}/s/${edit.token}`);
  await ge.page.getByLabel("Seu nome").fill(eu);
  await ge.page.getByRole("button", { name: "Entrar", exact: true }).click();
  await ge.page.getByText("Pode editar").first().waitFor({ state: "attached" });
  await m1.page.waitForTimeout(1500);

  // 1. Presença.
  const presenca = await m1.page.evaluate(() => {
    const pilha = [...document.querySelectorAll("header span[title]")].find((s) => s.querySelector("span.rounded-full"));
    return { titulo: pilha?.getAttribute("title") ?? "", marcados: pilha?.querySelectorAll("[data-guest]").length ?? 0, sozinho: pilha?.querySelector("[role=img]")?.getAttribute("aria-label") ?? "" };
  });
  log(`presença no cabeçalho do membro: "${presenca.titulo}" (círculos de convidado: ${presenca.marcados}; a 390 px: "${presenca.sozinho}")`);
  confere(presenca.titulo.includes("Convidado (convidado)") && presenca.titulo.includes(`${eu} (convidado)`), `o membro vê os dois convidados marcados, e o de nome "${eu}" sai "${eu} (convidado)"`);
  const nomeNoConvidado = await ge.page.evaluate(() => [...document.querySelectorAll("header span[title]")].map((s) => s.getAttribute("title")).join(" | "));
  log(`cabeçalho do convidado que edita: ${nomeNoConvidado}`);
  confere(nomeNoConvidado.includes(`Você (${eu} (convidado))`), "o convidado vê o próprio nome marcado");
  await shot(m1.page, "05-editor-presenca-convidado", width);

  // 2. O convidado não tem chamada.
  for (const [nome, g] of [["leitura", gv], ["edição", ge]]) {
    const botoes = await g.page.getByRole("button", { name: /chamada/i }).count();
    const acesso = await g.page.evaluate(async (u) => (await (await fetch(u, { headers: { "X-Guest-Name": "x" } })).json()), `${base}/api/public/s/${nome === "leitura" ? view.token : edit.token}`);
    confere(botoes === 0, `convidado de ${nome}: nenhum botão de chamada (${botoes})`);
    confere(acesso.access.canCall !== true && (acesso.iceServers ?? []).length === 0, `convidado de ${nome}: canCall=${acesso.access.canCall}, iceServers=${JSON.stringify(acesso.iceServers)}`);
  }
  // 2b. Nem o "Voltar aos desenhos" (#499, #521): o botão do cabeçalho só tem `aria-label`, por isso o papel e o nome, não o texto.
  // O membro, no mesmo desenho, é o controle de que a busca acha o botão.
  const voltar = (page) => page.getByRole("button", { name: "Voltar aos desenhos" }).count();
  confere((await voltar(m1.page)) === 1, `o membro tem o botão "Voltar aos desenhos" (${await voltar(m1.page)})`);
  for (const [nome, g] of [["leitura", gv], ["edição", ge]]) {
    const n = await voltar(g.page);
    confere(n === 0, `convidado de ${nome}: nenhum botão "Voltar aos desenhos" (${n})`);
  }
  await shot(gv.page, "06-link-pode-ver", width);
  await shot(ge.page, "06-link-pode-editar", width);

  // 3. Dois membros em chamada.
  const m2 = await novo(width);
  await m2.page.goto(`${base}/scene/${id}`);
  await m2.page.getByRole("button", { name: "Compartilhar", exact: true }).waitFor();
  const entra = async (page) => {
    if (width >= 768) await page.getByRole("button", { name: "Chamada", exact: true }).click();
    else {
      await page.getByRole("button", { name: "Menu", exact: true }).click();
      await page.getByRole("menuitem", { name: "Entrar na chamada" }).click();
    }
    await page.getByRole("dialog").getByRole("button", { name: "Entrar na chamada" }).click(); // o aviso do endereço IP (#298)
    await page.getByRole("group", { name: "Chamada em andamento" }).waitFor();
  };
  await entra(m1.page);
  await entra(m2.page);
  await m1.page.waitForFunction(() => window.__pcs.some((p) => p.connectionState === "connected"), null, { timeout: 15000 }).catch(() => undefined);
  const estado = async (page) => ({
    pcs: await pcs(page),
    ligado: await page.evaluate(() => window.__pcs.map((p) => p.connectionState).join(",")),
    barra: (await page.getByRole("group", { name: "Chamada em andamento" }).innerText()).replace(/\s+/g, " "),
    com: await page.getByRole("list", { name: "Recebem o seu áudio" }).getAttribute("title").catch(() => null),
  });
  const antesM1 = await estado(m1.page);
  const antesM2 = await estado(m2.page);
  log(`membro 1: ${JSON.stringify(antesM1)}`);
  log(`membro 2: ${JSON.stringify(antesM2)}`);
  confere(antesM1.pcs === 1 && antesM2.pcs === 1, "cada membro abriu uma conexão de mídia, com o outro membro");
  confere(/connected/.test(antesM1.ligado), `a conexão entre os membros ficou "connected" (${antesM1.ligado})`);
  confere(antesM1.com === `Recebem o seu áudio: ${eu}`, `a barra do membro 1 diz com quem há conexão aberta ("${antesM1.com}")`);
  confere((await gv.page.getByRole("group", { name: "Chamada em andamento" }).count()) + (await ge.page.getByRole("group", { name: "Chamada em andamento" }).count()) === 0, "nenhum convidado vê a barra da chamada");
  await shot(m1.page, "05-editor-chamada", width);

  // 4. Os convidados tentam entrar pela própria conexão ao vivo.
  for (const [nome, g] of [["leitura", gv], ["edição", ge]]) {
    const mandou = await g.page.evaluate(async () => {
      const ws = window.__ws.at(-1);
      const ids = window.__hello.peers.map((p) => p.id);
      const pc = new window.__RTC();
      pc.addTransceiver("audio");
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      const send = (m) => ws.send(JSON.stringify(m));
      send({ t: "call", on: true, muted: false });
      for (const to of ids) {
        send({ t: "call", to, on: true, muted: false });
        send({ t: "rtc", to, desc: pc.localDescription });
        send({ t: "rtc", to, cand: { candidate: "candidate:1 1 udp 2113937151 192.0.2.1 54321 typ host", sdpMid: "0", sdpMLineIndex: 0 } });
      }
      send({ t: "rtc", desc: pc.localDescription });
      return { para: ids.length, aberta: ws.readyState === 1 };
    });
    log(`convidado de ${nome}: mandou anúncio e oferta a ${mandou.para} conexões (conexão ao vivo aberta: ${mandou.aberta})`);
  }
  await m1.page.waitForTimeout(2500);
  const depoisM1 = await estado(m1.page);
  const depoisM2 = await estado(m2.page);
  log(`membro 1 depois: ${JSON.stringify(depoisM1)}`);
  log(`membro 2 depois: ${JSON.stringify(depoisM2)}`);
  const idsMembros = [await m1.page.evaluate(() => window.__hello.id), await m2.page.evaluate(() => window.__hello.id)];
  const deConvidado = async (page) => page.evaluate((membros) => window.__got.filter((g) => !membros.includes(g.from)).length, idsMembros);
  const recebidoM1 = await deConvidado(m1.page);
  const recebidoM2 = await deConvidado(m2.page);
  confere(depoisM1.pcs === 1 && depoisM2.pcs === 1, `nenhum membro abriu conexão de mídia com convidado (membro 1: ${depoisM1.pcs}, membro 2: ${depoisM2.pcs})`);
  confere(recebidoM1 === 0 && recebidoM2 === 0, `nenhuma mensagem de chamada de convidado chegou aos membros (${recebidoM1} e ${recebidoM2})`);
  confere(depoisM1.barra === antesM1.barra.replace(/\d\d:\d\d/, depoisM1.barra.match(/\d\d:\d\d/)?.[0] ?? "") && depoisM1.com === antesM1.com, `a barra do membro 1 continua igual ("${depoisM1.barra}")`);
  const gvGot = await gv.page.evaluate(() => window.__got.length);
  const geGot = await ge.page.evaluate(() => window.__got.length);
  confere(gvGot === 0 && geGot === 0, `os convidados não receberam sinalização da chamada (leitura: ${gvGot}, edição: ${geGot})`);
  const audios = async (g) => g.page.evaluate(() => window.__pcs.filter((p) => p.getReceivers?.().some((r) => r.track?.kind === "audio" && r.track.readyState === "live" && p.connectionState === "connected")).length);
  confere((await audios(gv)) === 0 && (await audios(ge)) === 0, "nenhum convidado tem conexão de mídia ligada recebendo áudio");

  // Tela: o membro 1 compartilha; só o outro membro vê.
  if (width >= 768) {
    await m1.page.getByRole("button", { name: "Compartilhar tela" }).click();
    // O rótulo da janela da tela; o canvas do editor tem um texto parecido e não conta.
    const tela = (page) => page.locator("span", { hasText: /^Tela de / });
    const viu = await tela(m2.page).first().waitFor({ timeout: 8000 }).then(() => true, () => false);
    const pintou = viu && (await m2.page.waitForFunction(() => [...document.querySelectorAll("video")].some((v) => v.videoWidth > 0), null, { timeout: 8000 }).then(() => true, () => false));
    log(`compartilhar tela: o membro 2 ${viu ? `vê "${await tela(m2.page).first().innerText()}"${pintou ? ", com imagem" : ", sem imagem"}` : "não viu a tela (o Chromium sem janela pode não ter o que capturar)"}`);
    const telaConvidado = (await tela(gv.page).count()) + (await tela(ge.page).count()) + (await gv.page.locator("video").count()) + (await ge.page.locator("video").count());
    confere(telaConvidado === 0, `nenhum convidado vê a tela compartilhada (${telaConvidado})`);
    if (viu) await shot(m2.page, "05-editor-chamada-tela-de-outro", width);
    if (viu) await m1.page.getByRole("button", { name: "Parar de compartilhar tela" }).click().catch(() => undefined);
  }

  // 6. A barra em larguras médias, com o painel fechado e aberto.
  if (width === 1280) {
    for (const w of [768, 900, 1100, 1280]) {
      await m1.page.setViewportSize({ width: w, height: 800 });
      for (const painel of ["fechado", "aberto"]) {
        if (painel === "aberto") {
          if (w >= 768) await m1.page.getByRole("button", { name: "Comentários", exact: true }).click();
        }
        await m1.page.waitForTimeout(400);
        const s = await sobre(m1.page);
        confere(s && s.cobre.length === 0 && s.dentro, `barra da chamada a ${w} px, painel ${painel}: caixa ${JSON.stringify(s?.caixa)}, cobre ${JSON.stringify(s?.cobre)}`);
        await shot(m1.page, `05-editor-chamada-painel-${painel}`, w);
        if (painel === "aberto") await m1.page.getByRole("button", { name: "Comentários", exact: true }).click();
      }
    }
    await m1.page.setViewportSize({ width, height: 800 });
  } else {
    const s = await sobre(m1.page);
    confere(s && s.cobre.length === 0 && s.dentro, `barra da chamada a ${width} px: caixa ${JSON.stringify(s?.caixa)}, cobre ${JSON.stringify(s?.cobre)}`);
  }

  // Sair: a barra some nos dois membros e as conexões fecham.
  await m2.page.getByRole("button", { name: "Sair da chamada" }).click();
  await m1.page.waitForTimeout(800);
  const sozinho = await estado(m1.page);
  confere(sozinho.pcs === 0 && sozinho.com === null, `o membro 2 saiu: o membro 1 fica sem conexão aberta e a barra diz "${sozinho.barra}"`);
  await m1.page.getByRole("button", { name: "Sair da chamada" }).click();
  confere((await m1.page.getByRole("group", { name: "Chamada em andamento" }).count()) === 0, "o membro 1 saiu: a barra some");

  // 5. Comentário e versão de convidado, vistos pelo membro.
  const hdr = { "X-Guest-Name": eu };
  await m1.ctx.request.post(`${base}/api/public/s/${edit.token}/comments`, { data: { body: "Comentário de quem entrou pelo link", x: 380, y: 240 }, headers: hdr });
  await m1.ctx.request.post(`${base}/api/scenes/${id}/comments`, { data: { body: "Comentário de quem tem conta", x: 640, y: 240 } });
  await m1.page.reload();
  await m1.page.getByRole("button", { name: "Compartilhar", exact: true }).waitFor();
  const abre = async (rotulo, noMenu) => {
    const botao = m1.page.getByRole("button", { name: rotulo, exact: true });
    if (await botao.isVisible().catch(() => false)) return botao.click();
    await m1.page.getByRole("button", { name: "Menu", exact: true }).click();
    await m1.page.getByRole("menuitem", { name: noMenu }).click();
  };
  await abre("Comentários", "Comentários");
  await m1.page.getByText("Comentário de quem entrou pelo link").first().waitFor();
  const selos = await m1.page.evaluate(() => [...document.querySelectorAll("strong")].filter((s) => s.parentElement?.textContent?.includes("convidado")).map((s) => s.parentElement.textContent.replace(/\s+/g, " ").trim()));
  log(`painel de comentários: ${JSON.stringify(selos)}`);
  const linhaMembro = await m1.page.evaluate(() => [...document.querySelectorAll("strong")].map((s) => s.parentElement.textContent.replace(/\s+/g, " ").trim()).filter((t) => !t.includes("convidado")).length);
  confere(selos.length >= 1 && selos.every((t) => t.startsWith(`${eu} convidado`)) && linhaMembro >= 1, "o comentário do convidado tem o selo; o do membro, não");
  await shot(m1.page, "05-editor-comentarios", width);
  await abre("Comentários", "Comentários");
  // A versão é vista num desenho que só o convidado mudou. O app guarda um ponto automático a cada 10 minutos, com o
  // nome de quem fez a primeira mudança: no desenho de cima ele é do membro, cujo editor grava ao abrir (#553).
  const soDele = (await post("/api/scenes", { title: "Versão de convidado", elements: [el("a", 300)] })).id;
  const link = await post(`/api/scenes/${soDele}/shares`, { mode: "edit" });
  const grava = await m1.ctx.request.put(`${base}/api/public/s/${link.token}/content`, { data: { elements: [el("c", 820)] }, headers: { "X-Guest-Name": "Bia Lima" } });
  confere(grava.status() === 200, `o convidado grava pelo link de edição (${grava.status()})`);
  await m1.page.goto(`${base}/scene/${soDele}`);
  await m1.page.getByRole("button", { name: "Compartilhar", exact: true }).waitFor();
  await abre("Histórico", "Histórico de versões");
  const versao = await m1.page.getByText(/Bia Lima\s*convidado/).first().waitFor({ timeout: 5000 }).then(() => true, () => false);
  confere(versao, 'o histórico mostra a versão de "Bia Lima" com o selo "convidado"');
  await shot(m1.page, "05-editor-historico", width);
  await m1.page.keyboard.press("Escape");

  for (const s of [id, soDele]) await m1.ctx.request.delete(`${base}/api/scenes/${s}?permanent=1`).catch(() => undefined);
  for (const c of [m1, m2, gv, ge]) await c.ctx.close();
}
await b.close();
log(falhas ? `\n${falhas} FALHA(S)` : "\ntodas as conferências ok");
process.exit(falhas ? 1 : 0);
