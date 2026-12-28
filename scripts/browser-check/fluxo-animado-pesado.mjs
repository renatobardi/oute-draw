// #385: o SVG animado de pior caso num `<img>`. Cada desenho cobre a imagem com uma coisa cara de pintar e tem uma seta que corre: mede
// os quadros por segundo e o maior vão da página que o mostra. É de onde saem os pesos de `weight` (`internal/render/motion.go`).
// Sem argumento usa, por caso, quase o maior desenho que ainda sai animado. Uso: BROWSER=… node fluxo-animado-pesado.mjs [caso] [quantos]
import { api, base, engine, launch, log, open } from "./lib.mjs";

const varios = (n) => Array.from({ length: n }, (_, i) => i);
const comum = { strokeColor: "#1c1917", roughness: 0, version: 1, versionNonce: 1, seed: 1, isDeleted: false, opacity: 100, strokeWidth: 2 };
const seta = { ...comum, id: "s", type: "arrow", x: 0, y: 0, width: 900, height: 500, points: [[0, 0], [900, 500]], endArrowhead: "triangle" };
const casos = (N) => ({
  base:[seta],
  opaco:varios(N).map((i) => ({...comum,id:"r"+i,type:"rectangle",x:i%30,y:i%20,width:900,height:500,backgroundColor:"#ddedff",opacity:50})),
  cheio:varios(N).map((i) => ({...comum,id:"r"+i,type:"rectangle",x:i%30,y:i%20,width:900,height:500,backgroundColor:"#ddedff"})),
  recorte:[...varios(N).map((i) => ({...comum,id:"r"+i,type:"rectangle",x:-10+i%30,y:-10+i%20,width:900,height:500,frameId:"f",backgroundColor:"#ddedff",opacity:50})),{...comum,id:"f",type:"frame",x:0,y:0,width:890,height:480}],
  pontilhado:varios(N).map((i) => ({...comum,id:"r"+i,type:"ellipse",x:i%30,y:i%20,width:900,height:500,strokeStyle:"dotted",backgroundColor:"transparent"})),
  traco:varios(Math.ceil(N / 20)).map((i) => ({...comum,id:"t"+i,type:"freedraw",x:0,y:0,width:900,height:500,strokeWidth:4,points:varios(400).map((k) => [(k*137+i*7)%900,(k*211+i*13)%500])})),
  setas:varios(N - 1).map((i) => ({...seta,id:"a"+i,roundness:{type:2},points:varios(20).map((k) => [(k*137+i)%900,(k*211+i)%500])})),
  tracejado:varios(N).map((i) => ({...comum,id:"r"+i,type:"rectangle",x:i%30,y:i%20,width:900,height:500,strokeStyle:"dashed",backgroundColor:"transparent"})),
  texto:varios(N).map((i) => ({...comum,id:"t"+i,type:"text",x:i%400,y:(i*7)%480,width:400,height:20,fontSize:16,fontFamily:6,text:"palavras para medir o texto ".repeat(3)})),
  
});
const QUASE = { base: 1, opaco: 16, cheio: 32, recorte: 12, pontilhado: 11, traco: 20, setas: 43, tracejado: 64, texto: 900 };
const so = process.argv[2];
const browser = await launch();
const { page } = await open(browser, { width: 1280, theme: "claro" });
for (const [nome, n] of Object.entries(QUASE)) {
  if (so && so !== nome) continue;
  const N = Number(process.argv[3] ?? n);
  const id = (await api(page, "POST", "/api/scenes", { title: "Pesado (teste)", elements: nome === "base" ? [seta] : [...casos(N)[nome], seta] })).body.id;
  const token = (await api(page, "POST", `/api/scenes/${id}/embeds`)).body.token;
  const url = `${base}/api/public/s/${token}/embed.svg?animated=1`;
  const svg = await (await page.context().request.fetch(url)).text();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const p = await ctx.newPage();
  await p.setContent(`<body style="margin:0"><img src="${url}" style="max-width:100%">`);
  await p.locator("img").evaluate((i) => i.decode());
  await p.waitForTimeout(500);
  const [fps, vao] = await p.evaluate(() => new Promise((ok) => {
    const vaos = [];
    let antes = performance.now();
    const inicio = antes;
    const passo = () => {
      const agora = performance.now();
      vaos.push(agora - antes);
      antes = agora;
      if (agora - inicio < 3000) requestAnimationFrame(passo);
      else ok([Math.round((vaos.length / (agora - inicio)) * 10000) / 10, Math.round(Math.max(...vaos))]);
    };
    requestAnimationFrame(passo);
  }));
  log(`[${engine}] ${nome} × ${N}: ${svg.length} bytes, ${(svg.match(/<animateMotion /g) ?? []).length} pontos, ${fps} quadros por segundo, maior vão ${vao} ms`);
  await ctx.close();
}
await browser.close();
