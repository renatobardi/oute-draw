// "Contra a base" do catálogo com os dez modelos da #421. Roda os módulos da base (OUTE_BASE) e os desta árvore lado
// a lado, sem servidor. Quem prepara as duas árvores é `modelos.sh`:
//   OUTE_BASE=<checkout da base> OUTE_SEMENTE=<n> bash scripts/contra-a-base/modelos.sh compara|carga
//
// compara: sorteia (OUTE_SEMENTE) operações da galeria e de quem usa um modelo que já existia, e compara o resultado:
// buscar (com etapa ou sem) e apertar Enter, contar por etapa, ver a miniatura, escolher o estilo, desenhar o modelo
// (plano e isométrico) e ler o código de volta, e o roteiro de produção escolher o cartão pelo nome.
// Fica fora, porque a issue manda mudar: os dez modelos novos. Eles são tirados do resultado do PR antes de comparar;
// a ordem dos antigos entre si tem de ser a mesma. Por isso o Enter só é comparado quando o primeiro achado do PR não é
// um modelo novo ("eventos", por exemplo, passa a achar também "Arquitetura por eventos").
// carga: o catálogo inteiro dez vezes: a miniatura de cada cartão, como "Novo desenho" calcula ao abrir, e 200 buscas.
import assert from "node:assert/strict";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const mode = process.argv[2];
const baseDir = process.env.OUTE_BASE;
if (!baseDir || !["compara", "carga"].includes(mode)) {
  console.error("uso: OUTE_BASE=<checkout da base> [OUTE_SEMENTE=<n>] node scripts/contra-a-base/modelos.mjs compara|carga");
  process.exit(2);
}
const here = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

const load = async (dir) => {
  const at = (path) => import(pathToFileURL(resolve(dir, path)).href);
  const [models, search, style, preview, dsl, compile, draw, packs, e2e] = await Promise.all(
    ["web/src/models/index.ts", "web/src/gallery/search.ts", "web/src/gallery/style.ts", "web/src/models/preview.ts", "web/src/dsl/index.ts", "web/src/dsl/compile.ts", "web/src/engine/draw.ts", "web/src/dsl/packs.ts", "e2e/prod/lib/app.mjs"].map(at),
  );
  await packs.loadBrands();
  await packs.loadClouds();
  return { ...models, ...search, ...style, ...preview, ...dsl, ...compile, ...draw, ...e2e };
};
const base = await load(baseDir);
const pr = await load(here);
const OLD = new Set(base.MODELS.map((m) => m.id));
const NEW = pr.MODELS.filter((m) => !OLD.has(m.id));

if (mode === "carga") {
  const measure = async (side) => {
    const many = Array.from({ length: 10 }, (_, n) => side.MODELS.map((m) => ({ ...m, id: `${m.id}-${n}` }))).flat();
    const t = performance.now();
    for (const m of many) await side.previewOf(m);
    for (let i = 0; i < 200; i++) side.stageCounts(many, side.filterModels(many, "arquitetura").length ? "a" : "");
    return { n: many.length, s: (performance.now() - t) / 1000 };
  };
  const [b, p] = [await measure(base), await measure(pr)];
  console.log(`oute-carga: ${b.n} cartões na base e ${p.n} no PR, ${b.s.toFixed(1)} s na base, ${p.s.toFixed(1)} s no PR`);
  process.exit(0);
}

