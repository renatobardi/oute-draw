// Exportar PNG, SVG e PDF pelo diálogo "Exportar imagem…" do desenho do 1-desenhar.cjs (texto e imagem).
// TAG dá o sufixo dos arquivos, para comparar com os de outro app (`cmp`).
const { base, launch, open, step, W } = require('./apoio.cjs');
const fs = require('fs');
(async () => {
  const b = await launch(process.env.BROWSER || 'chromium');
  const { page, log } = await open(b);
  const id = process.env.SCENE || fs.readFileSync(W('cena-1.txt'), 'utf8');
  await page.goto(`${base}/scene/${id}`);
  await page.getByRole('button', { name: 'Biblioteca' }).waitFor();
  await page.waitForTimeout(3000);
  await step(page, log, 'abrir desenho com texto e imagem', '');
  for (const fmt of ['PNG', 'SVG', 'PDF']) {
    await page.getByRole('button', { name: 'Menu' }).click();
    await page.getByRole('menuitem', { name: 'Exportar imagem…' }).click();
    const dlg = page.getByRole('dialog');
    await dlg.getByRole('radio', { name: fmt }).click();
    await page.waitForTimeout(1500);
    const t0 = Date.now();
    const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 60000 }), dlg.getByRole('button', { name: 'Exportar', exact: true }).click()]);
    const p = W(`exportado-${process.env.TAG || 'depois'}.${fmt.toLowerCase()}`);
    await dl.saveAs(p);
    const buf = fs.readFileSync(p);
    await page.waitForTimeout(800);
    await step(page, log, `exportar ${fmt}`, `arquivo ${dl.suggestedFilename()} ${buf.length} bytes, começa com ${JSON.stringify(buf.subarray(0, 5).toString('latin1'))}, ${Date.now() - t0} ms`);
    if (await dlg.isVisible()) await page.keyboard.press('Escape');
  }
  await b.close();
})();
