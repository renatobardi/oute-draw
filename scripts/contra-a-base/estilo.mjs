// "Contra a base" do repintar de estilo (#425): `web/src/dsl/restyle.ts`. Roda o código da base (OUTE_BASE) e o desta
// árvore lado a lado, sem servidor nem navegador. Instala as dependências do web nas duas, se faltarem. Na raiz:
//   OUTE_BASE=<checkout da base> OUTE_SEMENTE=<n> node scripts/contra-a-base/estilo.mjs compara|carga
//
// compara: sorteia operações do uso real sobre sete diagramas (arquitetura, isométrico, peças, sequência, raia, tabela e grade),
// com formas feitas à mão que têm papel, aplica as mesmas na base e no PR e compara TODOS os campos de todos os
// elementos depois de cada uma. Um código que a linguagem não lê faz o roteiro falhar, e o começo da saída diz as peças que
// cada diagrama trouxe. As peças (#451) têm diagrama próprio. As operações: trocar Cor, Acabamento, Tipo, Conector ou Texto; um estilo pronto; um estilo do time; ligar e
// tirar a paleta (a do Padrão do Draw, a do Alto contraste ou nenhuma); trocar o papel de uma ou várias peças; mover,
// redimensionar e apagar peças; desfazer; reabrir o desenho; Aplicar o código de novo (os elementos do código saem do
// layout, a paleta sai e o feito à mão fica); repetir a operação anterior.
//
// Fica fora, porque a #425 manda mudar (testes em web/src/dsl/contrast.test.ts): o traço (contínuo, tracejado, pontos), a
// trama e, na forma feita à mão, a espessura, postos à mão. A base os apaga no repintar de Cor. Nenhuma operação os põe.
// Com eles fica fora o texto escuro sobre trama posta à mão (a base o deixa claro).
// E as laterais do bloco isométrico na troca de papel: a base as deixa com a cor do papel de antes (defeito achado na #425).
// Por isso a troca de papel que alcança um bloco escolhe, nas duas árvores, o quadrado e as laterais dele.
// E o ícone claro sobre trama posta à mão: o PR o passa para a tinta escura (sem trama da mão aqui, não acontece).
//
// carga: 5.000 nós no mesmo lugar (um repintar de Cor, ligar o Alto contraste e sair dele) e um desenho montado para pesar:
// um bloco com 100 faces de 1.000 pontos e 5.000 textos claros do mesmo nó (repintar só a fonte e, onde há a ação, trocar a
// trama). O tempo é a soma dos dois.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const mode = process.argv[2];
const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const baseDir = process.env.OUTE_BASE && resolve(process.env.OUTE_BASE);
if (!baseDir || !["compara", "carga"].includes(mode)) {
  console.error("uso: OUTE_BASE=<checkout da base> [OUTE_SEMENTE=<n>] node scripts/contra-a-base/estilo.mjs compara|carga");
  process.exit(2);
}

const load = async (dir) => {
  const web = join(dir, "web");
  const run = (...args) => {
    const r = spawnSync("npm", args, { cwd: web, stdio: ["ignore", "ignore", "inherit"] });
    if (r.status !== 0) throw new Error(`npm ${args.join(" ")} falhou em ${web}`);
  };
  if (!existsSync(join(web, "node_modules"))) run("ci", "--no-audit", "--no-fund");
  // Só gera o que falta: o teste deste roteiro roda ao lado de outros, que leem os mesmos arquivos.
  if (!["brands.gen.json", "cloud.gen.json"].every((f) => existsSync(join(web, "src/dsl", f)))) run("run", "--silent", "icons");
  if (!existsSync(join(web, "src/models/index.gen.ts"))) run("run", "--silent", "models");
  const from = (file) => import(pathToFileURL(join(web, "src", file)).href);
  const [dsl, draw] = await Promise.all([from("dsl/index.ts"), from("engine/draw.ts")]);
  const [compile, team] = await Promise.all([from("dsl/compile.ts"), from("dsl/team.ts")]);
  return {
    ...dsl,
    OUTE_STYLE: team.OUTE_STYLE,
    applyTeamStyle: team.applyTeamStyle,
    scene: async (source) => {
      const { diagram, errors } = dsl.parseCode(source);
      if (errors.length) throw new Error(`diagrama não lido em ${dir}: ${errors.map((e) => `linha ${e.line}: ${e.message}`).join("; ")}\n${source}`);
      return (await compile.compileDiagram(diagram, source)).elements.map(draw.toSceneElement);
    },
  };
};
const trees = { base: await load(baseDir), pr: await load(root) };

