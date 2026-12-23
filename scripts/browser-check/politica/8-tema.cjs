// O tema sem piscar: com o tema escuro guardado e o sistema no claro (e o contrário), a primeira pintura já
// acontece no tema guardado, mesmo com o arquivo do tema atrasado de propósito. Roda nas páginas sem login,
// contra apps em DRAW_AUTH_MODE=proxy: DRAW_ANTES (um app da main) e DRAW_DEPOIS. BROWSERS escolhe os navegadores.
const pw = require(process.env.PLAYWRIGHT || 'playwright');
const scheme = 'http';
(async () => {
  for (const name of (process.env.BROWSERS || 'chromium').split(',')) {
    const b = await pw[name].launch();
    for (const [tag, base] of [['antes ', process.env.DRAW_ANTES || `${scheme}://127.0.0.1:8193`], ['depois', process.env.DRAW_DEPOIS || `${scheme}://127.0.0.1:8194`]]) {
      for (const theme of ['dark', 'light']) for (const path of ['/login', '/s/nao-existe']) for (const delay of [0, 900]) {
        const ctx = await b.newContext({ viewport: { width: 1280, height: 800 }, colorScheme: theme === 'dark' ? 'light' : 'dark' }); // o sistema ao contrário do tema guardado
        await ctx.addInitScript((t) => {
          try { localStorage.setItem('oute-draw-theme', t); } catch {}
          window.__t = { classAt: null, paints: [], bgAtPaint: null, darkAtPaint: null };
          const seen = () => { if (window.__t.classAt === null && document.documentElement.classList.contains('dark')) window.__t.classAt = performance.now(); };
          new MutationObserver(seen).observe(document, { attributes: true, subtree: true, attributeFilter: ['class'] });
          try { new PerformanceObserver((l) => { for (const e of l.getEntries()) { window.__t.paints.push(`${e.name}@${Math.round(e.startTime)}`); if (window.__t.darkAtPaint === null) { window.__t.darkAtPaint = document.documentElement.classList.contains('dark'); window.__t.firstPaint = e.startTime; } } }).observe({ type: 'paint', buffered: true }); } catch {}
        }, theme);
        const viol = [];
        const page = await ctx.newPage();
        page.on('console', (m) => { if (/Content Security Policy|Content-Security-Policy/.test(m.text())) viol.push(m.text().slice(0, 120)); });
        if (delay) await page.route(/theme-boot-.*\.js/, async (r) => { await new Promise((ok) => setTimeout(ok, delay)); r.continue(); });
        // Fotos a cada 150 ms do começo do carregamento: nenhuma pode ter o fundo do outro tema.
        const shots = [];
        let on = true;
        const loop = (async () => { while (on) { try { if (!(await page.evaluate(() => window.__t && window.__t.paints.length > 0).catch(() => false))) { await new Promise((ok) => setTimeout(ok, 30)); continue; } const buf = await page.screenshot({ clip: { x: 4, y: 4, width: 4, height: 4 }, timeout: 2000 }); shots.push(buf); } catch {} await new Promise((ok) => setTimeout(ok, 120)); } })();
        await page.goto(base + path, { waitUntil: 'commit' }); await page.waitForLoadState('load');
        await page.waitForTimeout(1500);
        on = false; await loop;
        const t = await page.evaluate(() => ({ ...window.__t, dark: document.documentElement.classList.contains('dark'), meta: document.querySelector('meta[name="theme-color"]').content, bg: getComputedStyle(document.body).backgroundColor }));
        // cor do ponto em cada foto
        const colours = await page.evaluate(async (list) => { const out = []; for (const src of list) { const i = new Image(); await new Promise((ok) => { i.onload = ok; i.src = src; }); const c = document.createElement('canvas'); c.width = c.height = 1; const x = c.getContext('2d'); x.drawImage(i, 0, 0); const d = x.getImageData(0, 0, 1, 1).data; out.push(d[0] + d[1] + d[2] > 384 ? 'claro' : 'escuro'); } return out; }, shots.map((s) => 'data:image/png;base64,' + s.toString('base64'))).catch((e) => ['não medido: ' + String(e).slice(0, 60)]);
        const seq = colours.join(',').replace(/(claro|escuro)(,\1)+/g, (m, c) => `${c}×${m.split(',').length}`);
        const want = theme === 'dark' ? 'escuro' : 'claro';
        const flash = colours.some((c) => c !== want && !c.startsWith('não'));
        const before = theme === 'dark' ? (t.classAt !== null && (t.firstPaint === undefined || t.classAt <= t.firstPaint)) : !t.darkAtPaint;
        console.log(`${flash || !before || viol.length ? 'FALHA' : 'ok   '} | ${name} ${tag} | tema guardado ${theme} | ${path} | arquivo do tema atrasado ${delay} ms | classe dark em ${t.classAt === null ? '—' : Math.round(t.classAt) + ' ms'}; pinturas ${t.paints.join(' ') || 'sem registro'}; fotos do carregamento: ${seq}; theme-color ${t.meta}${viol.length ? '; política: ' + viol.join(' | ') : ''}`);
        await ctx.close();
      }
    }
    await b.close();
  }
})();
