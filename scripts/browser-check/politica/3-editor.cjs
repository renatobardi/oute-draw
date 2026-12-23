// Comentário, histórico, Mermaid colado, código do diagrama, Biblioteca, slides (PDF e PPTX), apresentação,
// outros formatos, copiar imagem, documento (digitar, figura, imprimir, Markdown), compartilhar e tema.
// Pede a IA ligada no app (uma OPENROUTER_API_KEY qualquer: o Mermaid colado não chama a IA).
// Deixa o id do desenho em `cena-2.txt` e os links em `links.json` para os scripts seguintes.
const { base, launch, open, step, api, names, W, baseElements } = require('./apoio.cjs');
const fs = require('fs');
(async () => {
  const b = await launch(process.env.BROWSER || 'chromium');
  const { ctx, page, log } = await open(b);
  await ctx.addInitScript(() => { window.__prints = 0; window.print = () => { window.__prints++; window.__printImgs = [...document.querySelectorAll('.doc-print img')].map((i) => `${i.src.slice(0, 24)} ${i.naturalWidth}x${i.naturalHeight}`); window.__printText = document.querySelector('.doc-print')?.textContent?.slice(0, 60); setTimeout(() => window.dispatchEvent(new Event('afterprint')), 50); }; });
  let bad = 0;
  const S = async (n, s) => { bad += await step(page, log, n, s); };
  const T = async (n, fn) => { try { await S(n, await fn()); } catch (e) { await S(n, 'FALHOU NO SCRIPT: ' + String(e).split('\n')[0].slice(0, 200)); await page.screenshot({ path: W(`fail-${n.replace(/\W+/g, '-').slice(0, 30)}.png`) }); await page.keyboard.press('Escape').catch(() => {}); } };
  const dl = async (click, timeout = 60000) => { const [d] = await Promise.all([page.waitForEvent('download', { timeout }), click()]); const p = W('baixado-' + d.suggestedFilename().replace(/[^\w.-]/g, '_')); await d.saveAs(p); const buf = fs.readFileSync(p); return `${d.suggestedFilename()} ${buf.length} bytes, começa com ${JSON.stringify(buf.subarray(0, 4).toString('latin1'))}`; };
  const id = (await api(page, 'POST', '/api/scenes', { title: 'Exercício da política', elements: baseElements })).body.id;
  fs.writeFileSync(W('cena-2.txt'), id);
  const scene = async () => (await api(page, 'GET', `/api/scenes/${id}`)).body.scene;
  await page.goto(`${base}/scene/${id}`);
  await page.getByRole('button', { name: 'Biblioteca' }).waitFor();
  await page.waitForTimeout(2500);
  await S('abrir desenho', '');

  await T('comentário: criar', async () => {
    await page.getByRole('button', { name: 'Comentários' }).click();
    await page.getByRole('button', { name: 'Novo comentário' }).click();
    await page.mouse.click(600, 250);
    await page.getByPlaceholder('Escreva um comentário. @ menciona alguém').fill('Comentário de teste <b>x</b>');
    await page.keyboard.press('Control+Enter');
    await page.waitForTimeout(1200);
    const c = (await api(page, 'GET', `/api/scenes/${id}/comments`)).body;
    await page.getByRole('button', { name: 'Fechar painel' }).click();
    return `comentários no servidor: ${JSON.stringify(c).length > 20 ? (c.comments ?? c).length : 0}`;
  });
  await T('histórico: nomear versão e prévia', async () => {
    await page.getByRole('button', { name: 'Histórico' }).click();
    await page.getByRole('button', { name: 'Nomear versão atual' }).click();
    await page.keyboard.type('versão um');
    await page.getByRole('button', { name: 'Salvar versão' }).click();
    await page.waitForTimeout(1000);
    await page.getByRole('button', { name: 'Prévia' }).first().click();
    await page.waitForTimeout(1500);
    const dlgs = await names(page, 'dialog');
    await page.screenshot({ path: W('s-historico-previa.png') });
    await page.keyboard.press('Escape');
    const v = (await api(page, 'GET', `/api/scenes/${id}/versions`)).body;
    await page.getByRole('button', { name: 'Fechar painel' }).click();
    return `versões: ${(v.versions ?? v).length}; prévia abriu: ${JSON.stringify(dlgs).slice(0, 80)}`;
  });
  await T('IA: Mermaid colado (flowchart)', async () => {
    const before = (await scene()).elements.length;
    await page.getByRole('button', { name: 'Texto para diagrama (IA)' }).click();
    const d = page.getByRole('dialog');
    await d.getByRole('tab', { name: 'Mermaid' }).click();
    await d.getByRole('textbox', { name: 'Código Mermaid' }).fill('flowchart LR\n  navegador[Navegador] --> nginx --> app[(App Go)]\n  app -->|SQL| banco[(Banco)]');
    await d.getByRole('button', { name: 'Inserir no desenho' }).click();
    await d.waitFor({ state: 'hidden', timeout: 30000 });
    await page.waitForTimeout(2500);
    return `elementos: ${before} → ${(await scene()).elements.length}`;
  });
  await T('IA: Mermaid colado (sequência, vira imagem/SVG)', async () => {
    const before = (await scene()).elements.length;
    await page.getByRole('button', { name: 'Texto para diagrama (IA)' }).click();
    const d = page.getByRole('dialog');
    await d.getByRole('tab', { name: 'Mermaid' }).click();
    await d.getByRole('textbox', { name: 'Código Mermaid' }).fill('sequenceDiagram\n  Alice->>Bob: Olá\n  Bob-->>Alice: Oi');
    await d.getByRole('button', { name: 'Inserir no desenho' }).click();
    await d.waitFor({ state: 'hidden', timeout: 30000 });
    await page.waitForTimeout(2500);
    const s = await scene();
    return `elementos: ${before} → ${s.elements.length}; tipos novos: ${[...new Set(s.elements.slice(before).map((e) => e.type))].join(',')}`;
  });
  for (const [nome, code] of [['pizza', 'pie title Bichos\n  "Cães" : 40\n  "Gatos" : 60'], ['classes', 'classDiagram\n  Animal <|-- Gato\n  Animal : +nome\n  Animal: +falar()'], ['mindmap', 'mindmap\n  root((raiz))\n    A\n    B'], ['gantt', 'gantt\n  title Plano\n  dateFormat YYYY-MM-DD\n  section A\n  Tarefa :a1, 2026-01-01, 30d'], ['ER', 'erDiagram\n  CLIENTE ||--o{ PEDIDO : faz'], ['estado', 'stateDiagram-v2\n  [*] --> Ativo\n  Ativo --> [*]']]) {
    await T(`IA: Mermaid colado (${nome})`, async () => {
      const before = (await scene()).elements.length;
      await page.getByRole('button', { name: 'Texto para diagrama (IA)' }).click();
      const d = page.getByRole('dialog');
      await d.getByRole('tab', { name: 'Mermaid' }).click();
      await d.getByRole('textbox', { name: 'Código Mermaid' }).fill(code);
      await d.getByRole('button', { name: 'Inserir no desenho' }).click();
      await Promise.race([d.waitFor({ state: 'hidden', timeout: 30000 }), d.getByRole('alert').waitFor({ timeout: 30000 })]).catch(() => {});
      const alert = (await d.isVisible()) ? await d.getByRole('alert').textContent().catch(() => 'diálogo aberto sem aviso') : '';
      if (await d.isVisible()) await page.keyboard.press('Escape');
      await page.waitForTimeout(2000);
      const s = await scene();
      return `elementos: ${before} → ${s.elements.length}${alert ? `; aviso: ${alert}` : ''}; tipos novos: ${[...new Set(s.elements.slice(before).map((e) => e.type))].join(',')}`;
    });
  }
  await page.screenshot({ path: W('s-mermaid.png') });
  await T('código do diagrama: aplicar (layout)', async () => {
    const direto = page.getByRole('button', { name: 'Código do diagrama' });
    await direto.click();
    await page.getByRole('textbox', { name: 'Código do diagrama' }).fill('a "Gateway" [icone: servidor]\nb "Banco" [icone: banco]\nc "Fila"\na > b : SQL\na > c');
    await page.getByRole('button', { name: 'Aplicar' }).click();
    await page.waitForTimeout(4000);
    const alerts = await page.getByRole('alert').allTextContents();
    const s = await scene();
    await page.screenshot({ path: W('s-codigo.png') });
    await page.getByRole('button', { name: 'Fechar painel' }).click();
    return `elementos com marca do código: ${s.elements.filter((e) => e.customData?.dsl).length}; avisos: ${JSON.stringify(alerts)}`;
  });
  await T('biblioteca: abrir e inserir ícone', async () => {
    const before = (await scene()).elements.length;
    await page.getByRole('button', { name: 'Biblioteca' }).click();
    await page.waitForTimeout(1500);
    const first = page.locator('aside[data-panel] button[title^="Inserir"]').first();
    const t = await first.getAttribute('title');
    await first.click();
    await page.waitForTimeout(2500);
    await page.getByRole('button', { name: 'Fechar painel' }).click();
    return `${t}; elementos: ${before} → ${(await scene()).elements.length}`;
  });
  await T('slides: criar slide, PDF e PPTX', async () => {
    await page.getByRole('button', { name: 'Slide', exact: true }).click();
    await page.mouse.move(420, 200); await page.mouse.down(); await page.mouse.move(900, 560, { steps: 6 }); await page.mouse.up();
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Slides' }).click();
    await page.waitForTimeout(1000);
    const pdf = await dl(() => page.getByRole('button', { name: 'PDF', exact: true }).click());
    await page.waitForTimeout(500);
    const pptx = await dl(() => page.getByRole('button', { name: 'PPTX', exact: true }).click());
    return `${pdf}; ${pptx}`;
  });
  await T('apresentar: abrir e sair', async () => {
    await page.locator('aside[data-panel]').getByRole('button', { name: 'Apresentar' }).first().click();
    await page.waitForTimeout(1500);
    const btns = (await names(page, 'button')).join('|').slice(0, 120);
    await page.screenshot({ path: W('s-apresentar.png') });
    await page.keyboard.press('Escape');
    await page.waitForTimeout(500);
    return `botões na apresentação: ${btns}`;
  });
  await T('outros formatos: três arquivos', async () => {
    const out = [];
    for (const n of [/Outros quadros/, /draw\.io/, /Visio/]) {
      await page.getByRole('button', { name: 'Menu' }).click();
      await page.getByRole('menuitem', { name: 'Outros formatos…' }).click();
      out.push(await dl(() => page.getByRole('dialog').getByRole('button', { name: n }).click()));
      await page.waitForTimeout(400);
      if (await page.getByRole('dialog').isVisible()) await page.keyboard.press('Escape');
    }
    return out.join('; ');
  });
  await T('salvar em arquivo', async () => {
    await page.getByRole('button', { name: 'Menu' }).click();
    return dl(() => page.getByRole('menuitem', { name: 'Salvar em arquivo' }).click());
  });
  await T('copiar imagem (diálogo Exportar → Copiar)', async () => {
    await ctx.grantPermissions(['clipboard-read', 'clipboard-write', 'microphone']).catch(() => {});
    await page.getByRole('button', { name: 'Menu' }).click();
    await page.getByRole('menuitem', { name: 'Exportar imagem…' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Copiar' }).click();
    await page.waitForTimeout(1500);
    const types = await page.evaluate(async () => { try { return (await navigator.clipboard.read()).flatMap((i) => i.types); } catch (e) { return String(e); } });
    if (await page.getByRole('dialog').isVisible()) await page.keyboard.press('Escape');
    return `área de transferência: ${JSON.stringify(types)}`;
  });
  await T('documento: digitar, tabela, figura', async () => {
    await page.getByRole('button', { name: 'Documento', exact: true }).click();
    const doc = page.getByRole('textbox', { name: 'Documento' });
    await doc.click();
    await page.keyboard.type('# Título do documento\nUm parágrafo com **negrito** e um link https://exemplo.com \n');
    await page.getByRole('button', { name: 'Inserir tabela' }).click();
    await page.waitForTimeout(300);
    await page.getByRole('button', { name: 'Inserir figura' }).click();
    await page.waitForTimeout(1500);
    await page.getByRole('dialog').getByRole('button', { name: /Slide 1/ }).click();
    await page.waitForTimeout(2500);
    const figs = await page.locator('figure img, figure svg, [data-figure] img').evaluateAll((els) => els.map((i) => `${(i.src || i.tagName).slice(0, 20)} ${i.naturalWidth || 0}x${i.naturalHeight || 0}`));
    await page.screenshot({ path: W('s-doc-figura.png') });
    return `figuras no documento: ${JSON.stringify(figs)}`;
  });
  await T('documento: exportar em PDF (impressão) e Markdown', async () => {
    await page.getByRole('button', { name: 'Exportar em PDF' }).click();
    await page.waitForTimeout(2500);
    const p = await page.evaluate(() => ({ n: window.__prints, imgs: window.__printImgs, text: window.__printText }));
    const md = await dl(() => page.getByRole('button', { name: 'Exportar em Markdown' }).click());
    await page.screenshot({ path: W('s-documento.png') });
    return `print() chamado ${p.n}x; figuras na folha: ${JSON.stringify(p.imgs)}; texto: ${JSON.stringify(p.text)}; ${md}`;
  });
  await T('compartilhar: criar link de leitura e de edição; token de incorporação', async () => {
    await page.getByRole('button', { name: 'Desenho', exact: true }).click();
    await page.getByRole('button', { name: 'Compartilhar', exact: true }).click();
    const d = page.getByRole('dialog');
    await d.getByRole('button', { name: 'Criar link' }).click();
    await page.waitForTimeout(800);
    await d.getByRole('combobox').first().selectOption({ label: 'Pode editar e comentar' });
    await d.getByRole('button', { name: 'Criar link' }).click();
    await page.waitForTimeout(800);
    await d.getByRole('button', { name: 'Criar token de incorporação' }).click();
    await page.waitForTimeout(800);
    const btns = (await names(page, 'button')).slice(-14).join('|');
    await page.screenshot({ path: W('s-compartilhar.png') });
    const shares = (await api(page, 'GET', `/api/scenes/${id}/shares`)).body;
    const embeds = (await api(page, 'GET', `/api/scenes/${id}/embeds`)).body;
    fs.writeFileSync(W('links.json'), JSON.stringify({ shares, embeds }));
    await page.keyboard.press('Escape');
    return `links: ${JSON.stringify(shares).match(/"mode":"\w+"/g)}; botões: ${btns}`;
  });
  await T('tema: trocar para escuro e voltar', async () => {
    await page.getByRole('button', { name: 'Tema escuro' }).click();
    await page.waitForTimeout(800);
    const dark = await page.evaluate(() => document.documentElement.classList.contains('dark'));
    await page.screenshot({ path: W('s-editor-escuro.png') });
    await page.getByRole('button', { name: 'Tema claro' }).click();
    await page.waitForTimeout(500);
    return `classe dark depois do clique: ${dark}; de volta: ${await page.evaluate(() => document.documentElement.classList.contains('dark'))}`;
  });
  await b.close();
  console.log('passos com violação:', bad);
})();
