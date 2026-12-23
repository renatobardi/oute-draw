// #288 e #292: a chamada em três navegadores separados (três processos), sob a política imposta. Dois membros
// de contas diferentes entram na chamada e um convidado abre o link de leitura. Confere, pelo `getStats`:
//  1. cada membro recebe bytes de áudio do outro, e o som recebido não é silêncio;
//  2. com a tela compartilhada, o outro membro recebe bytes de vídeo e vê a imagem;
//  3. o convidado não abre conexão de mídia, não recebe sinalização e não tem faixa nem vídeo;
//  4. nenhuma violação da política de conteúdo em nenhum dos três.
// No Chromium o microfone e a tela são os falsos do próprio navegador. No Firefox só o
// microfone é falso do navegador; no WebKit, nenhum. O que falta o roteiro troca por um tom e um canvas.
// Uso: PLAYWRIGHT=… DRAW_URL=… [BROWSER=webkit] node chamada-tres-navegadores.mjs   (app local em DRAW_AUTH_MODE=proxy)
import { createRequire } from "node:module";
import { networkInterfaces } from "node:os";

const pw = createRequire(import.meta.url)(process.env.PLAYWRIGHT ?? "playwright");
const base = process.env.DRAW_URL ?? "http://127.0.0.1:8099";
const eng = process.env.BROWSER ?? "chromium";
const endereco = Object.values(networkInterfaces()).flat().find((i) => i.family === "IPv4" && !i.internal)?.address ?? "127.0.0.1";
let falhas = 0;
const confere = (ok, texto) => { if (!ok) falhas++; console.log(`${ok ? "ok" : "FALHA"}: ${texto}`); };

const instrumento = (falsa) => {
  window.__viol = []; window.__pcs = []; window.__sinal = 0;
  document.addEventListener("securitypolicyviolation", (e) => window.__viol.push(`${e.effectiveDirective} ${e.blockedURI}`));
  const RTC = window.RTCPeerConnection;
  window.RTCPeerConnection = class extends RTC { constructor(...a) { super(...a); window.__pcs.push(this); }
    // O WebKit esconde o endereço local num nome `.local`, que só a rede de verdade resolve: numa máquina só, vai o endereço dela.
    addIceCandidate(c) { return super.addIceCandidate(c?.candidate && falsa ? { ...(c.toJSON?.() ?? c), candidate: c.candidate.replace(/[\w-]+\.local/, falsa) } : c); } };
  const WS = window.WebSocket;
  window.WebSocket = class extends WS { constructor(...a) { super(...a); this.addEventListener("message", (e) => { if (/"t":"(rtc|call)"/.test(e.data)) window.__sinal++; }); } };
  if (falsa) {
    // No protótipo: o WebKit refaz o objeto `mediaDevices`, e o que se pendura nele se perde.
    if (!/Firefox/.test(navigator.userAgent)) MediaDevices.prototype.getUserMedia = async () => {
      const ac = new AudioContext(), o = ac.createOscillator(), d = ac.createMediaStreamDestination();
      o.connect(d); o.start(); void ac.resume(); window.__ac = ac;
      return d.stream;
    };
    MediaDevices.prototype.getDisplayMedia = async () => {
      const c = document.createElement("canvas"); c.width = 640; c.height = 360;
      const g = c.getContext("2d"); let n = 0;
      setInterval(() => { g.fillStyle = `hsl(${(n += 7) % 360} 80% 50%)`; g.fillRect(0, 0, 640, 360); }, 50);
      return c.captureStream(20);
    };
  }
};
const args = ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", "--auto-select-desktop-capture-source=Entire screen"];
const abre = async (email) => {
  const b = await pw[eng].launch(eng === "chromium" ? { args } : eng === "firefox" ? { firefoxUserPrefs: { "media.navigator.streams.fake": true, "media.navigator.permission.disabled": true } } : {});
  const ctx = await b.newContext({ baseURL: base, viewport: { width: 1280, height: 800 }, ...(email && { extraHTTPHeaders: { "X-Forwarded-Email": email } }), ...(eng === "chromium" && { permissions: ["microphone"] }) });
  await ctx.addInitScript(instrumento, eng === "chromium" ? "" : endereco);
  const page = await ctx.newPage();
  const consola = [];
  page.on("console", (m) => /Content.Security.Policy|violates/i.test(m.text()) && consola.push(m.text().slice(0, 200)));
  return { b, ctx, page, consola };
};
const midia = (page) => page.evaluate(async () => {
  const out = { conexoes: window.__pcs.length, estados: window.__pcs.map((p) => p.connectionState), audio: 0, energia: 0, video: 0, quadros: 0 };
  for (const pc of window.__pcs) for (const s of (await pc.getStats()).values()) if (s.type === "inbound-rtp") { out[s.kind] += s.bytesReceived ?? 0; out.energia += s.totalAudioEnergy ?? 0; out.quadros += s.framesDecoded ?? 0; }
  return out;
});

