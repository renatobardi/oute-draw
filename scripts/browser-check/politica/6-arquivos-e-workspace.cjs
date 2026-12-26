// Abrir e importar arquivos (.draw, outros quadros, draw.io, PNG, SVG, PlantUML), colar imagem, ícone do
// time, miniaturas, as telas do workspace, foto do perfil e token de API. Usa o desenho do 3-editor.cjs.
const { base, launch, open, step, api, names, W, png } = require('./apoio.cjs');
const fs = require('fs');
(async () => {
  const b = await launch(process.env.BROWSER || 'chromium');
  const { ctx, page, log } = await open(b);
  let bad = 0, n = 0;
  const S = async (nm, s) => { bad += await step(page, log, nm, s); };
  const T = async (nm, fn) => { try { await S(nm, await fn()); } catch (e) { await S(nm, 'FALHOU NO SCRIPT: ' + String(e).split('\n')[0].slice(0, 220)); await page.screenshot({ path: W(`fail7-${++n}.png`) }); await page.keyboard.press('Escape').catch(() => {}); } };
  const save = async (click, name) => { const [d] = await Promise.all([page.waitForEvent('download', { timeout: 60000 }), click()]); await d.saveAs(W(name)); return `${name} ${fs.statSync(W(name)).size} bytes`; };
  const id = fs.readFileSync(W('cena-2.txt'), 'utf8');
  const scenes = async () => (await api(page, 'GET', '/api/scenes')).body;
  const els = async (sid) => (await api(page, 'GET', `/api/scenes/${sid}`)).body.scene.elements.length;
  await page.goto(`${base}/scene/${id}`);
  await page.getByRole('button', { name: 'Biblioteca' }).waitFor();
  await page.waitForTimeout(2500);
  await T('gerar os arquivos de teste (salvar, outros formatos, PNG e SVG)', async () => {
    const out = [];
    await page.getByRole('button', { name: 'Menu' }).click();
    out.push(await save(() => page.getByRole('menuitem', { name: 'Salvar em arquivo' }).click(), 'f.draw'));
    for (const [re, name] of [[/Outros quadros/, 'f.excalidraw'], [/draw\.io/, 'f.drawio']]) {
      await page.getByRole('button', { name: 'Menu' }).click();
      await page.getByRole('menuitem', { name: 'Outros formatos…' }).click();
      out.push(await save(() => page.getByRole('dialog').getByRole('button', { name: re }).click(), name));
      await page.waitForTimeout(300);
      if (await page.getByRole('dialog').isVisible()) await page.keyboard.press('Escape');
    }
    for (const fmt of ['PNG', 'SVG']) {
      await page.getByRole('button', { name: 'Menu' }).click();
      await page.getByRole('menuitem', { name: 'Exportar imagem…' }).click();
      await page.getByRole('dialog').getByRole('radio', { name: fmt }).click();
      await page.waitForTimeout(800);
      out.push(await save(() => page.getByRole('dialog').getByRole('button', { name: 'Exportar', exact: true }).click(), `f.${fmt.toLowerCase()}`));
      await page.waitForTimeout(300);
      if (await page.getByRole('dialog').isVisible()) await page.keyboard.press('Escape');
    }
    fs.writeFileSync(W('f.puml'), '@startuml\nAlice -> Bob: Olá\nBob --> Alice: Oi\n@enduml\n');
    return out.join('; ');
  });
  const blank = (await api(page, 'POST', '/api/scenes', { title: 'Abrir arquivo', elements: [] })).body.id;
  await page.goto(`${base}/scene/${blank}`);
  await page.getByRole('button', { name: 'Biblioteca' }).waitFor();
  await page.waitForTimeout(2000);
  for (const f of ['f.draw', 'f.excalidraw', 'f.drawio', 'f.png', 'f.svg', 'f.puml']) {
    await T(`editor: Abrir arquivo… (${f})`, async () => {
      const before = await els(blank);
      await page.getByRole('button', { name: 'Menu' }).click();
      const [ch] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('menuitem', { name: 'Abrir arquivo…' }).click()]);
      await ch.setFiles(W(f));
      await page.waitForTimeout(1500);
      const dlg = page.getByRole('dialog');
      let asked = '';
      if (await dlg.isVisible().catch(() => false)) { asked = (await dlg.innerText()).slice(0, 60).replace(/\n/g, ' / '); const btns = await dlg.getByRole('button').allTextContents(); const ok = dlg.getByRole('button', { name: /Substituir|Abrir|Continuar|Importar|Inserir/ }).first(); if (await ok.isVisible().catch(() => false)) await ok.click(); else await page.keyboard.press('Escape'); asked += ` [${btns.join('|')}]`; }
      await page.waitForTimeout(3000);
      const alerts = (await page.getByRole('alert').allTextContents()).join('|').slice(0, 100);
      return `elementos: ${before} → ${await els(blank)}${asked ? `; diálogo: ${asked}` : ''}${alerts ? `; aviso: ${alerts}` : ''}`;
    });
  }
  await T('editor: colar imagem da área de transferência', async () => {
    await ctx.grantPermissions(['clipboard-read', 'clipboard-write', 'microphone']);
    const before = await els(blank);
    const b64 = fs.readFileSync(png('pequena.png', 64, 64)).toString('base64');
    await page.mouse.click(700, 420);
    await page.evaluate(async (d) => { const blob = await (await fetch('data:image/png;base64,' + d)).blob(); await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]); }, b64);
    await page.keyboard.press('Control+V');
    await page.waitForTimeout(3500);
    return `elementos: ${before} → ${await els(blank)}`;
  });
  await T('biblioteca: enviar ícone SVG do time e inserir', async () => {
    fs.writeFileSync(W('icone.svg'), '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9" fill="#1c1917"/></svg>');
    await page.getByRole('button', { name: 'Biblioteca' }).click();
    await page.waitForTimeout(1200);
    const input = page.locator('aside[data-panel] input[type=file]');
    await input.setInputFiles(W('icone.svg'));
    await page.waitForTimeout(3500);
    const icons = (await api(page, 'GET', '/api/icons')).body;
    const imgs = await page.locator('aside[data-panel] img').evaluateAll((i) => i.map((x) => `${new URL(x.src).pathname.replace(/[0-9a-f-]{36}/, '<id>')} ${x.naturalWidth}px`).slice(0, 3));
    await page.screenshot({ path: W('s-biblioteca.png') });
    await page.getByRole('button', { name: 'Fechar painel' }).click();
    return `ícones do time no servidor: ${(icons.icons ?? icons).length}; figuras no painel: ${JSON.stringify(imgs)}`;
  });
  await page.goto(base + '/');
  await page.getByRole('button', { name: 'Novo desenho' }).first().waitFor();
  await page.waitForTimeout(1500);
  await T('workspace: miniaturas dos desenhos', async () => {
    const imgs = await page.locator('img').evaluateAll((i) => i.map((x) => `${new URL(x.src, location.href).pathname.replace(/[0-9a-f-]{36}/, '<id>')}:${x.naturalWidth}`));
    return `imagens: ${imgs.length}, carregadas: ${imgs.filter((x) => !x.endsWith(':0')).length}; ex.: ${imgs.slice(0, 2).join(', ')}`;
  });
  for (const f of ['f.draw', 'f.excalidraw', 'f.drawio', 'f.png', 'f.svg', 'f.puml']) {
    await T(`workspace: Importar (${f})`, async () => {
      const before = (await scenes()).scenes?.length ?? (await scenes()).length;
      await page.getByRole('button', { name: 'Importar' }).click();
      await page.waitForTimeout(500);
      await page.getByRole('dialog').locator('input[type=file]').setInputFiles(W(f));
      await page.waitForTimeout(1200);
      const dlg = page.getByRole('dialog');
      let text = '';
      if (await dlg.isVisible().catch(() => false)) { text = (await dlg.innerText()).slice(0, 80).replace(/\n/g, ' / '); const ok = dlg.getByRole('button', { name: /^Importar/ }).last(); if (await ok.isEnabled().catch(() => false)) await ok.click(); }
      await page.waitForTimeout(3500);
      const where = page.url().replace(base, '').replace(/[0-9a-f-]{36}/, '<id>');
      if (page.url().includes('/scene/')) { await page.goto(base + '/'); await page.getByRole('button', { name: 'Novo desenho' }).first().waitFor(); }
      else if (await dlg.isVisible().catch(() => false)) await page.keyboard.press('Escape');
      const s = await scenes();
      return `desenhos: ${before} → ${s.scenes?.length ?? s.length}; depois: ${where}; diálogo: ${text}`;
    });
  }
  for (const nome of ['Membros', 'Integrações', 'Configurações', 'Menções', 'Lixeira', 'Perfil de dev']) {
    await T(`workspace: ${nome}`, async () => {
      await page.getByRole('button', { name: new RegExp('^' + nome) }).first().click();
      await page.waitForTimeout(1500);
      const h = (await page.getByRole('heading').allTextContents()).slice(0, 4).join('|');
      await page.screenshot({ path: W(`s-ws-${nome.replace(/\W+/g, '-')}.png`) });
      if (nome === 'Menções') await page.keyboard.press('Escape');
      return `títulos: ${h}; caminho: ${page.url().replace(base, '')}`;
    });
  }
  await T('perfil: enviar foto e trocar para avatar gerado', async () => {
    const kinds = (await names(page, 'radio')).join('|');
    await page.getByRole('radio', { name: /Imagem|Enviar/ }).first().click();
    const input = page.locator('input[type=file][accept*="image/png"]');
    await input.setInputFiles(png('pequena.png', 64, 64));
    await page.waitForTimeout(3500);
    const p = (await api(page, 'GET', '/api/profile')).body;
    const imgs = await page.locator('img').evaluateAll((i) => i.map((x) => `${new URL(x.src, location.href).pathname.replace(/[0-9a-f-]{36}/, '<id>')}:${x.naturalWidth}`).filter((x) => x.includes('avatar')));
    const btns = (await names(page, 'button')).join('|').slice(0, 300);
    await page.screenshot({ path: W('s-perfil.png') });
    return `opções: ${kinds}; avatar no servidor: ${p.avatarKind} v${p.avatarVersion}; imagens do avatar na tela: ${JSON.stringify(imgs.slice(0, 3))}`;
  });
  await T('tokens de API: criar token', async () => {
    await page.getByRole('button', { name: /^Integrações/ }).first().click();
    await page.getByRole('button', { name: 'Ver tokens, chamadas e revogar' }).click();
    await page.waitForTimeout(800);
    const btns = (await names(page, 'button')).join('|');
    const criar = page.getByRole('button', { name: /Criar token|Novo token/ }).first();
    await criar.click();
    await page.waitForTimeout(800);
    const tb = page.getByRole('dialog').getByRole('textbox').first();
    if (await tb.isVisible().catch(() => false)) { await tb.fill('token de teste'); await page.getByRole('dialog').getByRole('button', { name: /Criar/ }).last().click(); await page.waitForTimeout(1200); }
    const t = (await api(page, 'GET', '/api/tokens')).body;
    await page.keyboard.press('Escape');
    return `tokens no servidor: ${(t.tokens ?? t).length}`;
  });
  await b.close();
  console.log('passos com violação:', bad);
})();
