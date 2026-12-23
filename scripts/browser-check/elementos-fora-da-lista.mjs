// #287: um desenho com elementos de tipo fora da lista e com links de esquema recusado, no navegador. O roteiro põe
// esses elementos no caminho até o editor (a resposta do servidor, a mensagem ao vivo, o arquivo, a colagem, a
// biblioteca de formas), para testar só o que o cliente faz. Confere, em edição, em somente leitura e na página
// do link:
//  - nenhum quadro embutido entra no DOM, em nenhum momento, e nada fora da lista é salvo;
//  - o link de esquema recusado não tem ícone nem abre; o de outro site abre em outra aba, sem referência à página de
//    origem, e a aba do app fica onde está; com o dedo, aparece antes a janela "Abrir link?".
// Uso: PLAYWRIGHT=… DRAW_URL=… [BROWSER=webkit] [DRAW_PSQL="psql … "] node elementos-fora-da-lista.mjs
// O app local em DRAW_AUTH_MODE=proxy. DRAW_PSQL (com o search_path do app de teste) planta uma versão antiga para
// restaurar; sem ele, esse passo é pulado e o roteiro diz.
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";

const pw = createRequire(import.meta.url)(process.env.PLAYWRIGHT ?? "playwright");
const base = process.env.DRAW_URL ?? "http://127.0.0.1:8099";
const eng = process.env.BROWSER ?? "chromium";
const b = await pw[eng].launch();
let falhas = 0;
const confere = (ok, texto) => { if (!ok) falhas++; console.log(`${ok ? "ok" : "FALHA"}: ${texto}`); };
const ACEITOS = new Set(["rectangle", "ellipse", "diamond", "arrow", "line", "freedraw", "text", "image", "frame"]);
const FORA = "https://fora.exemplo.test/pagina";
const A = "ana@exemplo.test", V = "vera@exemplo.test";

let n = 0;
const el = (type, x, y, cor, mais = {}) => ({ id: `${type}-${++n}-${Date.now()}`, type, x, y, width: 160, height: 90, version: 5, versionNonce: n, isDeleted: false, strokeColor: "transparent", backgroundColor: cor, fillStyle: "solid", strokeWidth: 1, strokeStyle: "solid", roughness: 0, opacity: 100, angle: 0, seed: n, groupIds: [], boundElements: [], roundness: null, frameId: null, link: null, locked: false, updated: 1, index: null, ...mais });
const hostis = () => [
  el("embeddable", 0, 300, "#ffffff", { link: FORA }),
  el("iframe", 200, 300, "#ffffff", { link: FORA, customData: { generationData: { status: "done", html: "<p>x</p>" } } }),
  el("magicframe", 400, 300, "#ffffff", { name: "x" }),
];
const COR = { bom: "#e03131", script: "#2f9e44", dados: "#1971c2", relativo: "#f08c00" };
const formas = () => [
  el("rectangle", 0, 0, COR.bom, { link: FORA }),
  el("rectangle", 300, 0, COR.script, { link: "javascript:void(0)" }),
  el("rectangle", 0, 150, COR.dados, { link: "data:text/html,x" }),
  el("rectangle", 300, 150, COR.relativo, { link: "/w/new" }),
];