const ana = await abre("ana@exemplo.test"), edu = await abre("edu@exemplo.test"), cv = await abre();
const post = async (p, data) => (await ana.ctx.request.post(p, { data })).json();
const slug = (await (await ana.ctx.request.get("/api/me")).json()).workspaces[0].slug;
await edu.ctx.request.get("/api/me");
const { id } = await post(`/api/w/${slug}/scenes`, { title: "Chamada em três navegadores" });
const { token } = await post(`/api/w/${slug}/scenes/${id}/shares`, { mode: "view" });
for (const m of [ana, edu]) { await m.page.goto(`/w/${slug}/scene/${id}`); await m.page.getByRole("button", { name: "Chamada", exact: true }).waitFor(); }
await cv.page.goto(`/s/${token}`);
await cv.page.getByText("Somente leitura").first().waitFor({ state: "attached" });
for (const m of [ana, edu]) {
  await m.page.getByRole("button", { name: "Chamada", exact: true }).click();
  await m.page.getByRole("dialog").getByRole("button", { name: "Entrar na chamada" }).click();
  await m.page.getByRole("button", { name: "Sair da chamada" }).waitFor();
}
await ana.page.waitForTimeout(5000);
const a1 = await midia(ana.page), e1 = await midia(edu.page);
await ana.page.waitForTimeout(3000);
const a2 = await midia(ana.page), e2 = await midia(edu.page);
console.log(`${eng} ${ana.b.version()}`);
for (const [nome, x, y] of [["ana", a1, a2], ["edu", e1, e2]]) confere(y.estados.join() === "connected" && y.audio > x.audio && x.audio > 0, `${nome}: conexão "${y.estados}", áudio recebido ${x.audio} → ${y.audio} bytes em 3 s, energia ${y.energia.toFixed(4)}`);
await ana.page.getByRole("button", { name: "Compartilhar tela" }).click();
await ana.page.waitForTimeout(6000);
const e3 = await midia(edu.page);
const vista = await edu.page.locator("video").evaluateAll((v) => v.map((x) => `${x.videoWidth}x${x.videoHeight}`));
confere(e3.video > 0 && vista.some((x) => !x.startsWith("0")), `edu recebe a tela de ana: ${e3.video} bytes de vídeo, ${e3.quadros} quadros, vídeo ${vista}`);
const g = await midia(cv.page);
const gv = await cv.page.evaluate(() => ({ sinal: window.__sinal, videos: document.querySelectorAll("video, audio").length, botao: [...document.querySelectorAll("button")].filter((x) => /chamada/i.test(x.getAttribute("aria-label") ?? x.textContent)).length }));
confere(g.conexoes === 0 && g.audio + g.video === 0 && gv.sinal === 0 && gv.videos === 0 && gv.botao === 0, `convidado de leitura: ${g.conexoes} conexões, ${g.audio + g.video} bytes de mídia, ${gv.sinal} mensagens de chamada, ${gv.videos} elementos de vídeo ou áudio, ${gv.botao} botões de chamada`);
await ana.page.getByRole("button", { name: "Sair da chamada" }).click();
await edu.page.waitForTimeout(1000);
const fim = await edu.page.evaluate(() => window.__pcs.map((p) => p.connectionState));
confere(fim.every((x) => x === "closed"), `ana saiu: a conexão de edu está "${fim}"`);
for (const [nome, x] of [["ana", ana], ["edu", edu], ["convidado", cv]]) { const v = [...(await x.page.evaluate(() => window.__viol)), ...x.consola]; confere(v.length === 0, `${nome}: ${v.length} violações da política ${v.join(" | ")}`); }
for (const x of [ana, edu, cv]) await x.b.close();
process.exit(falhas ? 1 : 0);
