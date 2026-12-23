// Capturas de antes (app da main) e de depois das telas principais (home, login, workspace, editor, link de
// leitura e de edição), nos dois temas, a 1280 e a 390 px, e a comparação pixel a pixel. As de depois vão para
// DRAW_SHOTS/pr-<DRAW_PR>; as de antes ficam na pasta de trabalho. Pede dois apps em DRAW_AUTH_MODE=proxy no
// mesmo banco de teste: DRAW_ANTES e DRAW_DEPOIS.
const pw = require(process.env.PLAYWRIGHT || 'playwright');
const { W } = require('./apoio.cjs');
const fs = require('fs');
const path = require('path');
const scheme = 'http';
const ANTES = process.env.DRAW_ANTES || `${scheme}://127.0.0.1:8193`, DEPOIS = process.env.DRAW_DEPOIS || `${scheme}://127.0.0.1:8194`;
const OUT = path.join(process.env.DRAW_SHOTS || 'docs/design/capturas', `pr-${process.env.DRAW_PR || 'XXX'}`), TMP = W('capturas-antes');
const email = 'ana@exemplo.test';
(async () => {
  fs.mkdirSync(OUT, { recursive: true }); fs.mkdirSync(TMP, { recursive: true });
  const b = await pw.chromium.launch();
  // dados de teste, uma vez (os dois apps leem o mesmo banco)
  const boot = await b.newContext({ extraHTTPHeaders: { 'X-Forwarded-Email': email, 'X-Forwarded-Preferred-Username': 'Ana Teste' } });
  const req = boot.request;
  const els = require('./cena-base.json');
  const id = (await (await req.post(DEPOIS + '/api/scenes', { data: { title: 'Desenho de teste', elements: els } })).json()).id;
  const mk = async (mode) => (await (await req.post(`${DEPOIS}/api/scenes/${id}/shares`, { data: { mode } })).json()).token;
  const view = await mk('view'), edit = await mk('edit');
  await boot.close();
  const screens = [
    ['01-home', '/', false],
    ['02-login', '/login', false],
    ['03-workspace-grade', '/', true],
    ['05-editor', `/scene/${id}`, true],
    ['06-link-pode-ver', `/s/${view}`, false],
    ['06-link-pode-editar', `/s/${edit}`, false],
  ];
  const diff = async (page, a, bb) => page.evaluate(async ([x, y]) => {
    const load = (src) => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = src; });
    const [ia, ib] = await Promise.all([load(x), load(y)]);
    if (ia.width !== ib.width || ia.height !== ib.height) return `tamanhos diferentes ${ia.width}x${ia.height} e ${ib.width}x${ib.height}`;
    const data = (img) => { const c = document.createElement('canvas'); c.width = img.width; c.height = img.height; const g = c.getContext('2d'); g.drawImage(img, 0, 0); return g.getImageData(0, 0, c.width, c.height).data; };
    const da = data(ia), db = data(ib); let n = 0, x0 = 1e9, y0 = 1e9, x1 = -1, y1 = -1;
    for (let i = 0; i < da.length; i += 4) if (da[i] !== db[i] || da[i + 1] !== db[i + 1] || da[i + 2] !== db[i + 2] || da[i + 3] !== db[i + 3]) { n++; const px = (i / 4) % ia.width, py = Math.floor(i / 4 / ia.width); x0 = Math.min(x0, px); y0 = Math.min(y0, py); x1 = Math.max(x1, px); y1 = Math.max(y1, py); }
    return n ? `${n} pixels diferentes, caixa ${[x0, y0, x1, y1]}` : 'idênticas';
  }, [a, bb].map((f) => 'data:image/png;base64,' + fs.readFileSync(f).toString('base64')));
  const cmp = await (await b.newContext()).newPage();
  let differ = 0;
  for (const [tela, url, signed] of screens) for (const tema of ['claro', 'escuro']) for (const width of [1280, 390]) {
    const files = [];
    for (const [fase, base, dir] of [['antes', ANTES, TMP], ['depois', DEPOIS, OUT]]) {
      const ctx = await b.newContext({ viewport: { width, height: width < 500 ? 844 : 800 }, colorScheme: tema === 'escuro' ? 'dark' : 'light', ...(signed ? { extraHTTPHeaders: { 'X-Forwarded-Email': email, 'X-Forwarded-Preferred-Username': 'Ana Teste' } } : {}) });
      await ctx.addInitScript((t) => { try { localStorage.setItem('oute-draw-theme', t); } catch {} }, tema === 'escuro' ? 'dark' : 'light');
      const page = await ctx.newPage();
      const viol = [];
      page.on('console', (m) => { if (/Content Security Policy/.test(m.text())) viol.push(m.text().slice(0, 100)); });
      await page.goto(base + url, { waitUntil: 'networkidle' });
      await page.waitForTimeout(tela === '05-editor' ? 3500 : 1500);
      await page.evaluate(() => document.activeElement?.blur?.());
      await page.mouse.move(0, 0);
      await page.waitForTimeout(300);
      const file = path.join(dir, `${tela}-${tema}-${fase}-${width}.png`);
      await page.screenshot({ path: file, animations: 'disabled', caret: 'hide' });
      files.push(file);
      if (viol.length) console.log(`  política em ${fase}: ${viol.join(' | ')}`);
      await ctx.close();
    }
    const r = await diff(cmp, files[0], files[1]);
    if (r !== 'idênticas') differ++;
    console.log(`${r === 'idênticas' ? 'ok   ' : 'DIFERE'} | ${tela} | ${tema} | ${width} px | ${r}`);
  }
  await b.close();
  console.log('telas com diferença:', differ);
})();
