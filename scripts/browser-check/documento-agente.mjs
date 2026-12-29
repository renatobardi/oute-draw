// #518: o agente grava o documento pela API enquanto pessoas o têm aberto. Quatro páginas no mesmo desenho: quem digita,
// outra aba do documento, uma aba que já abriu o documento e voltou para Desenho, e um convidado com link só de leitura.
// Confere, em cada largura: a pessoa digita num parágrafo enquanto o agente muda outro, as duas mudanças aparecem nas
// quatro páginas sem recarregar e continuam depois de recarregar; ninguém grava de volta o que só recebeu; o cursor de quem
// digita fica onde estava. Uso: DRAW_URL=… BROWSER=chromium|webkit node scripts/browser-check/documento-agente.mjs
// ANTIGO=1: o editor é o da versão anterior ao aviso; confere que ele ignora a mensagem, sem erro nem perda.
// DRAW_PR=<n> guarda as capturas.
import { api, base, engine, launch, log, open, shot, widths } from "./lib.mjs";

const antigo = process.env.ANTIGO === "1";
const pr = process.env.DRAW_PR;
let falhas = 0;
const confere = (ok, texto, visto = "") => {
  if (!ok) falhas++;
  log(`${ok ? "ok" : "FALHA"}: ${texto}${ok || !visto ? "" : ` (${visto})`}`);
};

