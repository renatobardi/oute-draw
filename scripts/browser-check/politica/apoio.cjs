// Apoio dos scripts da política de conteúdo (issue #292): abre o navegador (Chromium com microfone e tela
// falsos; Firefox com microfone falso; WebKit), junta as violações da política e os erros de console de cada
// passo e guarda os arquivos de trabalho fora do repositório. O app é local, com dados de teste.
//
// Variáveis: DRAW_URL (padrão: a porta 8192 da máquina local, um app em DRAW_AUTH_MODE=dev com
// DRAW_CSP=enforce), BROWSER (chromium, webkit ou firefox), DRAW_WORK (pasta de trabalho), STRICT=1 (troca a
// política da resposta pela mais dura, em modo relatório, para medir o que o pacote usa), SEM (tira uma exceção
// da política da resposta, para ver o que quebra sem ela).
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const pw = require(process.env.PLAYWRIGHT || 'playwright');
const scheme = 'http';
exports.base = process.env.DRAW_URL || `${scheme}://127.0.0.1:8192`;
exports.launch = (name = 'chromium') => pw[name].launch(name === 'chromium' ? { args: (process.env.PW_ARGS || '--use-fake-device-for-media-stream --use-fake-ui-for-media-stream').split(' ') } : name === 'firefox' ? { firefoxUserPrefs: { 'media.navigator.streams.fake': true, 'media.navigator.permission.disabled': true, 'dom.events.asyncClipboard.clipboardItem': true, 'dom.events.testing.asyncClipboard': true } } : {});
exports.open = async (browser, { width = 1280, theme = 'light', perms = true } = {}) => {
  const ctx = await browser.newContext({ viewport: { width, height: width < 500 ? 844 : 800 }, colorScheme: theme, acceptDownloads: true, ...(perms && browser.browserType().name() === 'chromium' ? { permissions: ['microphone'] } : {}) });
  await ctx.addInitScript((t) => { try { localStorage.setItem('oute-draw-theme', t); } catch {} }, theme);
  await ctx.addInitScript(() => {
    window.__v = []; try { delete window.showOpenFilePicker; delete window.showSaveFilePicker; } catch {}
    document.addEventListener('securitypolicyviolation', (e) => window.__v.push(`${e.effectiveDirective} | ${e.blockedURI} | ${e.sourceFile || ''}:${e.lineNumber || ''} | ${e.disposition}`));
  });
  if (process.env.STRICT) {
    // Medição: a política mais dura (só a própria origem, nenhuma exceção) em modo relatório, para
    // listar o que o pacote usa de fato. O que ela relata e a política do app aceita é exceção necessária.
    await ctx.route((u) => u.href.startsWith(exports.base), async (route) => {
      const req = route.request();
      if (!['document', 'script', 'other'].includes(req.resourceType()) || req.url().includes('/api/')) return route.fallback();
      const res = await route.fetch();
      const headers = { ...res.headers() };
      delete headers['content-security-policy'];
      headers['content-security-policy-report-only'] = "default-src 'self'; frame-src 'none'; object-src 'none'";
      await route.fulfill({ response: res, headers });
    });
  }
  if (process.env.SEM) {
    // Medição: a política do app sem uma das exceções (SEM="'wasm-unsafe-eval'", por exemplo), para ver o que quebra.
    await ctx.route((u) => u.href.startsWith(exports.base), async (route) => {
      const req = route.request();
      if (!['document', 'script', 'other'].includes(req.resourceType()) || req.url().includes('/api/')) return route.fallback();
      const res = await route.fetch();
      const headers = { ...res.headers() };
      if (headers['content-security-policy']) headers['content-security-policy'] = headers['content-security-policy'].replace(' ' + process.env.SEM, '');
      await route.fulfill({ response: res, headers });
    });
  }
  const page = await ctx.newPage();
  const log = { viol: [], errors: [] };
  page.on('console', (m) => {
    const t = m.text();
    if (/Content Security Policy|Content-Security-Policy|violates/i.test(t)) log.viol.push('console: ' + t.slice(0, 400));
    else if (m.type() === 'error') log.errors.push(t.slice(0, 300));
  });
  page.on('pageerror', (e) => log.errors.push('pageerror: ' + String(e).slice(0, 300)));
  page.on('worker', (w) => w.on('console', (m) => { if (/Content Security Policy|violates/i.test(m.text())) log.viol.push('worker: ' + m.text().slice(0, 400)); }));
  return { ctx, page, log };
};
// Fecha um passo: junta as violações vistas pelo evento e pelo console desde o passo anterior.
exports.step = async (page, log, name, seen = '') => {
  let ev = [];
  for (const f of page.frames()) { try { ev = ev.concat(await f.evaluate(() => { const v = window.__v || []; window.__v = []; try { delete window.showOpenFilePicker; delete window.showSaveFilePicker; } catch {} return v; })); } catch {} }
  const viol = [...new Set([...ev, ...log.viol])];
  const errors = [...new Set(log.errors)];
  log.viol.length = 0; log.errors.length = 0;
  console.log(`${viol.length ? 'VIOLAÇÃO' : 'ok      '} | ${name} | ${seen}`);
  for (const v of viol) console.log('    viol: ' + v);
  for (const e of errors) console.log('    erro: ' + e);
  return viol.length;
};
exports.api = async (page, method, path, data) => {
  const r = await page.context().request.fetch(exports.base + path, { method, data });
  const text = await r.text();
  let body = null; try { body = JSON.parse(text); } catch {}
  return { status: r.status(), body, text };
};
exports.names = (page, role) => page.getByRole(role).evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') || e.getAttribute('title') || e.textContent || '').trim().slice(0, 40)).filter(Boolean));

const work = process.env.DRAW_WORK || path.join(os.tmpdir(), 'draw-politica');
fs.mkdirSync(work, { recursive: true });
/** Caminho de um arquivo de trabalho (capturas, downloads, ids passados de um script ao outro). */
exports.W = (name) => path.join(work, name);
exports.baseElements = require('./cena-base.json');

/** Um PNG de teste, gerado aqui: nenhuma imagem real entra no repositório. */
exports.png = (name, w, h) => {
  const file = exports.W(name);
  if (fs.existsSync(file)) return file;
  const raw = Buffer.alloc(h * (1 + w * 4));
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) raw.set([(x * 7 + y) % 256, (y * 3) % 256, (x + y) % 256, 255], y * (1 + w * 4) + 1 + x * 4);
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const body = Buffer.concat([Buffer.from(type), data]); const crc = Buffer.alloc(4); crc.writeUInt32BE(zlib.crc32(body)); return Buffer.concat([len, body, crc]); };
  const head = Buffer.alloc(13); head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head.set([8, 6, 0, 0, 0], 8);
  fs.writeFileSync(file, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', zlib.deflateSync(raw, { level: 1 })), chunk('IEND', Buffer.alloc(0))]));
  return file;
};

/** Serve `outra-origem.html` em outra origem (`localhost`, outra porta) e devolve o endereço dela. */
exports.otherOrigin = (port = 8195) => new Promise((ok) => {
  const page = fs.readFileSync(path.join(__dirname, 'outra-origem.html'));
  const server = http.createServer((req, res) => { res.setHeader('Content-Type', 'text/html; charset=utf-8'); res.end(page); });
  server.listen(port, '127.0.0.1', () => ok({ url: `${scheme}://localhost:${port}/`, close: () => server.close() }));
});
