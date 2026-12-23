// A página de link (leitura, edição, apresentação) como convidado, e a mesma página, o workspace, o editor
// e a API numa moldura de outra origem. Usa os links do 3-editor.cjs.
const { base, launch, open, step, api, names, W, otherOrigin } = require('./apoio.cjs');
const fs = require('fs');
(async () => {
  const b = await launch(process.env.BROWSER || 'chromium');
  const other = await otherOrigin();
  const outra = other.url;
  const { shares, embeds } = JSON.parse(fs.readFileSync(W('links.json'), 'utf8'));
  const view = shares.find((s) => s.mode === 'view').token, edit = shares.find((s) => s.mode === 'edit').token;
  const id = shares[0].sceneId;
  const admin = await open(b);
  const count = async () => (await api(admin.page, 'GET', `/api/scenes/${id}`)).body.scene.elements.length;
  const guest = async (path, name, fn) => {
    const g = await open(b, { perms: false });
    try {
      await g.page.goto(base + path);
      await g.page.waitForTimeout(3500);
      await step(g.page, g.log, name, await fn(g.page));
    } catch (e) { await step(g.page, g.log, name, 'FALHOU NO SCRIPT: ' + String(e).split('\n')[0].slice(0, 200)); await g.page.screenshot({ path: W('fail-link.png') }); }
    await g.ctx.close();
  };
  const tools = async (p) => `botões: ${(await names(p, 'button')).slice(0, 12).join('|')}; canvas: ${await p.locator('canvas').count()}`;
  await guest(`/s/${view}`, 'link de leitura', async (p) => { await p.screenshot({ path: W('s-link-leitura.png') }); return tools(p); });
  await guest(`/s/${edit}`, 'link de edição: desenhar e comentar como convidado', async (p) => {
    const before = await count();
    await p.screenshot({ path: W('s-link-edicao.png') });
    const t = (await p.locator('body').innerText()).slice(0, 40).replace(/\n/g, ' / ');
    await p.getByRole('textbox').first().fill('Convidada de teste');
    await p.keyboard.press('Enter');
    await p.getByRole('button', { name: 'Retângulo' }).waitFor({ timeout: 10000 });
    await p.waitForTimeout(1500);
    await p.screenshot({ path: W('s-link-edicao-dentro.png') });
    await p.getByRole('button', { name: 'Retângulo' }).click();
    await p.mouse.move(200, 500); await p.mouse.down(); await p.mouse.move(330, 590, { steps: 4 }); await p.mouse.up();
    await p.waitForTimeout(2500);
    return `${t}; elementos no servidor: ${before} → ${await count()}`;
  });
  await guest(`/s/${view}?present=1`, 'link de apresentação', async (p) => { await p.screenshot({ path: W('s-link-apresentacao.png') }); return tools(p); });
  await guest(`/s/${view}?embed=1`, 'link com ?embed=1 aberto direto (sem moldura)', async (p) => { await p.screenshot({ path: W('s-link-embed.png') }); return tools(p); });
  await guest('/s/token-que-nao-existe', 'link que não existe', async (p) => (await p.getByRole('heading').allTextContents()).join('|'));

  // Em moldura de outra origem.
  const framed = async (src, name, kind = 'iframe') => {
    const g = await open(b, { perms: false });
    const refused = [];
    g.page.on('console', (m) => { if (/frame-ancestors|X-Frame-Options|refused to (frame|display)/i.test(m.text())) refused.push(m.text().replace(/\s+/g, ' ').slice(0, 170)); });
    try {
      await g.page.goto(`${outra}?kind=${kind}&src=${encodeURIComponent(base + src)}`);
      await g.page.waitForTimeout(4500);
      let seen;
      if (kind === 'img') seen = `imagem ${await g.page.locator('#alvo').evaluate((i) => `${i.naturalWidth}x${i.naturalHeight}`)}`;
      else {
        const f = g.page.frames().find((x) => x !== g.page.mainFrame());
        let inside = 'sem documento';
        try { inside = await Promise.race([new Promise((_, no) => setTimeout(() => no(new Error('a moldura não respondeu em 5 s (página de erro do navegador)')), 5000)), f.evaluate(() => ({ url: location.href.replace(/[A-Za-z0-9_-]{20,}/, '<token>'), canvas: document.querySelectorAll('canvas').length, botoes: document.querySelectorAll('button').length, mic: document.featurePolicy?.allowsFeature('microphone'), tela: document.featurePolicy?.allowsFeature('display-capture'), texto: document.body.innerText.slice(0, 50) }))]); inside = JSON.stringify(inside); } catch (e) { inside = 'moldura sem acesso: ' + String(e).slice(0, 80); }
        seen = `dentro da moldura: ${inside}; recusas no console: ${JSON.stringify(refused)}`;
      }
      await g.page.screenshot({ path: W(`s-moldura-${name.replace(/\W+/g, '-').slice(0, 40)}.png`) });
      // a recusa de moldura aparece no console como erro de política: aqui ela é o resultado esperado, não violação do app
      g.log.viol = g.log.viol.filter((v) => !/frame-ancestors/.test(v));
      await step(g.page, g.log, `outra origem → ${name}`, seen);
    } catch (e) { await step(g.page, g.log, `outra origem → ${name}`, 'FALHOU NO SCRIPT: ' + String(e).split('\n')[0].slice(0, 200)); }
    await g.ctx.close();
  };
  await framed(`/s/${view}?embed=1`, 'link de leitura com ?embed=1');
  await framed(`/s/${view}`, 'link de leitura sem embed');
  await framed(`/s/${edit}?embed=1`, 'link de edição com ?embed=1');
  await framed(`/s/${edit}`, 'link de edição sem embed');
  await framed(`/s/${view}?embed=1&embed=0`, 'embed=1&embed=0');
  await framed(`/s/${view}?EMBED=1`, 'EMBED=1');
  await framed(`/s/${view}?embed=true`, 'embed=true');
  await framed(`/s/x/../${view}?embed=1`, 'caminho com .. e embed=1');
  await framed('/', 'workspace (/)');
  await framed(`/scene/${id}`, 'editor (/scene/id)');
  await framed(`/scene/${id}?embed=1`, 'editor com ?embed=1');
  await framed('/login', 'login');
  await framed('/api/me', 'API JSON');
  await framed(`/api/public/s/${embeds[0].token}/embed.svg`, 'figura de incorporação como <img>', 'img');
  await b.close();
  other.close();
})();