let seed = Number(process.env.OUTE_SEMENTE ?? 1) >>> 0;
const random = () => {
  seed = (seed + 0x6d2b79f5) >>> 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const pick = (list) => list[Math.floor(random() * list.length)];

// O que se digita na busca: palavras, pedaços e nomes dos modelos da base e do PR, com e sem acento e caixa.
const WORDS = [...new Set(pr.MODELS.flatMap((m) => [m.name, m.hint, ...m.keywords]).flatMap((t) => [t, ...t.split(/\s+/)]))].concat("", "  ", "xyz", "arquitetura", "c4", "decisao", "eventos", "dependencias");
const typed = () => {
  const word = () => {
    let w = pick(WORDS);
    if (random() < 0.3) w = w.slice(0, 1 + Math.floor(random() * w.length));
    if (random() < 0.3) w = w.toUpperCase();
    if (random() < 0.3) w = base.fold(w);
    return w;
  };
  return random() < 0.25 ? `${word()} ${word()}` : word();
};
const STAGE_IDS = base.STAGES.map((s) => s.id);
const presetIds = [undefined, ...base.CODE_STYLES.map((p) => p.id)];

/** O que sobra do resultado do PR depois de tirar os dez. */
const old = (models) => models.filter((m) => OLD.has(m.id)).map((m) => m.id);
const modelIn = (side, id) => side.MODELS.find((m) => m.id === id);
const styled = (side, id, preset) => side.styledCode(modelIn(side, id), side.CODE_STYLES.find((p) => p.id === preset));
/** O roteiro de produção de cada árvore, contra os cartões dela: o nome do cartão clicado. */
const clickedBy = async (side, name) => {
  const clicked = [];
  const any = { getByRole: () => any, waitFor: async () => {}, click: async () => {} };
  const cards = side.MODELS.map((m) => ({ id: m.id, text: `${m.name} ${m.hint}` }));
  await side.createFromModel({ getByRole: () => ({ getByRole: (_, { name: n }) => (n instanceof RegExp ? { click: async () => clicked.push(...cards.filter((c) => n.test(c.text)).map((c) => c.id)) } : any) }) }, name);
  return clicked;
};
const drawn = async (side, code) => {
  const d = side.parseCode(code);
  assert.deepEqual(d.errors, [], code);
  const out = await side.compileDiagram(d.diagram, code);
  const scene = out.elements.map(side.toSceneElement);
  return { elements: JSON.stringify(out.elements, (k, v) => (k === "source" ? undefined : v)), back: side.codeFromScene(scene) };
};

const cases = { K1: 0, K16: 0, K18: 0, K19: 0, K22: 0, K23: 0 };
const OPS = [
  [35, async () => {
    const q = random() < 0.1 ? "arquitetura" : typed();
    const stage = random() < 0.3 ? pick(STAGE_IDS) : undefined;
    const [b, p] = [base.filterModels(base.MODELS, q, stage), pr.filterModels(pr.MODELS, q, stage)];
    cases.K22++;
    cases.K16++;
    const what = `busca ${JSON.stringify(q)} ${stage ?? ""}`;
    if (!assertSame(old(p), b.map((m) => m.id), what)) return false;
    // Enter escolhe o primeiro.
    return p[0] && OLD.has(p[0].id) ? assertSame(p[0].id, b[0].id, `${what}: Enter`) : true;
  }],
  [10, async () => {
    const q = typed();
    const [b, p] = [base.stageCounts(base.MODELS, q), pr.stageCounts(pr.MODELS, q)];
    cases.K22++;
    for (const m of pr.filterModels(NEW, q)) p.set(m.stage, p.get(m.stage) - 1);
    return assertSame(Object.fromEntries([...p].filter(([, n]) => n).sort()), Object.fromEntries([...b].sort()), `contagem ${JSON.stringify(q)}`);
  }],
  [10, async () => {
    // Abrir "Novo desenho" sem digitar: os seis de sempre vêm primeiro.
    cases.K16++;
    return assertSame(pr.MODELS.slice(0, 6).map((m) => [m.id, m.name, m.hint]), base.MODELS.slice(0, 6).map((m) => [m.id, m.name, m.hint]), "os seis primeiros");
  }],
  [15, async () => {
    const id = pick([...OLD]);
    cases.K23++;
    const strip = (list) => JSON.stringify(list, (k, v) => (["id", "containerId", "elementId"].includes(k) ? undefined : v));
    return assertSame(strip(await pr.previewOf(modelIn(pr, id))), strip(await base.previewOf(modelIn(base, id))), `miniatura ${id}`);
  }],
  [20, async () => {
    const [id, preset] = [pick([...OLD]), pick(presetIds)];
    const [b, p] = [styled(base, id, preset), styled(pr, id, preset)];
    cases.K23++;
    if (!assertSame(p, b, `código ${id} ${preset}`)) return false;
    if (b === undefined) return true;
    const flat = await drawn(pr, p);
    cases.K18++;
    if (!assertSame(flat, await drawn(base, b), `desenho ${id} ${preset}`)) return false;
    // Trocar para isométrica; sequência, raia, tabela e grade a recusam, nas duas.
    const iso = pr.withStyle(p, { view: "isometric" }, true);
    cases.K19++;
    if (pr.parseCode(iso).errors.length) return assertSame(pr.parseCode(iso).errors, base.parseCode(iso).errors, `isométrico recusado ${id}`);
    return assertSame(await drawn(pr, iso), await drawn(base, iso), `isométrico ${id} ${preset}`);
  }],
  [10, async () => {
    const name = pick(["Arquitetura", "Fluxo", "Sequência", "Modelo de dados", "Roadmap", "Retro"]);
    cases.K1++;
    return assertSame(await clickedBy(pr, name), await clickedBy(base, name), `roteiro: ${name}`);
  }],
];

let differences = 0;
function assertSame(actual, expected, what) {
  try {
    assert.deepStrictEqual(actual, expected);
    return true;
  } catch {
    differences++;
    if (differences <= 20) console.log(`diferença: ${what}: PR ${JSON.stringify(actual)?.slice(0, 200)} base ${JSON.stringify(expected)?.slice(0, 200)}`);
    return false;
  }
}

const total = OPS.reduce((n, [w]) => n + w, 0);
const operations = Number(process.env.OUTE_OPERACOES ?? 2000);
for (let i = 0; i < operations; i++) {
  let r = random() * total;
  await OPS.find(([w]) => (r -= w) < 0)[1]();
}
console.log(`oute-casos: ${Object.entries(cases).map(([k, n]) => `${k}=${n}`).join(" ")}`);
console.log(`oute-compara: ${operations} operações, ${differences} diferenças`);
process.exit(differences ? 1 : 0);
