// Abrir o workspace, criar um desenho, desenhar e inserir imagem (pequena, e grande para ser reduzida).
// Deixa o id do desenho em `cena-1.txt` para o 2-exportar.cjs.
const { base, launch, open, step, api, names, W, png } = require('./apoio.cjs');
const fs = require('fs');
(async () => {
  const b = await launch(process.env.BROWSER || 'chromium');
  const { page, log } = await open(b, { width: +(process.env.W || 1280) });
  let bad = 0;
  const S = async (n, s) => { bad += await step(page, log, n, s); };
  await page.goto(base + '/');
  await page.getByRole('button', { name: 'Novo desenho' }).first().waitFor();
  await S('abrir o workspace', `botões: ${(await names(page, 'button')).length}`);
  await page.getByRole('button', { name: 'Novo desenho' }).first().click();
  await page.getByRole('button', { name: /Em branco/ }).click(); await page.waitForFunction(() => location.pathname.startsWith('/scene/'), null, {timeout:8000});
  await page.getByRole('button', { name: 'Biblioteca' }).waitFor();
  await page.waitForTimeout(2500);
  const id = page.url().split('/scene/')[1];
  await S('criar e abrir desenho', page.url().replace(base, ''));
  { const fechar = page.getByRole('button', { name: /^Fechar/ }).first(); if (await fechar.isVisible().catch(() => false)) await fechar.click(); }
  await page.getByRole('button', { name: 'Retângulo', exact: true }).click();
  await page.mouse.move(500, 300); await page.mouse.down(); await page.mouse.move(700, 420, { steps: 5 }); await page.mouse.up();
  await page.getByRole('button', { name: 'Texto', exact: true }).click();
  await page.mouse.click(540, 500); await page.keyboard.type('Olá política'); await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Seta' }).click();
  await page.mouse.move(720, 360); await page.mouse.down(); await page.mouse.move(900, 360, { steps: 5 }); await page.mouse.up();
  await page.keyboard.press('Escape');
  await page.waitForTimeout(2500);
  let sc = (await api(page, 'GET', `/api/scenes/${id}`)).body.scene;
  await S('desenhar (retângulo, texto, seta)', `elementos gravados: ${sc.elements.map((e) => e.type).join(',')}`);
  // imagem
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: 'Imagem', exact: true }).click()]);
  await chooser.setFiles(png('pequena.png', 64, 64));
  await page.waitForTimeout(800);
  await page.mouse.click(300, 600);
  await page.waitForTimeout(4000);
  sc = (await api(page, 'GET', `/api/scenes/${id}`)).body.scene;
  const img = sc.elements.find((e) => e.type === 'image');
  const f = img ? await api(page, 'GET', `/api/scenes/${id}/files/${img.fileId}`) : { status: 'sem imagem' };
  await S('inserir imagem (PNG de teste)', `elemento image: ${!!img}; arquivo no servidor: ${f.status}`);
  {
    const [c2] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: 'Imagem', exact: true }).click()]);
    await c2.setFiles(png('grande.png', 3200, 2400));
    await page.waitForTimeout(1500);
    await page.mouse.click(900, 600);
    await page.waitForTimeout(6000);
    sc = (await api(page, 'GET', `/api/scenes/${id}`)).body.scene;
    const imgs = sc.elements.filter((e) => e.type === 'image');
    const f2 = imgs[1] ? await page.context().request.fetch(`${base}/api/scenes/${id}/files/${imgs[1].fileId}`) : null;
    await S('inserir imagem grande (PNG 3200x2400, reduzida no navegador)', `imagens: ${imgs.length}; arquivo gravado: ${f2 ? f2.status() + ' ' + (await f2.body()).length + ' bytes ' + f2.headers()['content-type'] : 'não'}`);
  }
  await page.screenshot({ path: W('ex1-desenho.png') });
  fs.writeFileSync(W('cena-1.txt'), id);
  await b.close();
  console.log('passos com violação:', bad);
})();
