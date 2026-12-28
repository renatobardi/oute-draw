// As listas do workspace se atualizam sozinhas (#496): duas pessoas no app local, cada uma na sua sessão.
// Pede o app em `DRAW_AUTH_MODE=proxy`, com `DRAW_ADMIN_EMAILS=ana@exemplo.test`, num banco vazio.
//   node scripts/browser-check/listas-sozinhas.mjs [pedidos|capturas|sessoes|carregar-mais]
// `pedidos`: quantos pedidos à API uma aba parada faz em 120 s. `capturas`: as telas com dados fixos
// (DRAW_FASE=antes|depois). `sessoes`: o que uma muda aparece na outra, e quando nada sai.
// `carregar-mais`: só o passo da Auditoria (`DRAW_LATENCIA` em ms, `DRAW_VEZES`), que `sessoes` também faz.
import { base, engine, launch, log, shot, widths } from "./lib.mjs";

const [ANA, BIA] = ["ana@exemplo.test", "bia@exemplo.test"];
const what = process.argv[2] ?? "sessoes";
const phase = process.env.DRAW_FASE ?? "depois";
const pr = process.env.DRAW_PR ?? "0";
const browser = await launch();

const person = async (email, width = 1280) => {
  const ctx = await browser.newContext({ viewport: { width, height: width < 500 ? 844 : 800 }, extraHTTPHeaders: { "X-Forwarded-Email": email } });
  // O status que a página recebeu: o Playwright do WebKit relata 200 onde a página recebeu 304.
  await ctx.addInitScript(() => {
    const real = window.fetch;
    window.__pedidos = [];
    window.fetch = async (url, init) => {
      const r = await real(url, init);
      window.__pedidos.push(`${r.status} ${url}`);
      return r;
    };
  });
  const page = await ctx.newPage();
  const seen = [];
  const errors = [];
  page.on("response", (r) => r.url().includes("/api/") && seen.push(`${r.status()} ${new URL(r.url()).pathname}${new URL(r.url()).search}`));
  page.on("pageerror", (e) => errors.push(e.message));
  const call = async (method, path, data) => {
    const r = await ctx.request.fetch(base + path, { method, data });
    if (!r.ok()) throw new Error(`${method} ${path}: ${r.status()}`);
    const text = await r.text();
    return text ? JSON.parse(text) : null;
  };
  return { ctx, page, seen, errors, call };
};
const ok = (cond, text) => {
  log(`${cond ? "ok " : "FALHOU "} ${text}`);
  if (!cond) process.exitCode = 1;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const ana = await person(ANA);
const me = await ana.call("GET", "/api/me");
const slug = me.workspaces[0].slug;
const api = (path) => `/api/w/${slug}${path}`;
const go = async (p, path = "") => {
  await p.page.goto(`${base}/w/${slug}${path}`);
  await p.page.locator("h1").first().waitFor();
  await p.page.waitForLoadState("networkidle");
};

// "Carregar mais" clicado com a atualização da primeira página no ar: nenhuma linha some do meio.
async function loadMore(other, run) {
  const latency = Number(process.env.DRAW_LATENCIA ?? 250);
  const times = Number(process.env.DRAW_VEZES ?? 3);
  const seed = await other.call("GET", api("/audit"));
  for (let i = seed.events.length; i < 60; i++) await other.call("POST", api("/tokens"), { name: `Aud ${run} ${i}`, scopes: ["read"], days: 7 }).then((r) => other.call("DELETE", api(`/tokens/${r.token.id}`)));
  const slow = await person(ANA);
  await go(slow, "/auditoria");
  await slow.ctx.route("**/api/w/**", async (route) => {
    await sleep(latency);
    await route.continue();
  });
  for (let i = 0; i < times; i++) {
    await go(slow, "/auditoria");
    await other.call("POST", api("/invites"), { email: `mais-${i}-${run}@exemplo.test`, role: "viewer" });
    await slow.page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await sleep(80);
    await slow.page.getByRole("button", { name: "Carregar mais" }).click();
    await sleep(1_500);
    const shown = await slow.page.locator("tbody tr time").evaluateAll((l) => l.map((e) => e.getAttribute("datetime")));
    const all = [];
    for (let before = ""; ; ) {
      const p = await other.call("GET", api(`/audit${before ? `?before=${encodeURIComponent(before)}` : ""}`));
      all.push(...p.events.map((e) => e.at));
      if (!p.next || all.length > shown.length) break;
      before = p.next;
    }
    // A tela pode não ter o evento novo, no topo; o que mostra tem de ser um trecho sem buraco.
    const from = all.indexOf(shown[0]);
    const whole = from >= 0 && shown.every((at, k) => at === all[from + k]);
    ok(shown.length > 50 && whole, `"Carregar mais" com a atualização no ar (+${latency} ms), vez ${i + 1}: ${shown.length} linhas, ${whole ? "sem buraco" : "COM buraco"}`);
  }
  await slow.ctx.close();
}

if (what === "carregar-mais") await loadMore(await person(ANA), Date.now().toString(36));

if (what === "pedidos") {
  await go(ana);
  ana.seen.length = 0;
  await sleep(121_000);
  log(`${engine} ${phase}: ${ana.seen.length} pedidos em 121 s`);
  log([...ana.seen].sort().join("\n"));
}

if (what === "capturas") {
  const scenes = await ana.call("GET", api("/scenes"));
  if (!scenes.length) {
    const c = await ana.call("POST", api("/collections"), { name: "Arquitetura" });
    await ana.call("POST", api("/scenes"), { title: "Fluxo de entrada", collectionId: c.id });
    await ana.call("POST", api("/scenes"), { title: "Mapa de serviços" });
    const gone = await ana.call("POST", api("/scenes"), { title: "Rascunho antigo" });
    await ana.call("DELETE", api(`/scenes/${gone.id}`));
    await ana.call("POST", api("/invites"), { email: "caio@exemplo.test", role: "viewer" });
    await ana.call("POST", api("/tokens"), { name: "Agente de teste", scopes: ["read"], days: 90 });
  }
  const screens = [["03-workspace-grade", ""], ["03-workspace-lixeira", "/lixeira"], ["03-workspace-membros", "/membros"], ["tokens", "/tokens"], ["auditoria", "/auditoria"], ["sem-colecao", "/sem-colecao"]];
  screens.push(["colecao", `/colecao/${(await ana.call("GET", api("/collections")))[0].id}`]);
  for (const width of widths) {
    const p = await person(ANA, width);
    for (const [name, path] of screens) {
      await go(p, path);
      await sleep(600);
      await shot(p.page, pr, `${name}-${phase}-${width}`);
    }
    ok(!p.errors.length, `sem erro na página a ${width} px ${p.errors.join("; ")}`);
    await p.ctx.close();
  }
}

if (what === "sessoes") {
  const bia = await person(BIA);
  await bia.call("GET", "/api/me");
  await go(ana);
  const run = Date.now().toString(36);

  // Um desenho criado pela outra aparece em até 30 s, sem recarregar.
  await ana.page.evaluate(() => (window.__mesma = true));
  const title = `Da Bia ${run}`;
  let t = Date.now();
  await bia.call("POST", api("/scenes"), { title });
  await ana.page.getByRole("link", { name: title, exact: true }).waitFor({ timeout: 32_000 });
  ok(await ana.page.evaluate(() => window.__mesma === true), `desenho da Bia na lista da Ana em ${((Date.now() - t) / 1000).toFixed(1)} s, sem recarregar`);

  // Sem mudança no servidor: 304, nada é refeito, o foco e a rolagem ficam.
  await ana.page.setViewportSize({ width: 1280, height: 320 });
  await ana.page.getByRole("link", { name: title, exact: true }).focus();
  await ana.page.evaluate(() => window.scrollTo(0, 100));
  await sleep(31_000);
  await ana.page.evaluate(() => {
    window.__mudancas = 0;
    new MutationObserver((l) => (window.__mudancas += l.length)).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true });
  });
  const before = await ana.page.evaluate(() => [window.scrollY, document.activeElement?.textContent]);
  await ana.page.evaluate(() => (window.__pedidos.length = 0));
  await sleep(31_000);
  const after = await ana.page.evaluate(() => [window.scrollY, document.activeElement?.textContent]);
  const lists = await ana.page.evaluate(() => window.__pedidos.filter((s) => !/notifications|\/api\/me$/.test(s)));
  ok(lists.length >= 5 && lists.every((s) => s.startsWith("304")), `ciclo sem mudança: ${lists.join(" | ")}`);
  const changes = await ana.page.evaluate(() => window.__mudancas);
  // O texto "há N min" não muda sozinho; o que se mexer aqui é a tela refeita.
  ok(changes === 0, `mudanças no documento durante o ciclo: ${changes}`);
  ok(JSON.stringify(before) === JSON.stringify(after), `foco e rolagem: ${JSON.stringify(before)} → ${JSON.stringify(after)}`);
  await ana.page.setViewportSize({ width: 1280, height: 800 });
  await ana.page.evaluate(() => (document.activeElement?.blur(), window.scrollTo(0, 0)));

  // A volta do foco pede na hora.
  t = `Foco ${run}`;
  await bia.call("POST", api("/scenes"), { title: t });
  await ana.page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await ana.page.getByRole("link", { name: t, exact: true }).waitFor({ timeout: 5_000 });
  ok(true, "com o foco de volta, aparece na hora");

  // Janela, menu, aba oculta e busca em digitação: nada sai. O relógio da página é adiantado.
  const clock = await person(ANA);
  await clock.page.clock.install();
  await go(clock);
  const silent = async (label) => {
    await clock.page.waitForTimeout(300);
    clock.seen.length = 0;
    await clock.page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await clock.page.clock.runFor(30_000);
    await clock.page.waitForTimeout(500);
    // O sino e a conta (relida no foco, `WorkspaceRoute`) já existiam e não são deste ciclo.
    const lists = clock.seen.filter((s) => !/notifications|\/api\/me$/.test(s));
    ok(lists.length === 0, `${label}: ${lists.length} pedido(s) de lista ${lists.join(" | ")}`);
  };
  const talks = async (label) => {
    clock.seen.length = 0;
    await clock.page.clock.runFor(30_000);
    await clock.page.waitForTimeout(800);
    ok(clock.seen.some((s) => s.includes("/scenes")), `${label}: o ciclo voltou`);
  };
  await talks("parada");
  await clock.page.getByRole("button", { name: "Novo desenho" }).first().click();
  await silent("janela Novo desenho aberta");
  await clock.page.keyboard.press("Escape");
  await talks("janela fechada com Esc");
  await clock.page.getByRole("button", { name: /^Ações de / }).first().click();
  await silent("menu de ações aberto");
  await clock.page.keyboard.press("Escape");
  await clock.page.getByRole("button", { name: /^Menções/ }).click();
  await silent("menções abertas");
  await clock.page.keyboard.press("Escape");
  await clock.page.evaluate(() => {
    Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await silent("aba oculta (document.hidden simulado)");
  await clock.page.evaluate(() => delete document.hidden);
  await talks("aba de volta");
  // Digitando: uma tecla a cada 2 s durante 40 s.
  const search = clock.page.getByRole("searchbox", { name: "Buscar desenhos" });
  clock.seen.length = 0;
  for (let i = 0; i < 20; i++) {
    await search.press(i % 2 ? "Backspace" : "a");
    await clock.page.clock.runFor(2_000);
    await clock.page.waitForTimeout(150);
  }
  // A própria busca pede os desenhos; o ciclo pediria também coleções e pessoas.
  const cycle = clock.seen.filter((s) => /collections|users|trash=1/.test(s));
  ok(cycle.length === 0, `40 s digitando na busca: ${cycle.length} pedido(s) do ciclo`);
  await talks("parou de digitar");
  await clock.ctx.close();

  // Falha de rede não mostra erro; o ciclo seguinte recupera.
  await ana.ctx.setOffline(true);
  await ana.page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await sleep(31_000);
  ok((await ana.page.getByRole("alert").count()) === 0, "sem rede por um ciclo: nenhum aviso de erro");
  await ana.ctx.setOffline(false);
  t = `Depois da rede ${run}`;
  await bia.call("POST", api("/scenes"), { title: t });
  await ana.page.getByRole("link", { name: t, exact: true }).waitFor({ timeout: 32_000 });
  ok(true, "com a rede de volta, a lista se atualiza");

  // Lixeira, coleções e contadores; Membros, Tokens e Auditoria.
  const refocus = () => ana.page.evaluate(() => window.dispatchEvent(new Event("focus")));
  const appears = async (locator, label) => {
    await refocus();
    await locator.first().waitFor({ timeout: 8_000 }).then(() => ok(true, label), () => ok(false, label));
  };
  const c = await bia.call("POST", api("/collections"), { name: `Coleção ${run}` });
  await appears(ana.page.getByRole("button", { name: new RegExp(`Coleção ${run}`) }), "coleção nova na barra lateral");
  const s = await bia.call("POST", api("/scenes"), { title: `Lixo ${run}`, collectionId: c.id });
  await go(ana, "/lixeira");
  await bia.call("DELETE", api(`/scenes/${s.id}`));
  await appears(ana.page.getByText(`Lixo ${run}`), "desenho que a Bia jogou fora aparece na Lixeira");
  await go(ana, "/membros");
  const email = `novo-${run}@exemplo.test`;
  const other = await person(ANA);
  await other.call("POST", api("/invites"), { email, role: "viewer" });
  await appears(ana.page.getByRole("cell", { name: email }), "convite criado em outra sessão aparece em Membros");
  await go(ana, "/tokens");
  await other.call("POST", api("/tokens"), { name: `Token ${run}`, scopes: ["read"], days: 7 });
  await appears(ana.page.getByText(`Token ${run}`), "token criado em outra sessão aparece em Tokens");
  await go(ana, "/auditoria");
  const rows = await ana.page.locator("tbody tr").count();
  await other.call("POST", api("/invites"), { email: `aud-${run}@exemplo.test`, role: "viewer" });
  await refocus();
  await sleep(2_000);
  const now = await ana.page.locator("tbody tr").count();
  ok(now > rows, `auditoria: ${rows} → ${now} linhas`);

  // Depois de trocar o papel de um membro o foco fica no `<select>`: a lista segue sem clicar fora.
  await go(ana, "/membros");
  const role = ana.page.getByRole("combobox", { name: `Papel de ${BIA}` });
  await role.click();
  await ana.page.keyboard.press("Escape");
  await role.selectOption("viewer");
  await sleep(2_000);
  const held = `sel-${run}@exemplo.test`;
  await other.call("POST", api("/invites"), { email: held, role: "viewer" });
  const focused = await ana.page.evaluate(() => document.activeElement?.tagName);
  t = Date.now();
  await ana.page.getByRole("cell", { name: held, exact: true }).waitFor({ timeout: 62_000 }).then(
    () => ok(true, `papel trocado, foco em ${focused}: o convite de outra sessão aparece em ${((Date.now() - t) / 1000).toFixed(1)} s, sem clicar fora`),
    () => ok(false, `papel trocado, foco em ${focused}: o convite não apareceu`),
  );

  await loadMore(other, run);

  // Quem deixa de ser membro: o 404 segue o caminho de hoje.
  await go(bia);
  const users = await ana.call("GET", api("/users"));
  await ana.call("DELETE", api(`/users/${users.find((u) => u.email === BIA).id}`));
  await sleep(32_000);
  await bia.page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await sleep(2_000);
  const text = await bia.page.locator("body").innerText();
  ok(!text.includes(`Da Bia ${run}`), `removida do workspace, a tela da Bia passa a: ${text.slice(0, 160).replace(/\n/g, " / ")}`);

  ok(!ana.errors.length && !bia.errors.length, `sem erro de página ${[...ana.errors, ...bia.errors].join("; ")}`);
}

await browser.close();
