// #204: com o exemplo do #168 (AWS Lambda, Azure Function Apps e Google Cloud BigQuery, inseridos pela Biblioteca a
// 120 px um do outro), os rótulos de nós vizinhos não se sobrepõem depois de "Caber na tela". A 390 e a 1280 px, nos
// dois temas. Conferência por pixel: os ícones de cor viva dão a escala e o deslocamento da tela; as caixas dos
// rótulos vêm da cena salva; na faixa do nome só pode haver tinta dentro das caixas, e a coluna entre duas caixas
// vizinhas tem de estar limpa. Sai com código 1 se alguma caixa cruzar a vizinha ou houver tinta no vão.
// Uso: node rotulos-vizinhos.mjs   (variáveis: DRAW_URL, DRAW_PR, DRAW_SHOTS, DRAW_FASE = antes|depois)
import { api, base, launch, log, open, shot, themes, widths } from "./lib.mjs";
import { nodes } from "./caber-lib.mjs";

const PR = Number(process.env.DRAW_PR ?? 0);
const FASE = process.env.DRAW_FASE ?? "depois";
const NUVENS = [
  ["lambda", "Inserir AWS Lambda", "AWS"],
  ["function apps", "Inserir Azure Function Apps", "Azure"],
  ["bigquery", "Inserir Google Cloud BigQuery", "GCP"],
];

/** Colunas com tinta de texto (cinza, longe do fundo) na faixa `[y0, y1]` da captura. */
const tinta = (page, png, y0, y1) =>
  page.evaluate(
    async ([b64, a, z]) => {
      const img = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = `data:image/png;base64,${b64}`; });
      const c = document.createElement("canvas"); c.width = img.width; c.height = img.height;
      const x = c.getContext("2d"); x.drawImage(img, 0, 0);
      const d = x.getImageData(0, 0, c.width, c.height).data;
      // Fundo: a mediana da faixa. Tinta: longe dele e sem cor (o texto é cinza; os ícones, vivos).
      const vals = [];
      for (let py = a; py <= z; py += 2) for (let px = 0; px < c.width; px += 7) vals.push(d[(py * c.width + px) * 4]);
      vals.sort((p, q) => p - q);
      const fundo = vals[vals.length >> 1];
      const cols = new Array(c.width).fill(0);
      for (let py = a; py <= z; py++) for (let px = 0; px < c.width; px++) {
        const i = (py * c.width + px) * 4;
        const sat = Math.max(d[i], d[i + 1], d[i + 2]) - Math.min(d[i], d[i + 1], d[i + 2]);
        if (Math.abs(d[i] - fundo) > 70 && sat < 60) cols[px]++;
      }
      return cols;
    },
    [png.toString("base64"), y0, y1],
  );

