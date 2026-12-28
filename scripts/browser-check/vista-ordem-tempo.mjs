// #447: o tempo de `isoPaintOrder` com 50.000 elementos (o limite de `internal/scene/document.go`), todas peças de bloco, fora de ordem.
// Uso: node vista-ordem-tempo.mjs [caminho do isoOrder.ts] (Node 22.6+)
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const mod = await import(pathToFileURL(resolve(process.argv[2] ?? "web/src/engine/isoOrder.ts")).href);
const blocks = 12500;
const els = [];
for (let i = 0; i < blocks; i++) {
  const y = (blocks - i) * 10, g = `g${i}`;
  const base = { x: i, width: 100, height: 60, isDeleted: false, groupIds: [g] };
  const m = (k, x = {}) => ({ customData: { dsl: { k, id: `b${i}`, ...x } } });
  els.push({ ...base, id: `b${i}-l`, type: "line", y, ...m("nside", { part: "left" }) }, { ...base, id: `b${i}-r`, type: "line", y, ...m("nside", { part: "right" }) }, { ...base, id: `b${i}`, type: "diamond", y, ...m("node", { iso: 1 }) }, { ...base, id: `b${i}-t`, type: "text", y, height: 17, ...m("nlabel") });
}
els.forEach((e, i) => (e.index = `a${String(i).padStart(6, "0")}`));
const t = performance.now();
const r = mod.isoPaintOrder(els);
console.log(`${els.length} elementos: ${Math.round(performance.now() - t)} ms, ${r.size} índices novos`);
