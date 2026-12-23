// #289: o tamanho do que o editor manda (salvar, mensagem ao vivo, imagem), comparado com os tetos de
// docs/limites.md. Um membro mexe no desenho e outro fica com ele aberto. Para cada caso, conta as mensagens
// `update`, a maior, os bytes por segundo, os corpos dos pedidos de salvar e de enviar imagem com a resposta do
// servidor, e se a conexão ao vivo caiu (código do fechamento). No fim, confere que quem assistia recebeu tudo.
// Uso: PLAYWRIGHT=… DRAW_URL=… node tamanho-do-envio.mjs   (app local em DRAW_AUTH_MODE=dev; BROWSER=chromium)
import { createRequire } from "node:module";
import { deflateSync, crc32 } from "node:zlib";

const pw = createRequire(import.meta.url)(process.env.PLAYWRIGHT ?? "playwright");
const base = process.env.DRAW_URL ?? "http://127.0.0.1:8099";
const b = await pw[process.env.BROWSER ?? "chromium"].launch();
const KB = 1024, MB = KB * KB;
const WS_MAX = 4 * MB;
let falhas = 0;

const el = (i) => ({ id: `e${i}`, type: "rectangle", x: 100 + (i % 100) * 9, y: 160 + Math.floor(i / 100) * 9, width: 7, height: 7, version: 1, versionNonce: i + 1, isDeleted: false, strokeColor: "#1e1e1e", backgroundColor: "#a5d8ff", fillStyle: "solid", strokeWidth: 2, strokeStyle: "solid", roughness: 0, opacity: 100, angle: 0, seed: i + 1, groupIds: [], boundElements: [], roundness: null, frameId: null, link: null, locked: false, updated: 1, index: null, customData: { role: "servico", dsl: { id: `servico-${i}`, kind: "node" } } });

const png = (w, h) => {
  const raw = Buffer.alloc(h * (1 + w * 3));
  let s = 1;
  for (let i = 0; i < raw.length; i++) raw[i] = i % (1 + w * 3) ? (s = (s * 48271) % 2147483647) & 255 : 0; // ruído: não comprime
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]), len = Buffer.alloc(4), crc = Buffer.alloc(4);
    len.writeUInt32BE(data.length); crc.writeUInt32BE(crc32(body));
    return Buffer.concat([len, body, crc]);
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", head), chunk("IDAT", deflateSync(raw, { level: 1 })), chunk("IEND", Buffer.alloc(0))]);
};

const abre = async (id) => {
  const ctx = await b.newContext({ viewport: { width: 1280, height: 800 } });
  await ctx.addInitScript(() => {
    try { delete window.showOpenFilePicker; } catch {} // o Playwright só alcança o <input type="file">
    const WS = window.WebSocket;
    window.__out = []; window.__closed = []; window.__seen = new Map();
    window.WebSocket = class extends WS {
      constructor(...a) {
        super(...a);
        this.addEventListener("close", (e) => window.__closed.push(e.code));
        this.addEventListener("message", (e) => { try { const m = JSON.parse(e.data); if (m.m?.t === "update") for (const x of m.m.elements) window.__seen.set(x.id, x.version); } catch {} });
      }
      send(d) { window.__out.push([JSON.parse(d).t, new TextEncoder().encode(d).length, performance.now()]); super.send(d); }
    };
  });
  const page = await ctx.newPage(), http = [];
  page.on("requestfinished", async (r) => {
    if (r.method() !== "PUT") return;
    const res = await r.response().catch(() => null);
    http.push([/files/.test(r.url()) ? "imagem" : "salvar", (r.postDataBuffer() ?? "").length, res?.status()]);
  });
  await page.goto(`${base}/scene/${id}`);
  await page.getByRole("button", { name: "Compartilhar", exact: true }).waitFor();
  await page.waitForTimeout(2500);
  return { ctx, page, http };
};

