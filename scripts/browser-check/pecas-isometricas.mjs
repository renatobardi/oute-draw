// #451: as peças isométricas do kit de arquitetura, pela Biblioteca, a 1280 e a 390 px.
//  - o grupo "Peças isométricas: Arquitetura" tem as oito peças, e cada clique põe UM elemento (imagem) no desenho salvo;
//  - nítida a 400% de zoom: a peça no editor tem o mesmo tanto de pixels de meio-tom que o mesmo SVG pintado direto pelo
//    navegador no mesmo tamanho (a imagem ampliada e borrada teria várias vezes mais);
//  - os três casos de mover do AGENTS.md: seta presa à peça movida, grupo (tudo selecionado) e texto preso (imagem não
//    guarda texto: o script confere que o duplo clique na peça não cria texto preso a ela);
//  - Delete, Esc, Tab e setas com a Biblioteca aberta não apagam nem movem a peça.
// Sai com código 1 se algum passo falhar. Uso: node pecas-isometricas.mjs   (DRAW_URL, DRAW_PR, DRAW_SHOTS, DRAW_FASE, DRAW_SO, BROWSER)
import { api, base, launch, log, open, shot, widths } from "./lib.mjs";

const PR = Number(process.env.DRAW_PR ?? 0);
const FASE = process.env.DRAW_FASE ?? "depois";
const PECAS = ["Servidor", "Rack", "Portão", "Fila", "Silo", "Nuvem", "Tela", "Escudo"];
const IDS = ["server", "rack", "gate", "queue", "silo", "cloud", "screen", "shield"];
let falhas = 0;
const confere = (ok, texto) => {
  log(`${ok ? "ok   " : "FALHA"} ${texto}`);
  if (!ok) falhas++;
};

/** O desenho salvo: espera o salvamento assentar (duas leituras seguidas iguais). */
const cena = async (page, id) => {
  let anterior = "";
  await page.waitForTimeout(2500);
  for (let i = 0; i < 12; i++) {
    await page.waitForTimeout(1200);
    const lista = (await api(page, "GET", `/api/scenes/${id}`)).body.scene.elements.filter((e) => !e.isDeleted);
    const texto = JSON.stringify(lista.map((e) => [e.id, e.version, e.x, e.y]));
    if (texto === anterior) return lista;
    anterior = texto;
  }
  return (await api(page, "GET", `/api/scenes/${id}`)).body.scene.elements.filter((e) => !e.isDeleted);
};

/** Onde as peças estão na tela: agrupa as colunas com tinta colorida da área do desenho e devolve a caixa de cada grupo, da esquerda para a direita. */
const acharPecas = async (page) => {
  const png = await page.screenshot();
  return page.evaluate(async (b64) => {
    const img = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = `data:image/png;base64,${b64}`; });
    const c = document.createElement("canvas"); c.width = img.width; c.height = img.height;
    const x = c.getContext("2d"); x.drawImage(img, 0, 0);
    const d = x.getImageData(0, 0, c.width, c.height).data;
    const cols = new Array(c.width).fill(0), rows = [];
    const vivo = (i) => Math.max(d[i], d[i + 1], d[i + 2]) - Math.min(d[i], d[i + 1], d[i + 2]) > 50;
    for (let py = 70; py < c.height - 70; py++) for (let px = 360; px < c.width; px++) if (vivo((py * c.width + px) * 4)) cols[px]++;
    const grupos = [];
    let atual = null, vazio = 0;
    for (let px = 360; px < c.width; px++) {
      if (cols[px] > 0) { if (!atual) atual = { x0: px, x1: px }; atual.x1 = px; vazio = 0; } else if (atual && ++vazio > 16) { grupos.push(atual); atual = null; }
    }
    if (atual) grupos.push(atual);
    return grupos.map((g) => {
      let y0 = c.height, y1 = 0;
      for (let py = 70; py < c.height - 70; py++) for (let px = g.x0; px <= g.x1; px++) if (vivo((py * c.width + px) * 4)) { y0 = Math.min(y0, py); y1 = Math.max(y1, py); }
      return { x0: g.x0, x1: g.x1, y0, y1, cx: (g.x0 + g.x1) / 2, cy: (y0 + y1) / 2 };
    });
  }, png.toString("base64"));
};
/** Os arquivos da cena, como o servidor os devolve: `[{ tipo, texto }]`. */
const arquivosDa = async (page, id) => {
  const ids = (await api(page, "GET", `/api/scenes/${id}`)).body.scene.fileIds ?? [];
  return Promise.all(ids.map(async (f) => {
    const r = await page.context().request.get(`${base}/api/scenes/${id}/files/${f}`);
    return { id: f, tipo: r.headers()["content-type"] ?? "", texto: (await r.text()) };
  }));
};
const zoomDe = async (page) => Number.parseInt((await page.getByRole("button", { name: /^\d+%$/ }).textContent()).trim(), 10);

