// Cross-Origin-Opener-Policy: same-origin não atrapalha o que o app faz com outras origens: abrir um link em
// nova aba, sair para outro site e voltar por redirecionamento (o caminho do login), e ser aberto por outro site.
// O login Google de verdade não roda aqui: o outro site é uma página local em outra origem.
const http = require('http');
const { base, launch, open, step } = require('./apoio.cjs');
const scheme = 'http';
(async () => {
  // Outra origem: /vai redireciona (302) para o app, como a volta do login; /abre abre o app em nova aba.
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, `${scheme}://localhost`);
    if (u.pathname === '/vai') { res.writeHead(302, { Location: base + '/' }); return res.end(); }
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.end(`<!doctype html><title>Outro site</title><p>Outro site</p><a id="volta" href="/vai">voltar ao app</a><button id="abre" onclick="window.w = window.open('${base}/')">abrir o app</button>`);
  });
  await new Promise((ok) => server.listen(8196, '127.0.0.1', ok));
  const outro = `${scheme}://localhost:8196`;
  const b = await launch(process.env.BROWSER || 'chromium');
  const { ctx, page, log } = await open(b);

  await page.goto(base + '/');
  await page.getByRole('button', { name: 'Novo desenho' }).first().waitFor();
  const [aba] = await Promise.all([ctx.waitForEvent('page'), page.evaluate((u) => { window.open(u, '_blank', 'noopener,noreferrer'); }, outro + '/')]);
  await aba.waitForLoadState();
  await step(page, log, 'app → link em nova aba (noopener, como o app abre)', `a aba abriu em ${aba.url()}: ${JSON.stringify(await aba.locator('p').textContent())}; o app continua em ${page.url().replace(base, '') || '/'}`);
  await aba.close();

  await page.goto(outro + '/');
  await page.locator('#volta').click();
  await page.getByRole('button', { name: 'Novo desenho' }).first().waitFor({ timeout: 15000 });
  const me = await page.evaluate(async () => (await fetch('/api/me')).status);
  await step(page, log, 'outro site → redirecionamento 302 de volta ao app (o caminho do login)', `chegou em ${page.url().replace(base, '') || '/'}; o workspace abriu; /api/me ${me}`);

  await page.goto(outro + '/');
  const [filha] = await Promise.all([ctx.waitForEvent('page'), page.locator('#abre').click()]);
  await filha.getByRole('button', { name: 'Novo desenho' }).first().waitFor({ timeout: 15000 });
  const opener = await filha.evaluate(() => window.opener === null);
  const fechada = await page.evaluate(() => window.w.closed);
  await step(page, log, 'outro site abre o app em nova aba (com window.open, sem noopener)', `o app abriu; dentro dele window.opener é nulo: ${opener}; para o outro site a aba parece fechada (isolada): ${fechada}`);

  // connect-src 'self' cobre o WebSocket da própria origem (a colaboração ao vivo).
  await page.goto(base + '/');
  const ws = await page.evaluate(async () => {
    const id = (await (await fetch('/api/scenes', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title: 'WebSocket', elements: [] }) })).json()).id;
    return new Promise((ok) => {
      const s = new WebSocket(`${location.origin.replace(/^http/, 'ws')}/api/scenes/${id}/ws`);
      s.onopen = () => { ok('aberto'); s.close(); };
      s.onerror = () => ok('recusado');
      setTimeout(() => ok('sem resposta em 8 s'), 8000);
    });
  });
  await step(page, log, 'WebSocket da própria origem (a colaboração)', `socket: ${ws}`);

  await b.close();
  server.close();
})();