const caso = async (nome, n, faz) => {
  const ctx0 = await b.newContext();
  const r = await ctx0.request.post(`${base}/api/scenes`, { data: { title: nome, elements: Array.from({ length: n }, (_, i) => el(i)) } });
  const { id } = await r.json();
  const a = await abre(id), v = await abre(id);
  await a.page.evaluate(() => { window.__out.length = 0; });
  a.http.length = 0;
  const le = async () => (await (await ctx0.request.get(`${base}/api/scenes/${id}`)).json()).scene;
  const antes = new Map((await le()).elements.map((x) => [x.id, x.version]));
  await faz(a.page);
  await a.page.waitForTimeout(Number(process.env.ESPERA ?? 8000));
  const out = (await a.page.evaluate(() => window.__out)).filter((m) => m[0] === "update");
  const caiu = await a.page.evaluate(() => window.__closed);
  const total = out.reduce((s, m) => s + m[1], 0), maior = Math.max(0, ...out.map((m) => m[1]));
  let janela = 0; // o mais que saiu em um segundo
  for (const [, , t] of out) janela = Math.max(janela, out.filter((m) => m[2] >= t && m[2] < t + 1000).reduce((s, m) => s + m[1], 0));
  const scene = await le();
  const visto = await v.page.evaluate(() => [...window.__seen]);
  const m = new Map(visto);
  const mudados = scene.elements.filter((x) => x.version !== antes.get(x.id));
  const atrasados = mudados.filter((x) => m.get(x.id) !== x.version).length;
  const pedidos = (t) => { const l = a.http.filter((h) => h[0] === t); return l.length ? `${l.length}, maior ${(Math.max(...l.map((h) => h[1])) / KB).toFixed(0)} KiB, respostas ${[...new Set(l.map((h) => h[2]))]}` : "nenhum"; };
  // O navegador não diz ao roteiro o tamanho de um corpo que é um Blob: vale o que o servidor guardou.
  const guardadas = await Promise.all(scene.fileIds.map(async (f) => (await (await ctx0.request.get(`${base}/api/scenes/${id}/files/${f}`)).body()).length));
  const ok = !caiu.length && maior <= WS_MAX && atrasados === 0 && a.http.every((h) => h[2] < 300);
  if (!ok) falhas++;
  console.log(`${ok ? "ok" : "FALHA"}: ${nome}\n    ao vivo: ${out.length} mensagens, maior ${(maior / KB).toFixed(0)} KiB, total ${(total / MB).toFixed(1)} MiB, pico ${(janela / MB).toFixed(2)} MiB em 1 s; conexão fechada: ${caiu.length ? caiu : "não"}\n    salvar: ${pedidos("salvar")}\n    imagem: ${a.http.filter((h) => h[0] === "imagem").length} envios, guardadas ${guardadas.map((n) => `${(n / MB).toFixed(2)} MiB`)}\n    quem assistia ficou sem a última versão de ${atrasados} de ${mudados.length} elementos`);
  for (const x of [a, v]) await x.ctx.close();
  await ctx0.request.delete(`${base}/api/scenes/${id}?permanent=1`).catch(() => undefined);
  await ctx0.close();
};

const foco = async (p) => { await p.mouse.click(1000, 140); await p.keyboard.press("Escape"); };
const arrasta = (seg) => async (p) => {
  await foco(p);
  await p.keyboard.press("ControlOrMeta+a");
  await p.waitForTimeout(300);
  const c = await p.locator("canvas").last().boundingBox();
  await p.mouse.move(c.x + c.width / 2, c.y + c.height / 2);
  await p.mouse.down();
  const fim = Date.now() + seg * 1000;
  for (let i = 0; Date.now() < fim; i++) { await p.mouse.move(c.x + c.width / 2 + 60 * Math.sin(i / 20), c.y + c.height / 2 + 40 * Math.cos(i / 20)); await p.waitForTimeout(12); }
  await p.mouse.up();
};
const casos = {
  "arrastar 40 elementos por 10 s": [40, arrasta(10)],
  "arrastar 500 elementos por 10 s": [500, arrasta(10)],
  "arrastar 3.000 elementos por 10 s": [3000, arrasta(10)],
  "mover 10.000 elementos com a seta do teclado": [10000, async (p) => { await foco(p); await p.keyboard.press("ControlOrMeta+a"); await p.waitForTimeout(500); await p.keyboard.press("ArrowRight"); }],
  "traço à mão livre de 40 s sem soltar": [0, async (p) => {
    const fechar = p.getByRole("button", { name: /^Fechar/ }).first();
    if (await fechar.isVisible().catch(() => false)) await fechar.click();
    await p.keyboard.press("p");
    await p.mouse.move(300, 300); await p.mouse.down();
    const fim = Date.now() + 40000;
    for (let i = 0; Date.now() < fim; i++) await p.mouse.move(640 + (200 + 40 * Math.sin(i / 90)) * Math.sin(i / 15), 420 + 180 * Math.cos(i / 15));
    await p.mouse.up();
  }],
  "imagem PNG de 1100x900 que não comprime (o canvas recusa acima de 4 MiB, com aviso)": [1, async (p) => {
    const [c] = await Promise.all([p.waitForEvent("filechooser"), p.getByRole("button", { name: "Imagem", exact: true }).click()]);
    await c.setFiles({ name: "ruido.png", mimeType: "image/png", buffer: png(1100, 900) });
    await p.waitForTimeout(4000);
    await p.mouse.click(640, 500);
  }],
};
for (const [nome, [n, faz]] of Object.entries(casos)) if (!process.env.SO || new RegExp(process.env.SO).test(nome)) await caso(nome, n, faz).catch((e) => { falhas++; console.log(`FALHA no roteiro: ${nome}: ${String(e).split("\n")[0]}`); });
await b.close();
process.exit(falhas ? 1 : 0);