const fixture = readFileSync(join(root, "web/test/fixtures/arquitetura.dsl"), "utf8");
const DIAGRAMS = {
  arquitetura: fixture,
  isometrico: `estilo vista: isométrica\n${fixture}`,
  pecas: `a "Um" [icone: peca-servidor, papel: servico]\nb "Dois" [icone: peca-servidor, papel: mensageria]\nc "Três" [papel: dados]\na > b\nb > c`,
  sequencia: `sequencia\nservico "API" [papel: servico]\ndb "Banco" [papel: dados]\nservico > db : grava\ndb --> servico : ok`,
  raia: `raia\ngrupo "Pessoa" papel: pessoa {\n  a "Pede" [papel: pessoa]\n}\ngrupo "Time" {\n  b "Faz" [papel: servico]\n  c "Entrega" [papel: destaque]\n}\na > b\nb > c`,
  tabela: `tabela\ncliente "Cliente" [papel: dados] { id: uuid chave; nome: texto }\npedido "Pedido" [papel: servico] {\n  id: uuid chave\n  cliente: uuid ref\n}\ncliente 1 > * pedido : faz`,
  grade: `grade\ncolunas: "Hoje", "Depois"\nlinhas: "Time", "Produto"\na "Um" [linha: "Time", coluna: "Hoje", papel: servico]\nb "Dois" [linha: "Produto", coluna: "Depois", papel: dados]`,
};
const SOURCES = Object.values(DIAGRAMS);
/** Um time com outras cores, além do Padrão do Draw. */
const TEAM = Object.fromEntries(
  ["#52525b", "#155e9c", "#a8322d", "#1f6b41", "#93600a", "#9d5570", "#63409a", "#0b626b"].map((stroke, i) => [["externo", "servico", "seguranca", "dados", "mensageria", "destaque", "pessoa", "ia"][i], { stroke, soft: "#eef2f5" }]),
);
const ROLES = ["externo", "servico", "seguranca", "dados", "mensageria", "destaque", "pessoa", "ia"];
const VALUES = { color: ["pastel", "strong", "outline"], finish: ["clean", "sketch"], font: ["inter", "mono", "handwritten"], connector: ["elbow", "straight", "arc"], text: ["s", "m", "l"] };
const HAND = ["rectangle", "diamond", "ellipse", "text", "line"].map((type, i) => ({ id: `hand-${type}`, type, x: -400, y: i * 90, width: 120, height: 60, strokeColor: "#1e1e1e", backgroundColor: "transparent", strokeWidth: 1, strokeStyle: "solid", fillStyle: "solid", roughness: 0, ...(type === "text" ? { text: "à mão", fontSize: 16, fontFamily: 6 } : {}), customData: { role: ROLES[i] } }));

