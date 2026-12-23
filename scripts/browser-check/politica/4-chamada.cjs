// Chamada de voz e compartilhar tela entre duas janelas, com microfone e tela falsos (Chromium), no desenho
// do 3-editor.cjs. No Firefox só o microfone é falso; no WebKit a chamada não é exercitada.
const { base, launch, open, step, names, W } = require('./apoio.cjs');
const fs = require('fs');
(async () => {
  const b = await launch(process.env.BROWSER || 'chromium');
  const id = fs.readFileSync(W('cena-2.txt'), 'utf8');
  const mk = async () => {
    const o = await open(b);
    await o.ctx.addInitScript(() => { const P = window.RTCPeerConnection; window.__pcs = []; window.RTCPeerConnection = function (...a) { const pc = new P(...a); window.__pcs.push(pc); return pc; }; window.RTCPeerConnection.prototype = P.prototype; });
    await o.page.goto(`${base}/scene/${id}`);
    await o.page.getByRole('button', { name: 'Biblioteca' }).waitFor();
    return o;
  };
  const A = await mk(), B = await mk();
  await A.page.waitForTimeout(2000);
  const pol = await A.page.evaluate(() => !document.featurePolicy ? 'sem document.featurePolicy neste navegador' : ({ mic: document.featurePolicy.allowsFeature('microphone'), tela: document.featurePolicy.allowsFeature('display-capture'), camera: document.featurePolicy.allowsFeature('camera'), geo: document.featurePolicy.allowsFeature('geolocation') }));
  await step(A.page, A.log, 'A: abrir o editor; o que a Permissions-Policy deixa', JSON.stringify(pol));
  await A.page.getByRole('button', { name: 'Chamada' }).click();
  await A.page.getByRole('button', { name: 'Entrar na chamada' }).click(); // o aviso do endereço IP (#298)
  await A.page.getByRole('button', { name: 'Sair da chamada' }).waitFor({ timeout: 15000 });
  await B.page.getByRole('button', { name: 'Chamada' }).click();
  await B.page.getByRole('button', { name: 'Entrar na chamada' }).click();
  await B.page.getByRole('button', { name: 'Sair da chamada' }).waitFor({ timeout: 15000 });
  await A.page.waitForTimeout(6000);
  const state = (p) => p.evaluate(async () => Promise.all(window.__pcs.map(async (pc) => { const stats = await pc.getStats(); let bytes = 0; stats.forEach((s) => { if (s.type === 'inbound-rtp') bytes += s.bytesReceived || 0; }); return `${pc.connectionState}/ice ${pc.iceConnectionState}, faixas recebidas: ${pc.getReceivers().map((r) => r.track?.kind + ':' + r.track?.readyState).join(',')}, bytes recebidos: ${bytes}`; })));
  await step(A.page, A.log, 'A: entrar na chamada (microfone falso)', `barra: ${(await names(A.page, 'button')).slice(-3).join('|')}; conexões: ${JSON.stringify(await state(A.page))}`);
  await step(B.page, B.log, 'B: entrar na chamada (microfone falso)', `conexões: ${JSON.stringify(await state(B.page))}`);
  await A.page.getByRole('button', { name: 'Silenciar microfone' }).click();
  await A.page.waitForTimeout(500);
  await step(A.page, A.log, 'A: silenciar microfone', `botões: ${(await names(A.page, 'button')).slice(-3).join('|')}`);
  await A.page.getByRole('button', { name: 'Compartilhar tela' }).click();
  await A.page.waitForTimeout(6000);
  const vids = (p) => p.locator('video').evaluateAll((v) => v.map((x) => `${x.videoWidth}x${x.videoHeight} pausado=${x.paused} origem=${x.srcObject ? 'MediaStream' : x.src.slice(0, 20)}`));
  await A.page.screenshot({ path: W('s-chamada-A.png') }); await B.page.screenshot({ path: W('s-chamada-B.png') });
  await step(A.page, A.log, 'A: compartilhar tela (tela falsa)', `botões: ${(await names(A.page, 'button')).slice(-3).join('|')}; vídeos em A: ${JSON.stringify(await vids(A.page))}`);
  await step(B.page, B.log, 'B: vê a tela de A', `vídeos em B: ${JSON.stringify(await vids(B.page))}; conexões: ${JSON.stringify(await state(B.page))}`);
  await A.page.getByRole('button', { name: 'Sair da chamada' }).click();
  await A.page.waitForTimeout(800);
  await step(A.page, A.log, 'A: sair da chamada', `botão Chamada de volta: ${await A.page.getByRole('button', { name: 'Chamada' }).isVisible()}`);
  await b.close();
})();