/** Meio-tons de uma região de uma captura: pixels que não estão perto de nenhuma cor chapada da própria região. */
const meiosTons = (page, png) =>
  page.evaluate(async (b64) => {
    const img = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = `data:image/png;base64,${b64}`; });
    const c = document.createElement("canvas"); c.width = img.width; c.height = img.height;
    const x = c.getContext("2d"); x.drawImage(img, 0, 0);
    const d = x.getImageData(0, 0, c.width, c.height).data;
    // Cores chapadas: as que cobrem mais de 0,4% dos pixels.
    const cont = new Map();
    for (let i = 0; i < d.length; i += 4) { const k = (d[i] >> 2) * 65536 + (d[i + 1] >> 2) * 256 + (d[i + 2] >> 2); cont.set(k, (cont.get(k) ?? 0) + 1); }
    const chapadas = [...cont].filter(([, n]) => n > d.length / 4 / 250).map(([k]) => [(k >> 16) << 2, ((k >> 8) & 255) << 2, (k & 255) << 2]);
    let meio = 0;
    // Só meios-tons com cor: a grade de pontos e a caixa de seleção são cinza e não contam.
    for (let i = 0; i < d.length; i += 4) {
      if (Math.max(d[i], d[i + 1], d[i + 2]) - Math.min(d[i], d[i + 1], d[i + 2]) < 20) continue;
      if (!chapadas.some(([r, g, b]) => Math.abs(d[i] - r) < 14 && Math.abs(d[i + 1] - g) < 14 && Math.abs(d[i + 2] - b) < 14)) meio++;
    }
    return { meio, total: c.width * c.height, chapadas: chapadas.length };
  }, png.toString("base64"));

const b = await launch();

