// #447: o tempo de desenhar, no compilador de `web/src`, o maior diagrama que o servidor aceita (300 nós, 600 ligações, 8 níveis de
// grupo, dentro dos 20.000 caracteres), em vista plana e em isométrica. É a medição "contra a base" do AGENTS.md: rode com o
// checkout da `main` (`DRAW_REPO=<pasta>`, vista plana, que é a única que ela tem) e com o do PR.
// Uso: [DRAW_REPO=<pasta do checkout>] [DRAW_VISTA=isometrica] [DRAW_RODADAS=3] node vista-tempo.mjs
// Precisa do Node 22.6+ (lê os `.ts` direto) e de `npm ci` + `npm run icons` em `web/` do checkout medido.
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const repo = resolve(process.env.DRAW_REPO ?? join(dirname(fileURLToPath(import.meta.url)), "../.."));
const vista = process.env.DRAW_VISTA ?? "";
const rodadas = Number(process.env.DRAW_RODADAS ?? 3);
const dsl = (f) => import(pathToFileURL(join(repo, "web/src/dsl", f)).href);
const { compileDiagram } = await dsl("compile.ts");
const { parseCode } = await dsl("index.ts");

const lines = vista ? [`estilo vista: ${vista}`] : [];
for (let depth = 0; depth < 8; depth++) lines.push(`grupo "G${depth}" {`);
for (let i = 0; i < 300; i++) lines.push(`n${i} [icone: ${i % 2 ? "banco" : "servidor"}]`);
for (let depth = 0; depth < 8; depth++) lines.push("}");
for (let i = 0; i < 299; i++) lines.push(`n${i} > n${i + 1}`);
for (let i = 0; i < 295; i++) lines.push(`n${i} > n${i + 5}`);
for (let i = 0; i < 6; i++) lines.push(`n${i} > n${i + 17}`);
const source = lines.join("\n");
const parsed = parseCode(source);
if (parsed.errors.length) throw new Error(JSON.stringify(parsed.errors[0]));

// Relógio e tempo de CPU do processo: numa máquina com outra carga o relógio oscila e o de CPU quase não.
const tempos = [];
const cpus = [];
let elementos = 0;
for (let i = 0; i < rodadas; i++) {
  const cpu = process.cpuUsage();
  const t = performance.now();
  const out = await compileDiagram(parsed.diagram, source);
  tempos.push(Math.round(performance.now() - t));
  const gasto = process.cpuUsage(cpu);
  cpus.push(Math.round((gasto.user + gasto.system) / 1000));
  elementos = out.elements.length;
}
const mediana = (l) => [...l].sort((a, b) => a - b)[Math.floor(l.length / 2)];
console.log(`${repo}: vista ${vista || "plana"}, ${parsed.diagram.nodes.length} nós, ${parsed.diagram.edges.length} ligações, ${source.length} caracteres, ${elementos} elementos; ${rodadas} rodadas; relógio ${tempos.join(", ")} ms (mediana ${mediana(tempos)}); CPU ${cpus.join(", ")} ms (mediana ${mediana(cpus)})`);
