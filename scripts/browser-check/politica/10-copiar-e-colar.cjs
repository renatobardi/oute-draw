// Copiar o desenho como imagem e colar imagem no desenho, sob a política, com as teclas e os botões que a pessoa usa.
// O WebKit do Playwright não dá permissão de ler a área de transferência: o que foi copiado se confere colando.
const { base, launch, open, step, api, W } = require('./apoio.cjs');
(async () => {
  const b = await launch(process.env.BROWSER || 'chromium');
  const { ctx, page, log } = await open(b);
  if (b.browserType().name() === 'chromium') await ctx.grantPermissions(['clipboard-read', 'clipboard-write']);
  await ctx.addInitScript(() => { const w = Clipboard.prototype.write; Clipboard.prototype.write = function (items) { const p = w.call(this, items); p.then(() => { window.__copiou = `gravou ${items[0].types}`; }, (e) => { window.__copiou = String(e); }); return p; }; });
  const el = { id: 'a', type: 'rectangle', x: 300, y: 200, width: 200, height: 120, version: 1, versionNonce: 1, isDeleted: false, strokeColor: '#1e1e1e', backgroundColor: '#a5d8ff', fillStyle: 'solid', strokeWidth: 2, strokeStyle: 'solid', roughness: 0, opacity: 100, angle: 0, seed: 1, groupIds: [], boundElements: [], roundness: null, frameId: null, link: null, locked: false, updated: 1, index: null };
  const { id } = (await api(page, 'POST', '/api/scenes', { title: 'Copiar e colar', elements: [el] })).body;
  const imagens = async () => { const { scene } = (await api(page, 'GET', `/api/scenes/${id}`)).body; const out = []; for (const e of scene.elements.filter((x) => x.type === 'image' && !x.isDeleted)) { const r = await page.context().request.fetch(`${base}/api/scenes/${id}/files/${e.fileId}`); out.push(`${Math.round(e.width)}x${Math.round(e.height)} arquivo ${r.status()} ${r.headers()['content-type']} ${(await r.body()).length} bytes`); } return out; };
  let bad = 0;
  await page.goto(`${base}/scene/${id}`);
  await page.getByRole('button', { name: 'Biblioteca' }).waitFor();
  await page.waitForTimeout(2000);
  await page.getByRole('button', { name: 'Menu' }).click();
  await page.getByRole('menuitem', { name: 'Exportar imagem…' }).click();
  await page.waitForTimeout(800);
  await page.getByRole('dialog').getByRole('button', { name: 'Copiar' }).click();
  await page.waitForTimeout(2000);
  const aviso = (await page.locator('[role=alert], [role=status]').allTextContents()).filter(Boolean).join(' | ').slice(0, 200);
  bad += await step(page, log, 'copiar a imagem do desenho', `${await page.evaluate(() => window.__copiou)}; na tela: ${aviso}`);
  if (await page.getByRole('dialog').isVisible().catch(() => false)) await page.keyboard.press('Escape');
  await page.mouse.click(900, 600);
  await page.keyboard.press('ControlOrMeta+v');
  await page.waitForTimeout(4000);
  bad += await step(page, log, 'colar com o teclado o que foi copiado', JSON.stringify(await imagens()));
  // A mesma imagem trazida de outro programa: o evento de colar com um arquivo PNG.
  await page.evaluate(async () => {
    const c = document.createElement('canvas'); c.width = 120; c.height = 80; const g = c.getContext('2d'); g.fillStyle = '#2f9e44'; g.fillRect(0, 0, 120, 80);
    const blob = await new Promise((ok) => c.toBlob(ok, 'image/png')), dt = new DataTransfer();
    dt.items.add(new File([blob], 'colada.png', { type: 'image/png' }));
    const ev = new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: dt });
    if (!ev.clipboardData?.files.length) Object.defineProperty(ev, 'clipboardData', { value: dt });
    document.dispatchEvent(ev);
  });
  await page.waitForTimeout(4000);
  bad += await step(page, log, 'colar um PNG de fora (evento de colar)', JSON.stringify(await imagens()));
  await page.screenshot({ path: W('s-colar.png') });
  await b.close();
  console.log('passos com violação:', bad);
  process.exit(bad ? 1 : 0);
})();