// Folha de contato: as 8 peças nos 3 modos de cor (pastel, forte, contorno), para abrir e conferir cada uma.
// Lê as peças de `web/src/dsl` (Node 22.6+ com `--experimental-strip-types`, como `seta-presa-ao-no.mjs`).
if (process.env.DRAW_SO !== "zoom-mover") {
  const { PIECES, pieceSvg, pieceTones } = await import("../../web/src/dsl/pieces/index.ts");
  const papeis = ["servico", "seguranca", "dados", "mensageria", "externo", "destaque", "servico", "seguranca"];
  const linhas = ["pastel", "strong", "outline"].map((modo) => `<div style="display:flex">${PIECES.map((p, i) => `<figure style="margin:0;width:150px;text-align:center">${pieceSvg(p.id, pieceTones(papeis[i], modo)).replace('width="64" height="64"', 'width="140" height="140"')}<figcaption>${p.label} · ${modo}</figcaption></figure>`).join("")}</div>`);
  const { ctx, page } = await open(b, { width: 1280, theme: "claro" });
  await page.setContent(`<body style="margin:0;padding:12px;background:#fbfaf8;font:13px sans-serif">${linhas.join("")}</body>`);
  await shot(page, PR, `05-editor-pecas-folha-${FASE}-1280`);
  confere((await page.locator("svg").count()) === 24, "folha de contato: 8 peças × 3 modos de cor");
  await ctx.close();
}
// DRAW_SO=zoom-mover pula a primeira parte (Biblioteca nas duas larguras) e roda só o zoom e os casos de mover.
for (const width of process.env.DRAW_SO === "zoom-mover" ? [] : widths) {
  const { ctx, page } = await open(b, { width, theme: "claro" });
  const id = (await api(page, "POST", "/api/scenes", { title: "Peças", elements: [] })).body.id;
  await page.goto(`${base}/scene/${id}`);
  await page.getByRole("button", { name: "Caber na tela" }).waitFor();
  await page.getByRole("button", { name: "Biblioteca" }).click();
  const painel = page.locator("aside[data-panel]");
  await painel.getByRole("heading", { name: "Peças isométricas: Arquitetura" }).waitFor();
  const grupo = painel.locator('section[aria-label="Peças isométricas: Arquitetura"]');
  confere((await grupo.getByRole("button").count()) === 8, `${width}: o grupo próprio tem 8 peças`);
  await shot(page, PR, `05-editor-biblioteca-pecas-${FASE}-${width}`);

  for (const [i, nome] of PECAS.entries()) {
    await grupo.getByTitle(`Inserir ${nome}`).click();
    await page.waitForTimeout(400);
    const n = (await cena(page, id)).length;
    confere(n === i + 1, `${width}: Inserir ${nome} põe 1 elemento (${n} no desenho)`);
  }
  const els = await cena(page, id);
  confere(els.length === 8 && els.every((e) => e.type === "image" && e.customData?.icon?.startsWith("piece:") && e.customData?.role), `${width}: 8 elementos, todos imagem com customData { icon: "piece:…", role }`);
  confere(JSON.stringify(els.map((e) => e.customData.icon.slice(6)).sort()) === JSON.stringify([...IDS].sort()), `${width}: as oito peças do kit`);
  const arquivos = await arquivosDa(page, id);
  confere(arquivos.length === 8 && arquivos.every((f) => f.tipo.startsWith("image/svg+xml") && f.texto.includes("<path")), `${width}: os ${arquivos.length} arquivos guardados são SVG com caminhos (${[...new Set(arquivos.map((f) => f.tipo))].join(", ")})`);

  // Teclado com a Biblioteca aberta, foco no painel: nada atrás muda.
  const antes = JSON.stringify(els.map((e) => [e.id, Math.round(e.x), Math.round(e.y)]).sort());
  await grupo.getByTitle("Inserir Servidor").focus();
  for (const tecla of ["Delete", "Backspace", "Tab", "ArrowLeft", "ArrowDown", "Escape"]) await page.keyboard.press(tecla);
  const depois = JSON.stringify((await cena(page, id)).map((e) => [e.id, Math.round(e.x), Math.round(e.y)]).sort());
  confere(antes === depois, `${width}: Delete, Backspace, Tab, setas e Esc com o painel em foco não mexem no desenho`);

  const fechar = painel.getByRole("button", { name: "Fechar painel" });
  if (await fechar.count()) await fechar.first().click();
  // A 390 px a folha Propriedades da peça selecionada cobre o dock: solta a seleção e usa o atalho.
  await page.keyboard.press("Escape");
  await page.keyboard.press("Shift+1");
  await page.waitForTimeout(1200);
  await shot(page, PR, `05-editor-pecas-${FASE}-${width}`);

  await ctx.close();
}

