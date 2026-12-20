// Apoio das conferências de "Caber na tela" (#194, #202): os três nós de cor viva e a leitura, por pixel, do que cobre o canvas.
export const W = 100;
export const H = 64;
const rect = (i) => ({
  id: `no${i}`, type: "rectangle", x: 120 * i, y: 0, width: W, height: H, angle: 0, strokeColor: "#e0007a", backgroundColor: "#e0007a",
  fillStyle: "solid", strokeWidth: 1, strokeStyle: "solid", roughness: 0, opacity: 100, groupIds: [], frameId: null, roundness: null,
  seed: 1 + i, version: 1, versionNonce: 1 + i, isDeleted: false, boundElements: null, updated: 1, link: null, locked: false,
});
const text = (i, t) => ({
  id: `rot${i}`, type: "text", x: 120 * i, y: H + 8, width: W, height: 20, angle: 0, strokeColor: "#1e1e1e", backgroundColor: "transparent",
  fillStyle: "solid", strokeWidth: 1, strokeStyle: "solid", roughness: 0, opacity: 100, groupIds: [], frameId: null, roundness: null,
  seed: 11 + i, version: 1, versionNonce: 11 + i, isDeleted: false, boundElements: null, updated: 1, link: null, locked: false,
  text: t, fontSize: 16, fontFamily: 2, textAlign: "center", verticalAlign: "top", containerId: null, originalText: t, autoResize: true, lineHeight: 1.25,
});
export const elements = [0, 1, 2].flatMap((i) => [rect(i), text(i, ["Lambda", "Functions", "BigQuery"][i])]);

/** Caixas (px da janela) dos elementos que cobrem o canvas: barra, dock e folha do painel, nada mais. */
export const covers = (page) =>
  page.evaluate(() => {
    const out = [];
    // Seletores de classe, não os `data-fit-cover` do código novo: servem igual ao app de antes.
    const quem = [
      [".pointer-events-none.absolute.left-3.z-10.flex.items-start", "barra"],
      [".pointer-events-none.absolute.bottom-3.left-3.z-10", "dock"],
      ["aside[data-panel]", "folha"],
    ];
    for (const [sel, nome] of quem) {
      const el = document.querySelector(sel);
      if (!el) continue;
      const r = el.getBoundingClientRect();
      if (r.width && r.height) out.push({ lado: nome, nome, left: r.left, top: r.top, right: r.right, bottom: r.bottom });
    }
    const c = document.querySelector("canvas.interactive")?.getBoundingClientRect();
    return { out, canvas: c ? { left: c.left, top: c.top, right: c.right, bottom: c.bottom } : null };
  });

/** Caixa dos pixels de cor viva (saturação alta) na captura: os nós. Separa os três pelas colunas vazias. */
export const nodes = (page, png) =>
  page.evaluate(async (b64) => {
    const img = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = `data:image/png;base64,${b64}`; });
    const c = document.createElement("canvas"); c.width = img.width; c.height = img.height;
    const x = c.getContext("2d"); x.drawImage(img, 0, 0);
    const d = x.getImageData(0, 0, c.width, c.height).data;
    const vivo = (i) => Math.max(d[i], d[i + 1], d[i + 2]) - Math.min(d[i], d[i + 1], d[i + 2]) > 110;
    const cols = new Array(c.width).fill(0);
    const rows = new Array(c.height).fill(0);
    for (let py = 0; py < c.height; py++) for (let px = 0; px < c.width; px++) if (vivo((py * c.width + px) * 4)) { cols[px]++; rows[py]++; }
    const faixas = [];
    let ini = -1;
    for (let px = 0; px <= c.width; px++) {
      if (px < c.width && cols[px] > 2) { if (ini < 0) ini = px; } else if (ini >= 0) { faixas.push([ini, px - 1]); ini = -1; }
    }
    const ys = rows.map((n, i) => (n > 2 ? i : -1)).filter((i) => i >= 0);
    return { faixas: faixas.filter(([a, z]) => z - a >= 3), topo: ys[0] ?? -1, fundo: ys.at(-1) ?? -1 };
  }, png.toString("base64"));