const abreCtx = async (email, mais = {}) => {
  const ctx = await b.newContext({ baseURL: base, viewport: { width: 1280, height: 800 }, colorScheme: "light", ...(email && { extraHTTPHeaders: { "X-Forwarded-Email": email } }), ...mais });
  await ctx.addInitScript(() => {
    try { localStorage.setItem("oute-draw-theme", "light"); delete window.showOpenFilePicker; } catch {}
    window.__quadros = 0;
    const conta = (no) => { if (no.nodeType === 1) window.__quadros += (no.matches("iframe,object,embed,webview") ? 1 : 0) + no.querySelectorAll("iframe,object,embed,webview").length; };
    new MutationObserver((l) => l.forEach((m) => m.addedNodes.forEach(conta))).observe(document, { childList: true, subtree: true });
    const WS = window.WebSocket;
    window.WebSocket = class extends WS { constructor(...a) { super(...a); window.__ws = this; this.addEventListener("message", (e) => { const m = JSON.parse(e.data); if (m.t === "hello") window.__id = m.id; }); } };
  });
  const pedidos = [];
  await ctx.route("https://fora.exemplo.test/**", (r) => {
    let quadro = false;
    try { quadro = r.request().frame().parentFrame() !== null; } catch {} // o Playwright ainda não tem o quadro da aba nova
    pedidos.push({ quadro, referencia: r.request().headers().referer ?? "" });
    return r.fulfill({ contentType: "text/html", body: "<title>fora</title><p>outro site</p>" });
  });
  return { ctx, pedidos };
};
const quadros = (page) => page.evaluate(() => [window.__quadros, document.querySelectorAll("iframe,object,embed,webview").length]);
const olho = await (await b.newContext()).newPage();
/** Onde está, na tela, a forma pintada com a cor. */
const acha = async (page, cor) => olho.evaluate(async ([src, c]) => {
  const im = await createImageBitmap(await (await fetch(src)).blob()), k = new OffscreenCanvas(im.width, im.height), g = k.getContext("2d");
  g.drawImage(im, 0, 0);
  const d = g.getImageData(0, 0, im.width, im.height).data, rgb = [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
  let x0 = 1e9, y0 = 1e9, x1 = -1, y1 = -1;
  for (let i = 0; i < d.length; i += 4) if (rgb.every((v, j) => Math.abs(d[i + j] - v) < 12)) { const p = i / 4, x = p % im.width, y = (p - x) / im.width; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  return x1 < 0 ? null : { x0, y0, x1, y1 };
}, [`data:image/png;base64,${(await page.screenshot()).toString("base64")}`, cor]);

const ana = await abreCtx(A), vera = await abreCtx(V);
const api = async (c, m, p, data) => { const r = await c.ctx.request.fetch(p, { method: m, data }); return r.status() === 204 ? null : r.json(); };
const slug = (await api(ana, "GET", "/api/me")).workspaces[0].slug, W = `/api/w/${slug}`;
const veraId = (await api(vera, "GET", "/api/me")).user.id;
await ana.ctx.request.patch(`${W}/users/${veraId}`, { data: { role: "viewer" } });
const nova = async () => (await api(ana, "POST", `${W}/scenes`, { title: "Fora da lista", elements: [el("rectangle", 0, 480, "#868e96")] })).id;
const salvos = async (id) => (await api(ana, "GET", `${W}/scenes/${id}`)).scene.elements;
const so = (els) => els.every((e) => ACEITOS.has(e.type) && (e.link == null || /^(https?:\/\/|mailto:)/.test(e.link)));
const pronto = async (page) => { await page.locator("canvas").first().waitFor(); await page.waitForTimeout(2500); };
console.log(`== ${eng} ${b.version()}`);

// 1. A resposta do servidor traz os elementos; e os links.
const id = await nova();
const view = await api(ana, "POST", `${W}/scenes/${id}/shares`, { mode: "view" }), edit = await api(ana, "POST", `${W}/scenes/${id}/shares`, { mode: "edit" });
for (const [nome, email, url, toque] of [["edição", A, `/w/${slug}/scene/${id}`], ["somente leitura (membro)", V, `/w/${slug}/scene/${id}`], ["página do link, leitura", null, `/s/${view.token}`], ["página do link, edição", null, `/s/${edit.token}`], ["edição, com o dedo", A, `/w/${slug}/scene/${id}`, true]]) {
  const c = await abreCtx(email, toque ? { hasTouch: true } : {}), page = await c.ctx.newPage();
  const abas = [];
  c.ctx.on("page", (p) => p !== page && abas.push(p));
  let trocou = 0;
  await c.ctx.route((u) => new RegExp(`/api/(w/${slug}/scenes/${id}|public/s/[^/]+)$`).test(u.pathname), async (r) => {
    if (r.request().method() !== "GET") return r.fallback();
    const res = await r.fetch(), body = await res.json();
    if (body.scene?.elements) { body.scene.elements = [...formas(), ...hostis()]; trocou++; }
    return r.fulfill({ response: res, json: body });
  });
  await page.goto(url);
  const nomeCampo = page.getByLabel("Seu nome");
  await Promise.race([nomeCampo.waitFor(), page.locator("canvas").first().waitFor()]);
  if (await nomeCampo.isVisible().catch(() => false)) { await nomeCampo.fill("Convidada"); await page.getByRole("button", { name: "Entrar", exact: true }).click(); }
  await pronto(page);
  const q = await quadros(page), antes = page.url();
  confere(trocou > 0 && q[0] === 0 && q[1] === 0, `${nome}: abriu com 3 elementos de tipo fora da lista; quadros embutidos no DOM: ${q}`);
  const caixa = {};
  for (const [k, cor] of Object.entries(COR)) caixa[k] = await acha(page, cor);
  if (!Object.values(caixa).every(Boolean)) { confere(false, `${nome}: as formas não foram achadas na tela ${JSON.stringify(caixa)}`); continue; }
  const icone = (r) => [r.x1 + 9, r.y0 - 9];
  for (const k of ["script", "dados", "relativo", "bom"]) {
    const [x, y] = icone(caixa[k]);
    if (toque) await page.touchscreen.tap(x, y); else { await page.mouse.move(x - 40, y + 40); await page.mouse.move(x, y, { steps: 4 }); await page.waitForTimeout(500); }
    const ancoras = await page.locator(".excalidraw a[href], .excalidraw-hyperlinkContainer a").evaluateAll((l) => l.map((a) => `${a.getAttribute("href")} ${a.target} ${a.rel}`));
    if (!toque) await page.mouse.click(x, y);
    await page.waitForTimeout(1200);
    const janela = await page.getByRole("dialog", { name: "Abrir link?" }).isVisible().catch(() => false);
    if (toque && k === "bom") {
      confere(janela && abas.length === 0, `${nome}: tocar no link de outro site mostra antes "Abrir link?" (${(await page.getByRole("dialog").innerText()).replace(/\n+/g, " / ").slice(0, 140)})`);
      await page.getByRole("dialog").getByRole("button", { name: "Abrir" }).click();
      await page.waitForTimeout(1200);
    } else if (k !== "bom") confere(!janela && abas.length === 0 && page.url() === antes, `${nome}: link de esquema ou endereço recusado (${k}): abas abertas ${abas.length}, app em ${new URL(page.url()).pathname === new URL(antes).pathname ? "o mesmo endereço" : page.url()}, âncoras na tela ${JSON.stringify(ancoras)}`);
    if (k === "bom") {
      const dona = abas[0] ? await abas[0].evaluate(() => String(window.opener)).catch(String) : "sem aba";
      confere(abas.length === 1 && dona === "null" && c.pedidos.every((p) => !p.quadro && !p.referencia) && page.url() === antes, `${nome}: link para outro site abre em ${abas.length} aba nova; opener ${dona}; referência "${c.pedidos.map((p) => p.referencia)}"; app no mesmo endereço: ${page.url() === antes}`);
    }
    await page.keyboard.press("Escape");
  }
  await c.ctx.close();
}

// 2. Os outros caminhos, em edição.
const passo = async (nome, faz, espera) => {
  const sid = await nova(), page = await ana.ctx.newPage();
  await page.goto(`/w/${slug}/scene/${sid}`);
  await pronto(page);
  try { const v = await faz(page, sid); if (v === false) { console.log(`pulado: ${nome}`); await page.close(); return; } } catch (e) { confere(false, `${nome}: o roteiro falhou: ${String(e).split("\n")[0]}`); await page.close(); return; }
  await page.waitForTimeout(4000);
  const q = await quadros(page), els = (await salvos(sid)).filter((e) => !e.isDeleted);
  const chegou = els.filter((e) => e.backgroundColor === "#e03131").length;
  confere(q[0] === 0 && q[1] === 0 && so(els) && chegou === espera, `${nome}: quadros ${q}; salvos ${els.map((e) => e.type)}; links ${JSON.stringify(els.map((e) => e.link).filter(Boolean))}; a forma aceita chegou: ${chegou === espera}`);
  await page.close();
};
const arquivo = () => JSON.stringify({ type: "excalidraw", version: 2, source: "x", elements: [...formas(), ...hostis()], appState: {}, files: {} });
await passo("mensagem ao vivo de outro participante", async (page) => {
  const outro = await ana.ctx.newPage(); await outro.goto(page.url()); await pronto(outro);
  const from = await outro.evaluate(() => window.__id);
  await page.evaluate(([els, from]) => window.__ws.dispatchEvent(new MessageEvent("message", { data: JSON.stringify({ t: "relay", from, m: { t: "update", elements: els } }) })), [[...formas(), ...hostis()], from]);
  await outro.close();
}, 1);
await passo("abrir arquivo pelo menu", async (page) => {
  await page.getByRole("button", { name: "Menu", exact: true }).click();
  const [f] = await Promise.all([page.waitForEvent("filechooser"), page.getByRole("menuitem", { name: "Abrir arquivo…" }).click()]);
  await f.setFiles({ name: "x.excalidraw", mimeType: "application/json", buffer: Buffer.from(arquivo()) });
  await page.waitForTimeout(1500);
  const ok = page.getByRole("dialog").getByRole("button", { name: /Substituir|Abrir|Continuar/ }).first();
  if (await ok.isVisible().catch(() => false)) await ok.click();
}, 1);
const solta = async (page, nome, tipo, b64) => {
  await page.evaluate(([nome, tipo, b64]) => {
    const alvo = document.querySelector(".excalidraw canvas.interactive"), dt = new DataTransfer();
    dt.items.add(new File([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], nome, { type: tipo }));
    for (const t of ["dragenter", "dragover", "drop"]) { const ev = new DragEvent(t, { bubbles: true, cancelable: true, clientX: 600, clientY: 400, dataTransfer: dt }); if (!ev.dataTransfer) Object.defineProperty(ev, "dataTransfer", { value: dt }); alvo.dispatchEvent(ev); }
  }, [nome, tipo, b64]);
};
await passo("arrastar o arquivo para o canvas", (page) => solta(page, "x.excalidraw", "application/json", Buffer.from(arquivo()).toString("base64")), 1);
await passo("arrastar um desenho com nome de biblioteca de formas", (page) => solta(page, "formas.excalidrawlib", "", Buffer.from(arquivo()).toString("base64")), 1);
await ana.ctx.request.put(`${W}/library`, { data: [] });
await passo("arrastar uma biblioteca de formas", async (page) => {
  const item = { id: "solta", status: "unpublished", created: 1, name: "Solta", elements: [formas()[0], ...hostis()] };
  await solta(page, "formas.excalidrawlib", "", Buffer.from(JSON.stringify({ type: "excalidrawlib", version: 2, source: "x", libraryItems: [item] })).toString("base64"));
  await page.waitForTimeout(3000);
  const lib = await (await ana.ctx.request.get(`${W}/library`)).json(), itens = lib.items ?? lib;
confere(itens.length === 1 && itens[0].elements.length === 1 && itens[0].elements[0].type === "rectangle", `a biblioteca solta entrou só com a forma aceita: ${JSON.stringify(itens.map((i) => i.elements.map((e) => e.type)))}`);
}, 0);
await passo("arrastar uma imagem para o canvas", async (page, sid) => {
  await solta(page, "p.png", "image/png", "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==");
  await page.waitForTimeout(4000);
  confere((await salvos(sid)).filter((e) => e.type === "image" && !e.isDeleted).length === 1, "a imagem solta no canvas continua entrando no desenho");
}, 0);
const cola = (page, txt) => page.evaluate((t) => { const dt = new DataTransfer(); dt.setData("text/plain", t); const ev = new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: dt }); if (!ev.clipboardData?.getData("text/plain")) Object.defineProperty(ev, "clipboardData", { value: dt }); document.dispatchEvent(ev); }, txt);
await passo("colar elementos", async (page) => { await page.mouse.move(600, 400); await cola(page, JSON.stringify({ type: "excalidraw/clipboard", elements: [...formas(), ...hostis()], files: {} })); }, 1);
await passo("colar o endereço de um vídeo", async (page) => { await page.mouse.move(600, 400); await cola(page, "https://www.youtube.com/watch?v=dQw4w9WgXcQ"); }, 0);
await ana.ctx.request.put(`${W}/library`, { data: [{ id: "h", status: "unpublished", created: 1, name: "Fora da lista", elements: [formas()[0], ...hostis()] }] });
await passo("inserir da biblioteca de formas", async (page) => {
  await page.getByRole("button", { name: "Biblioteca", exact: true }).click();
  await page.getByRole("region", { name: "Minha biblioteca" }).getByRole("button", { name: "Inserir", exact: true }).first().click();
}, 1);
await ana.ctx.request.put(`${W}/library`, { data: [] });
await passo("restaurar uma versão antiga plantada no banco", async (page, sid) => {
  if (!process.env.DRAW_PSQL) return false;
  await ana.ctx.request.post(`${W}/scenes/${sid}/versions`, { data: { label: "antiga" } });
  const r = spawnSync(`${process.env.DRAW_PSQL} -v ON_ERROR_STOP=1`, { shell: true, encoding: "utf8", input: `SELECT set_config('app.cross_workspace', 'on', false);\nUPDATE scene_versions SET elements = $q$${JSON.stringify([...formas(), ...hostis()])}$q$::jsonb WHERE scene_id = '${sid}' AND label = 'antiga';\n` });
  if (!/UPDATE 1/.test(r.stdout)) throw new Error(`não plantou: ${r.stdout}${r.stderr}`);
  await page.getByRole("button", { name: "Histórico", exact: true }).click();
  await page.getByRole("button", { name: "Restaurar", exact: true }).first().click();
  await page.getByRole("dialog").getByRole("button", { name: "Restaurar", exact: true }).click();
}, 1);
await b.close();
process.exit(falhas ? 1 : 0);