const seed = Number(process.env.OUTE_SEMENTE ?? 1) >>> 0;
let state = seed || 1;
const random = () => {
  state = (state + 0x6d2b79f5) >>> 0;
  let t = Math.imul(state ^ (state >>> 15), 1 | state);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const pick = (list) => list[Math.floor(random() * list.length)];
const patched = (els, patches) => els.map((e) => (patches.has(e.id) ? { ...e, ...patches.get(e.id) } : e));
const stable = (v) => JSON.stringify(v, (_, x) => (x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x));

async function compara() {
  const fresh = { base: [], pr: [] };
  for (const name of ["base", "pr"]) for (const source of SOURCES) fresh[name].push(await trees[name].scene(source));
  Object.keys(DIAGRAMS).forEach((name, i) => {
    const parts = {};
    for (const e of fresh.pr[i]) if (e.customData?.dsl?.k) parts[e.customData.dsl.k] = (parts[e.customData.dsl.k] ?? 0) + 1;
    console.log(`diagrama ${name}: ${Object.entries(parts).map(([k, n]) => `${k} ${n}`).join(", ")}`);
  });
  const total = Number(process.env.OUTE_OPERACOES ?? 3000);
  const session = 40;
  let done = 0;
  let differences = 0;
  const count = {};
  while (done < total) {
    const at = Math.floor(random() * SOURCES.length);
    const pages = Object.fromEntries(["base", "pr"].map((n) => [n, { els: structuredClone([...fresh[n][at], ...HAND]), past: [] }]));
    let last;
    // O estilo do time é do navegador, não do desenho: cada sessão começa no Padrão do Draw.
    for (const tree of Object.values(trees)) tree.applyTeamStyle(tree.OUTE_STYLE);
    for (let i = 0; i < session && done < total; i++, done++) {
      const ids = pages.pr.els.filter((e) => !e.isDeleted).map((e) => e.id);
      const some = () => Array.from({ length: 1 + Math.floor(random() * 4) }, () => pick(ids));
      const kind = pick(["chave", "chave", "chave", "estilo", "paleta", "paleta", "papel", "papel", "mover", "redimensionar", "apagar", "desfazer", "reabrir", "aplicar", "repetir", "estilo do time"]);
      let op = { kind };
      if (kind === "chave") {
        const key = pick(Object.keys(VALUES));
        op.change = { style: { [key]: pick(VALUES[key]) } };
      } else if (kind === "estilo") {
        const preset = pick(trees.pr.STYLE_PRESETS);
        const high = trees.pr.styleFromScene(pages.pr.els)?.palette === "contraste";
        op.change = { style: { ...preset.style, ...(preset.palette ? { palette: preset.palette } : high ? { palette: undefined } : {}) } };
      } else if (kind === "paleta") op.change = { style: { palette: pick(["contraste", "contraste", "oute", undefined]) } };
      else if (kind === "papel") {
        const ids = some();
        const nodes = new Set(pages.pr.els.filter((e) => ids.includes(e.id)).map((e) => e.customData?.dsl?.id).filter(Boolean));
        const blocks = new Set(pages.pr.els.filter((e) => e.customData?.dsl?.k === "nside" && nodes.has(e.customData.dsl.id)).map((e) => e.customData.dsl.id));
        const faces = pages.pr.els.filter((e) => ["node", "nside"].includes(e.customData?.dsl?.k) && blocks.has(e.customData.dsl.id)).map((e) => e.id);
        op.change = { role: { ids: [...ids, ...faces], role: pick(ROLES) } };
      }
      else if (kind === "mover") op = { kind, ids: some(), dx: Math.floor(random() * 401) - 200, dy: Math.floor(random() * 401) - 200 };
      else if (kind === "redimensionar") op = { kind, ids: some(), by: 0.5 + random() };
      else if (kind === "apagar") op.ids = [pick(ids)];
      else if (kind === "estilo do time") {
        // Como no painel: o time passa a valer, e um pedido só leva as cinco chaves e tira a paleta do desenho.
        op.team = pick(["oute", "outro"]);
        op.change = { style: { ...Object.fromEntries(Object.entries(VALUES).map(([k, v]) => [k, pick(v)])), palette: undefined } };
      }
      else if (kind === "repetir") op = last ?? { kind: "reabrir" };
      count[op.kind] = (count[op.kind] ?? 0) + 1;
      for (const name of ["base", "pr"]) {
        const page = pages[name];
        const before = page.els;
        if (op.team) trees[name].applyTeamStyle(op.team === "oute" ? trees[name].OUTE_STYLE : { ...trees[name].OUTE_STYLE, palette: TEAM });
        if (op.change) page.els = patched(before, trees[name].restyleScene(before, op.change).patches);
        else if (op.kind === "mover") page.els = before.map((e) => (op.ids.includes(e.id) ? { ...e, x: e.x + op.dx, y: e.y + op.dy } : e));
        else if (op.kind === "redimensionar") page.els = before.map((e) => (op.ids.includes(e.id) ? { ...e, width: e.width * op.by, height: e.height * op.by } : e));
        else if (op.kind === "apagar") page.els = before.map((e) => (op.ids.includes(e.id) ? { ...e, isDeleted: true } : e));
        else if (op.kind === "desfazer") page.els = page.past.pop() ?? before;
        else if (op.kind === "reabrir") page.els = JSON.parse(JSON.stringify(before));
        else if (op.kind === "aplicar") page.els = [...structuredClone(fresh[name][at]), ...before.filter((e) => e.id.startsWith("hand-"))];
        if (op.kind !== "desfazer" && op.kind !== "reabrir") page.past.push(before);
      }
      last = op;
      const [base, pr] = [stable(pages.base.els), stable(pages.pr.els)];
      if (base !== pr) {
        differences++;
        const other = new Map(pages.base.els.map((e) => [e.id, e]));
        const e = pages.pr.els.find((e) => stable(e) !== stable(other.get(e.id)));
        const fields = e ? Object.keys({ ...e, ...other.get(e.id) }).filter((k) => stable(e[k]) !== stable(other.get(e.id)?.[k])) : ["ordem"];
        if (differences <= 10) console.log(`diferença na operação ${done} (diagrama ${at}): ${JSON.stringify(op)}; ${e?.id}: ${fields.map((k) => `${k} ${JSON.stringify(other.get(e?.id)?.[k])} → ${JSON.stringify(e?.[k])}`).join(", ")}`);
        // Para não contar a mesma diferença de novo, o PR volta a partir do que a base tem.
        pages.pr.els = structuredClone(pages.base.els);
      }
    }
  }
  console.log(`semente ${seed}; operações: ${Object.entries(count).map(([k, n]) => `${k} ${n}`).join(", ")}`);
  console.log(`oute-compara: ${done} operações, ${differences} diferenças`);
  process.exitCode = differences ? 1 : 0;
}

async function carga() {
  const size = 5000;
  const times = {};
  for (const name of ["base", "pr"]) {
    const tree = trees[name];
    const scene = await tree.scene(SOURCES[0]);
    const node = scene.find((e) => e.customData?.dsl?.k === "node");
    const many = Array.from({ length: size }, (_, i) => ({ ...node, id: `n-${i}`, customData: { ...node.customData, role: ROLES[i % ROLES.length], dsl: { ...node.customData.dsl, id: `n${i}`, doc: undefined } } }));
    let els = [...scene, ...many];
    const start = performance.now();
    for (const style of [{ color: "strong" }, { palette: "contraste" }, { palette: undefined }]) els = patched(els, tree.restyleScene(els, { style }).patches);
    let spent = performance.now() - start;
    const iso = await tree.scene(`estilo vista: isométrica\na "Um" [papel: servico]\nb "Dois"\na > b`);
    const part = (k) => iso.find((e) => e.customData?.dsl?.k === k && e.customData.dsl.id === "a");
    const points = Array.from({ length: 1000 }, (_, i) => [i % 100, Math.floor(i / 100)]);
    const faces = Array.from({ length: 100 }, (_, i) => ({ ...part("nside"), id: `face-${i}`, points }));
    const texts = Array.from({ length: size }, (_, i) => ({ ...part("nlabel"), id: `text-${i}`, x: 1e6, strokeColor: "#fbfaf8" }));
    const tile = { ...part("node"), fillStyle: "cross-hatch" };
    const heavy = [tile, ...faces, ...texts];
    const again = performance.now();
    tree.restyleScene(heavy, { style: { font: "mono" } });
    tree.inkOnFill?.(heavy, new Set([tile.id]));
    spent += performance.now() - again;
    times[name] = (spent / 1000).toFixed(2);
  }
  console.log(`oute-carga: ${size} nós no mesmo lugar e um bloco com 100 faces e ${size} textos, ${times.base} s na base, ${times.pr} s no PR`);
}

await (mode === "compara" ? compara() : carga());
