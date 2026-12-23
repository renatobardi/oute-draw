// Um elemento de incorporação (vídeo, post, trecho de código de outro site) gravado no desenho: sob a política,
// nenhum pedido sai para fora. LINK é o endereço gravado no elemento. Os pedidos para fora são respondidos
// pelo próprio script: nada chega à rede. SHOT guarda uma captura; WIDTH é a largura da janela.
const { base, launch, open, step, api } = require('./apoio.cjs');
(async () => {
  const b = await launch(process.env.BROWSER || 'chromium');
  const { ctx, page, log } = await open(b, { width: +(process.env.WIDTH || 1280) });
  const outside = [];
  await ctx.route((u) => !u.href.startsWith(base), (r) => { outside.push(r.request().url().slice(0, 70)); r.fulfill({ status: 200, contentType: 'text/html', body: '<p>fora</p>' }); });
  const el = { id: 'emb1', type: 'embeddable', x: 300, y: 200, width: 400, height: 240, angle: 0, strokeColor: '#1c1917', backgroundColor: 'transparent', fillStyle: 'solid', strokeWidth: 1, strokeStyle: 'solid', roughness: 0, opacity: 100, groupIds: [], frameId: null, roundness: null, seed: 1, version: 1, versionNonce: 1, isDeleted: false, boundElements: null, updated: 1, link: process.env.LINK || 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', locked: false, index: 'a0' };
  const r = await api(page, 'POST', '/api/scenes', { title: 'Elemento de incorporação', elements: [el] });
  await page.goto(`${base}/scene/${r.body.id}`);
  await page.getByRole('button', { name: 'Biblioteca' }).waitFor();
  await page.waitForTimeout(4000);
  const s = (await api(page, 'GET', `/api/scenes/${r.body.id}`)).body.scene;
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
    await step(page, log, 'elemento de incorporação gravado no desenho (a violação relatada aqui é a política recusando o site de fora)', `criação: ${r.status}; elementos: ${JSON.stringify(s.elements.map((e) => [e.type, e.link]))}; iframes: ${await page.locator('iframe').count()} ${JSON.stringify(await page.locator('iframe').evaluateAll((f) => f.map((x) => (x.src || x.srcdoc || '').slice(0, 60))))}; pedidos para fora: ${JSON.stringify(outside)}`);
  await b.close();
})();