const b = await launch();
for (const width of widths) {
  log(`\n== ${engine}, ${width} px${antigo ? ", editor anterior" : ""}`);
  const nova = async () => {
    const p = await open(b, { width, theme: "claro" });
    p.erros = [];
    p.recebido = [];
    p.page.on("pageerror", (e) => p.erros.push(e.message));
    p.page.on("websocket", (ws) => ws.on("framereceived", (f) => String(f.payload).startsWith('{"t":"document"') && p.recebido.push(String(f.payload))));
    return p;
  };
  const [ana, outra, desenho, convidado] = await Promise.all([nova(), nova(), nova(), nova()]);
  const token = (await api(ana.page, "POST", "/api/tokens", { name: "agente", scopes: ["read", "write"] })).body;
  const id = (await api(ana.page, "POST", "/api/scenes", { title: "Documento e agente" })).body.id;
  const link = (await api(ana.page, "POST", `/api/scenes/${id}/shares`, { mode: "view" })).body;
  const agente = async (method, body) => {
    const r = await fetch(`${base}/api/v1/scenes/${id}/document`, { method, headers: { Authorization: `Bearer ${token.secret}`, "Content-Type": "application/json" }, body: body && JSON.stringify(body) });
    return { status: r.status, body: await r.json() };
  };
  const registros = async () => (await api(ana.page, "GET", `/api/scenes/${id}/document`)).body;

  const texto = (p) => p.page.locator(".doc-content").innerText();
  const abre = async (p, url) => {
    await p.page.goto(base + url);
    await p.page.locator('button:visible', { hasText: /^Documento$/ }).first().click();
    await p.page.locator(".doc-content", { hasText: "Parágrafo" }).waitFor({ timeout: 30_000 });
  };
  // Uma aba já está no documento quando ele ainda não tem nada.
  await outra.page.goto(`${base}/w/oute/scene/${id}`);
  await outra.page.locator("button:visible", { hasText: /^Documento$/ }).first().click();
  await outra.page.locator(".doc-content").waitFor({ timeout: 30_000 });
  await outra.page.waitForTimeout(2000);
  confere((await registros()).updates.length === 0, "abrir um documento vazio não grava nada");
  confere((await agente("PUT", { markdown: "# Plano\n\nParágrafo da pessoa.\n\nParágrafo do agente.\n" })).status === 200, "o agente grava num documento vazio");
  if (!antigo) {
    const chegou = await outra.page.locator(".doc-content", { hasText: "Parágrafo do agente." }).waitFor({ timeout: 10_000 }).then(() => true, () => false);
    confere(chegou, "e quem estava no documento vazio vê o texto");
  }
  await outra.page.waitForTimeout(500);
  outra.recebido.length = 0;
  await Promise.all([abre(ana, `/w/oute/scene/${id}`), abre(outra, `/w/oute/scene/${id}`), abre(desenho, `/w/oute/scene/${id}`), abre(convidado, `/s/${link.token}`)]);
  await desenho.page.locator('button:visible', { hasText: /^Desenho$/ }).first().click();
  await ana.page.waitForTimeout(2000);
  const aoAbrir = await registros();
  confere(aoAbrir.updates.length === 1, "abrir o documento que o agente escreveu não grava nada", `${aoAbrir.updates.length} registros`);
  if (pr) await shot(outra.page, pr, `05-editor-documento-agente-antes-${width}`);

  const todas = { "quem digita": ana, "outra aba": outra, "aba em Desenho": desenho, "convidado só de leitura": convidado };
  for (const vez of [1, 2]) {
    const lido = (await agente("GET")).body;
    // Na última linha do parágrafo: a 390 px ele quebra, e End para no fim da linha.
    const dela = ana.page.locator(".doc-content p", { hasText: "da pessoa" });
    const caixa = await dela.boundingBox();
    await dela.click({ position: { x: caixa.width - 4, y: caixa.height - 4 } });
    await ana.page.keyboard.press("End");
    // 60 ms por tecla: a gravação só sai depois de uma pausa, então o agente grava no meio da digitação.
    const digita = ana.page.keyboard.type(` Digitado ${vez} enquanto o agente grava, sem parar de escrever.`, { delay: 60 });
    await ana.page.waitForTimeout(500);
    const mudou = await agente("PUT", { markdown: lido.markdown.replace(/do agente.*/, `do agente, mudado ${vez}.`), version: lido.version });
    confere(mudou.status === 200, `${vez}ª: o agente grava enquanto a pessoa digita`, JSON.stringify(mudou.body));
    await digita;
    await ana.page.waitForTimeout(3000);
    for (const [quem, p] of Object.entries(todas)) {
      const t = await texto(p);
      const doAgente = t.includes(`mudado ${vez}.`);
      confere(antigo ? !doAgente || quem === "aba em Desenho" : doAgente, `${vez}ª, ${quem}: ${antigo ? "a mudança do agente ainda não aparece" : "vê a mudança do agente"}`, t);
      confere(t.includes(`Parágrafo da pessoa.${vez === 2 ? " Digitado 1 enquanto o agente grava, sem parar de escrever." : ""} Digitado ${vez} enquanto o agente grava, sem parar de escrever.`), `${vez}ª, ${quem}: o que a pessoa digitou, inteiro e no lugar`, t);
      confere(p.recebido.length === vez && p.recebido.every((m) => m === '{"t":"document"}'), `${vez}ª, ${quem}: uma mensagem, sem conteúdo`, p.recebido.join());
    }
    if (antigo) break;
  }
  if (pr) await shot(outra.page, pr, `05-editor-documento-agente-depois-${width}`);
  const depois = await registros();
  await ana.page.waitForTimeout(2500);
  confere((await registros()).last === depois.last, "depois de parar, ninguém grava mais nada");

  await desenho.page.locator('button:visible', { hasText: /^Documento$/ }).first().click();
  confere(antigo || (await desenho.page.locator(".doc-content").isVisible()), "a aba em Desenho volta para o Documento");
  for (const [quem, p] of Object.entries(todas)) {
    await p.page.reload();
    if (!(await p.page.locator(".doc-content").isVisible().catch(() => false))) await p.page.locator('button:visible', { hasText: /^Documento$/ }).first().click();
    await p.page.locator(".doc-content", { hasText: "Digitado 1" }).waitFor({ timeout: 30_000 });
    const t = await texto(p);
    confere(t.includes(antigo ? "mudado 1." : "mudado 2.") && t.includes(antigo ? "Digitado 1" : "Digitado 2"), `recarregado, ${quem}: as duas mudanças`, t);
    confere(p.erros.length === 0, `${quem}: sem erro na página`, p.erros.join());
  }
  confere((await agente("PUT", { markdown: "x", version: 1 })).status === 409, "com a versão antiga, 409");
  for (const p of Object.values(todas)) await p.ctx.close();
}
await b.close();
log(falhas ? `\n${falhas} FALHA(S)` : "\ntudo certo");
process.exit(falhas ? 1 : 0);