// ---- 400% de zoom e os casos de mover, a 1280 px.
{
  const { ctx, page } = await open(b, { width: 1280, theme: "claro" });
  const cenaUma = async (nomes) => {
    const id = (await api(page, "POST", "/api/scenes", { title: "Peças 400%", elements: [] })).body.id;
    await page.goto(`${base}/scene/${id}`);
    await page.getByRole("button", { name: "Caber na tela" }).waitFor();
    await page.getByRole("button", { name: "Biblioteca" }).click();
    const grupo = page.locator('aside[data-panel] section[aria-label="Peças isométricas: Arquitetura"]');
    for (const nome of nomes) {
      await grupo.getByTitle(`Inserir ${nome}`).click();
      await page.waitForTimeout(500);
    }
    await page.locator("aside[data-panel]").getByRole("button", { name: "Fechar painel" }).first().click();
    return id;
  };

  // Nítida a 400%.
  const id1 = await cenaUma(["Servidor"]);
  // Ctrl + roda aproxima em volta do ponteiro: o ponteiro fica sobre a peça e ela não sai da tela. (No Firefox a mesma
  // combinação é o zoom da página; este roteiro roda no Chromium e no WebKit.)
  let z = await zoomDe(page), achada;
  for (let tentativa = 0; tentativa < 3 && !achada; tentativa++) {
    const [peca] = await acharPecas(page);
    if (!peca) { await page.waitForTimeout(800); continue; }
    await page.mouse.move(peca.cx, peca.cy);
    await page.keyboard.down("Control");
    for (let i = 0; i < 60 && z < 400; i++) { await page.mouse.wheel(0, -120); await page.waitForTimeout(80); z = await zoomDe(page); }
    for (let i = 0; i < 60 && z > 520; i++) { await page.mouse.wheel(0, 60); await page.waitForTimeout(80); z = await zoomDe(page); }
    await page.keyboard.up("Control");
    await page.waitForTimeout(900);
    [achada] = await acharPecas(page);
  }
  confere(z >= 400 && z <= 520, `1280: zoom do editor em ${z}% (entre 400% e 520%)`);
  const arquivo = { dataURL: `data:image/svg+xml;base64,${Buffer.from((await arquivosDa(page, id1))[0].texto).toString("base64")}` };
  const el1 = (await cena(page, id1))[0];
  const lado = Math.round(el1.width * (z / 100));
  if (!achada) await shot(page, PR, "falha-peca-400");
  confere(!!achada, `1280: a peça está à vista a ${z}%`);
  const clip = { x: Math.round(achada.cx - lado / 2), y: Math.round(achada.cy - lado / 2), width: lado, height: lado };
  const noEditor = await page.screenshot({ clip });
  await shot(page, PR, `05-editor-peca-zoom-400-${FASE}-1280`);
  const ref = await ctx.newPage();
  await ref.setViewportSize({ width: lado + 40, height: lado + 40 });
  await ref.setContent(`<body style="margin:0;background:#fbfaf8"><img style="display:block;margin:20px" width="${lado}" height="${lado}" src="${arquivo.dataURL}">`);
  await ref.waitForTimeout(300);
  const reflexo = await ref.screenshot({ clip: { x: 20, y: 20, width: lado, height: lado } });
  const a = await meiosTons(page, noEditor);
  const r = await meiosTons(page, reflexo);
  log(`      meio-tons: editor ${a.meio} de ${a.total} px, o mesmo SVG pintado direto ${r.meio}`);
  confere(a.chapadas >= 5 && a.meio <= r.meio * 1.6 + 200, `1280: nítida a 400% (o editor tem ${a.meio} px de meio-tom; o SVG direto, ${r.meio}; teto 1,6× + 200)`);
  await ref.close();

  // Os casos de mover: seta presa, grupo e texto.
  const id2 = await cenaUma(["Servidor", "Silo"]);
  await page.mouse.click(1100, 130);
  await page.keyboard.press("Shift+1");
  await page.waitForTimeout(1200);
  // Onde agarrar a peça sem pegar a seta: a seta vai da borda de uma à da outra, então agarra-se pelo meio da peça.
  const agarrar = (p, lado) => ({ x: p.x + lado * p.w * 0.3, y: p.y + 10 });
  const peca = (a) => ({ x: a.cx, y: a.cy, w: a.x1 - a.x0 });
  // As duas peças entram a 8 px uma da outra, e a seta prende na borda mais perto: afasta a segunda para sobrar vão.
  {
    const antes2 = (await acharPecas(page)).map(peca);
    const g = agarrar(antes2[1], 1);
    await page.mouse.click(g.x, g.y);
    await page.waitForTimeout(300);
    await page.mouse.move(g.x, g.y);
    await page.mouse.down();
    await page.mouse.move(g.x + 80, g.y, { steps: 6 });
    await page.mouse.move(g.x + 160, g.y, { steps: 6 });
    await page.mouse.up();
    await page.mouse.click(1100, 130);
    await page.keyboard.press("Shift+1");
    await page.waitForTimeout(1200);
  }
  const zoom = (await zoomDe(page)) / 100;
  let pecas = (await cena(page, id2)).sort((p, q) => p.x - q.x);
  const achadas = await acharPecas(page);
  confere(achadas.length === 2 && pecas[1].x - pecas[0].x > 100, `1280: duas peças à vista, afastadas ${pecas.length === 2 ? (pecas[1].x - pecas[0].x).toFixed(0) : "?"} (${achadas.length} na tela)`);
  const tela = (e) => peca(achadas[e.customData.icon === "piece:server" ? 0 : 1]);
  const [p1, p2] = [tela(pecas[0]), tela(pecas[1])];
  // A imagem não tem fundo: a seta só prende perto da borda da caixa dela, então vai da borda de uma à borda da outra.
  // O servidor é simétrico na horizontal: o centro da tinta é o centro da imagem, e daí saem as bordas das duas caixas.
  const naTela = (cenaX) => achadas[0].cx + (cenaX - (pecas[0].x + pecas[0].width / 2)) * zoom;
  const ini = { x: naTela(pecas[0].x + pecas[0].width) - 3, y: achadas[0].cy }, fim = { x: naTela(pecas[1].x) + 3, y: achadas[1].cy };
  await page.keyboard.press("a");
  await page.mouse.move(ini.x, ini.y);
  await page.mouse.down();
  await page.mouse.move((ini.x + fim.x) / 2, (ini.y + fim.y) / 2, { steps: 6 });
  await page.mouse.move(fim.x, fim.y, { steps: 6 });
  await page.mouse.up();
  await page.waitForTimeout(300);
  await page.keyboard.press("Escape");
  const seta = async () => (await cena(page, id2)).find((e) => e.type === "arrow");
  let s1 = await seta();
  if (process.env.DRAW_DEBUG) log(JSON.stringify({ pecas: pecas.map((e) => [e.id, e.x, e.y, e.width, e.customData.icon]), seta: s1 && [s1.x, s1.y, s1.points], ini, fim, zoom }));
  confere(!!s1 && s1.startBinding?.elementId === pecas[0].id && s1.endBinding?.elementId === pecas[1].id, `1280: a seta prende nas duas peças (caixa da imagem): ${JSON.stringify({ i: s1?.startBinding?.elementId === pecas[0].id, f: s1?.endBinding?.elementId === pecas[1].id, ini: s1?.startBinding, fim: s1?.endBinding })}`);
  const distancia = (arrow, peca) => {
    const pt = arrow.points.at(-1);
    const ex = arrow.x + pt[0], ey = arrow.y + pt[1];
    const dx = Math.max(peca.x - ex, 0, ex - (peca.x + peca.width)), dy = Math.max(peca.y - ey, 0, ey - (peca.y + peca.height));
    return Math.hypot(dx, dy);
  };
  confere(!!s1 && distancia(s1, pecas[1]) <= 12, `1280: a ponta da seta fica a ${s1 ? distancia(s1, pecas[1]).toFixed(1) : "?"} px da caixa da peça (teto 12)`);

  // Caso 1: mover a peça da ponta; a seta acompanha.
  await page.keyboard.press("v");
  const g2 = agarrar(p2, 1);
  await page.mouse.click(g2.x, g2.y);
  await page.waitForTimeout(300);
  await page.mouse.move(g2.x, g2.y);
  await page.mouse.down();
  await page.mouse.move(g2.x + 20, g2.y + 60, { steps: 8 });
  await page.mouse.move(g2.x, g2.y + 120, { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(300);
  await page.keyboard.press("Escape");
  const depoisMover = (await cena(page, id2));
  const q2 = depoisMover.find((e) => e.customData?.icon === "piece:silo");
  s1 = depoisMover.find((e) => e.type === "arrow");
  confere(Math.abs(q2.y - pecas[1].y - 120 / zoom) < 3, `1280: a peça moveu ${(q2.y - pecas[1].y).toFixed(1)} (esperado ${(120 / zoom).toFixed(1)})`);
  confere(s1.endBinding?.elementId === q2.id && distancia(s1, q2) <= 12, `1280: seta presa acompanha a peça movida (a ponta fica a ${distancia(s1, q2).toFixed(1)} px da caixa)`);
  await shot(page, PR, `05-editor-peca-seta-movida-${FASE}-1280`);

  // Caso 2: tudo selecionado, move junto.
  const antes = Object.fromEntries(depoisMover.map((e) => [e.id, [e.x, e.y]]));
  await page.keyboard.press("Control+a");
  const pm = p1;
  const g1 = agarrar(pm, -1);
  await page.mouse.move(g1.x, g1.y);
  await page.mouse.down();
  await page.mouse.move(g1.x + 40, g1.y - 30, { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(300);
  await page.keyboard.press("Escape");
  const grupoDepois = await cena(page, id2);
  const deltas = grupoDepois.map((e) => [e.x - antes[e.id][0], e.y - antes[e.id][1]]);
  confere(deltas.length === 3 && deltas.every(([dx, dy]) => Math.abs(dx - deltas[0][0]) < 1 && Math.abs(dy - deltas[0][1]) < 1 && Math.abs(dx - 40 / zoom) < 3), `1280: tudo selecionado anda junto (${deltas.map(([dx, dy]) => `${dx.toFixed(1)},${dy.toFixed(1)}`).join(" | ")})`);

  // Caso 3: texto preso. A imagem não guarda texto: o duplo clique na peça não cria texto nenhum.
  const n0 = (await cena(page, id2)).length;
  const [achado] = await acharPecas(page);
  const alvo = agarrar({ x: achado.cx, y: achado.cy, w: achado.x1 - achado.x0 }, -1);
  await page.mouse.dblclick(alvo.x, alvo.y);
  await page.keyboard.type("x");
  await page.keyboard.press("Escape");
  const dep = await cena(page, id2);
  confere(dep.length === n0 && dep.every((e) => e.type !== "text"), `1280: o duplo clique na peça (longe da seta) não cria texto: ${dep.length} elementos, antes ${n0}`);

  // Trocar o papel pelo painel Propriedades repinta a peça (o arquivo guardado muda para o do novo papel).
  // O "x" do passo anterior virou o atalho do traço livre (não abriu campo de texto na peça): volta à seleção.
  await page.keyboard.press("v");
  const [alvoPapel] = (await acharPecas(page)).slice(-1);
  await page.mouse.click(alvoPapel.cx, alvoPapel.cy + 10);
  await page.waitForTimeout(400);
  const antesPapel = (await cena(page, id2)).find((e) => e.customData?.icon === "piece:silo");
  await page.getByRole("button", { name: "Segurança", exact: true }).click();
  const depoisPapel = (await cena(page, id2)).find((e) => e.customData?.icon === "piece:silo");
  confere(depoisPapel?.customData.role === "seguranca" && depoisPapel.fileId !== antesPapel.fileId && depoisPapel.fileId.includes("-seguranca-"), `1280: trocar o papel no painel repinta a peça (${antesPapel.fileId} → ${depoisPapel?.fileId})`);
  const arquivoPapel = (await arquivosDa(page, id2)).find((f) => f.id === depoisPapel?.fileId);
  confere(!!arquivoPapel && arquivoPapel.texto.includes("#c13c36"), `1280: o arquivo novo tem o traço do papel segurança (#c13c36)`);
  await ctx.close();
}
await b.close();
log(falhas ? `${falhas} falha(s)` : "tudo certo");
process.exit(falhas ? 1 : 0);