let falhas = 0;
const b = await launch();
for (const theme of themes) {
  for (const width of widths) {
    const tag = `${theme}-${width}`;
    const { ctx, page } = await open(b, { width, theme });
    const id = (await api(page, "POST", "/api/scenes", { title: "Nuvens", elements: [] })).body.id;
    await page.goto(`${base}/scene/${id}`);
    await page.getByRole("button", { name: "Biblioteca" }).click();
    const busca = page.getByPlaceholder("Buscar formas e ícones");
    for (const [texto, titulo] of NUVENS) {
      await busca.fill(texto);
      await page.getByTitle(titulo).first().click();
      await page.waitForTimeout(1500);
    }
    const fechar = page.locator("aside[data-panel]").getByRole("button", { name: "Fechar painel" });
    if (await fechar.count()) await fechar.first().click();
    await page.mouse.click(width - 24, 140);
    await page.waitForTimeout(500);
    await page.getByRole("button", { name: "Caber na tela" }).click();
    await page.waitForTimeout(1200);
    const zoom = Number.parseInt((await page.getByRole("button", { name: /^\d+%$/ }).textContent()).trim(), 10) / 100;
    await shot(page, PR, `05-editor-nuvens-${theme}-caber-na-tela-${FASE}-${width}`);
    const png = await page.screenshot();

    const els = (await api(page, "GET", `/api/scenes/${id}`)).body.scene.elements.filter((e) => !e.isDeleted);
    const icones = els.filter((e) => e.type === "image").sort((p, q) => p.x - q.x);
    const rotulos = NUVENS.map(([, titulo]) => titulo.replace("Inserir ", "")).map((t) => els.find((e) => e.type === "text" && e.text === t));
    const { faixas, topo, fundo } = await nodes(page, png);
    if (process.env.DRAW_DEBUG) log(JSON.stringify({ faixas, topo, fundo }));
    let ok = faixas.length >= 1 && icones.length === 3 && rotulos.every(Boolean);
    let detalhe = `ícones vistos ${faixas.length}`;
    if (ok) {
      // A faixa vertical do nome: o ícone vivo dá a altura (os de cor viva mais altos e mais baixos da linha), o zoom dá a escala.
      const cenaY = rotulos[0].y + rotulos[0].height / 2 - (icones[0].y + icones[0].height / 2);
      const yNome = Math.round((topo + fundo) / 2 + cenaY * zoom);
      const meia = Math.max(2, Math.round(rotulos[0].height * zoom * 0.3));
      const cols = await tinta(page, png, yNome - meia, yNome + meia);
      // Escala e origem horizontais: a primeira e a última coluna com tinta na faixa são a borda esquerda do primeiro
      // rótulo e a direita do último; as caixas da cena (largura do texto) dão o resto.
      const esq1 = rotulos[0].x, dir3 = rotulos[2].x + rotulos[2].width;
      // O ícone do AWS Lambda (o primeiro, sempre achado pela cor) fixa a origem; o zoom do botão (inteiro, em %) dá a
      // escala a menos de um pouco, e a tinta nas pontas afina o resto. Só se olha a tinta perto da ponta prevista: fora
      // dela está a barra de ferramentas.
      const origem0 = (faixas[0][0] + faixas[0][1]) / 2 - (icones[0].x + icones[0].width / 2) * zoom;
      const pontaE = origem0 + esq1 * zoom, pontaD = origem0 + dir3 * zoom;
      const perto = (c, de, ate) => { const l = []; for (let px = Math.max(0, Math.floor(de)); px <= ate; px++) if (c[px] > 0) l.push(px); return l; };
      const ink1 = perto(cols, pontaE - 8, pontaE + 8);
      const ink3 = perto(cols, pontaD - 8, pontaD + 8);
      if (!ink1.length || !ink3.length) { ok = false; detalhe = `sem tinta nas pontas previstas (${pontaE.toFixed(0)}, ${pontaD.toFixed(0)})`; }
      const primeira = ink1[0], ultima = ink3.at(-1);
      const k = (ultima - primeira) / (dir3 - esq1);
      const origem = primeira - esq1 * k;
      if (ok) {
      const caixas = rotulos.map((e) => ({ nome: e.text, esq: origem + e.x * k, dir: origem + (e.x + e.width) * k }));
      const vaos = [];
      for (let i = 0; i + 1 < caixas.length; i++) {
        const cruza = caixas[i + 1].esq - caixas[i].dir < 2; // sem vão de pelo menos 2 px de tela, nada separa os dois
        const a = Math.ceil(caixas[i].dir) + 1, z = Math.floor(caixas[i + 1].esq) - 1;
        let sujo = 0;
        for (let px = a; px <= z; px++) sujo += cols[px] > 0 ? 1 : 0;
        vaos.push({ par: `${caixas[i].nome} × ${caixas[i + 1].nome}`, folga: +(caixas[i + 1].esq - caixas[i].dir).toFixed(1), cruza, colunasComTintaNoVao: sujo });
      }
      // Cada rótulo tem tinta em boa parte da sua caixa: o texto foi desenhado ali, não coberto.
      const cheios = caixas.map((c) => {
        let n = 0; const t = Math.floor(c.dir) - Math.ceil(c.esq);
        for (let px = Math.ceil(c.esq); px <= Math.floor(c.dir); px++) n += cols[px] > 0 ? 1 : 0;
        return t > 0 && n / t >= 0.5;
      });
      ok = vaos.every((v) => !v.cruza && v.colunasComTintaNoVao === 0) && cheios.every(Boolean);
      detalhe = `zoom ${zoom} (escala medida ${k.toFixed(2)}); ${vaos.map((v) => `${v.par}: folga ${v.folga} px de tela${v.cruza ? " (CRUZA)" : ""}, colunas com tinta no vão ${v.colunasComTintaNoVao}`).join("; ")}; rótulos com tinta ${cheios.join("/")}`;
      }
    }
    if (!ok) falhas++;
    log(`${ok ? "ok" : "FALHA"} ${tag}: ${detalhe}`);
    await ctx.request.delete(`${base}/api/scenes/${id}`).catch(() => undefined);
    await ctx.close();
  }
}
await b.close();
log(falhas ? `${falhas} FALHA(S)` : "todas as conferências ok");
process.exit(falhas ? 1 : 0);
