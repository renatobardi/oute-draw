// "Contra a base" da seta levada entre duas telas (#641): o motor que acerta o diagrama (web/src/engine/diagram.ts).
// Roda o módulo da base (OUTE_BASE) e o desta árvore lado a lado, sem servidor. Antes, em web/ das duas:
// `npm ci && npm run icons` (os `*.gen.json` que a linguagem importa não são versionados).
// Na raiz do repositório:
//   OUTE_BASE=<checkout da base> [OUTE_SEMENTE=<n>] node scripts/contra-a-base/seta-duas-pessoas.mjs compara|carga
//
// compara: sorteia (OUTE_SEMENTE) OUTE_OPERACOES operações do uso real (3.000, se não disser) em raia deitada, raia em
// pé e grupo de dois níveis, aplica as mesmas nos dois motores e compara lugar, tamanho e pontos de toda peça depois
// de cada uma. As operações: arrastar um ou dois passos, arrastar um quadro (grupo ou faixa), mover com o teclado,
// desfazer, refazer, dobrar uma seta à mão, puxar uma ponta, apagar uma seta, o colaborador mover um passo, recarregar.
//
// Fica fora, porque é o que a #641 manda mudar: o colaborador mover um passo que esta tela moveu (ou o quadro dele).
// A tela que só assiste deixa de traçar de novo essa seta. Quem prova esse caminho são os testes de duas telas de
// web/src/engine/diagram.test.ts.
//
// carga: 12.000 elementos ou mais; esta tela move todos os passos (passa a vigiar toda seta) e o colaborador move
// todos de novo, com as setas. É o caminho que a #641 mudou.
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const mode = process.argv[2];
const here = dirname(fileURLToPath(import.meta.url));
const baseDir = process.env.OUTE_BASE;
if (!baseDir || !["compara", "carga"].includes(mode)) {
  console.error("uso: OUTE_BASE=<checkout da base> [OUTE_SEMENTE=<n>] node scripts/contra-a-base/seta-duas-pessoas.mjs compara|carga");
  process.exit(2);
}
const from = (dir, file) => import(pathToFileURL(resolve(dir, "web/src", file)).href);
const pr = resolve(here, "../..");
const makers = { base: (await from(baseDir, "engine/diagram.ts")).followDiagram, pr: (await from(pr, "engine/diagram.ts")).followDiagram };
const { compileDiagram } = await from(pr, "dsl/compile.ts");
const { parseCode } = await from(pr, "dsl/index.ts");
const { loadBrands } = await from(pr, "dsl/packs.ts");
const { toSceneElement } = await from(pr, "engine/draw.ts");
await loadBrands();

const scene = async (code) => {
  const { diagram, errors } = parseCode(code);
  if (errors.length) throw new Error(JSON.stringify(errors));
  const { elements } = await compileDiagram(diagram, code);
  return elements.map((e) => ({ version: 1, ...toSceneElement(e) }));
};
const dsl = (e) => e.customData?.dsl ?? {};
const shape = (e) => JSON.stringify([e.id, !!e.isDeleted, e.x, e.y, e.width, e.height, e.points ?? null]);

/** O arrasto como a biblioteca o faz: move a seleção e leva só as pontas das setas presas a ela. */
const drag = (els, ids, dx, dy) =>
  els.map((e) => {
    if (ids.has(e.id)) return { ...e, x: e.x + dx, y: e.y + dy, version: e.version + 1 };
    if (e.type !== "arrow") return e;
    const [a, b] = [ids.has(e.startBinding?.elementId), ids.has(e.endBinding?.elementId)];
    if (!a && !b) return e;
    const abs = e.points.map(([x, y], i) => {
      const go = (i === 0 && a) || (i === e.points.length - 1 && b);
      return [e.x + x + (go ? dx : 0), e.y + y + (go ? dy : 0)];
    });
    return { ...e, x: abs[0][0], y: abs[0][1], points: abs.map(([x, y]) => [x - abs[0][0], y - abs[0][1]]), version: e.version + 1 };
  });
const apply = (els, patches) => (patches.size ? els.map((e) => (patches.has(e.id) ? { ...e, ...patches.get(e.id), version: e.version + 1 } : e)) : els);
const settle = (page, rest = true, drop = false) => (page.els = apply(page.els, page.follow.behind(page.els, rest, drop).patches));

if (mode === "compara") {
  const RAIA = (dir) => `raia\nestilo direcao: ${dir}\ngrupo "A" {\n  um "Um"\n  quatro "Quatro"\n}\ngrupo "B" {\n  dois "Dois"\n}\ngrupo "C" {\n  tres "Três"\n}\num > dois : vai\ndois > tres : volta\ntres > quatro\num > quatro : dentro\n`;
  const GRUPOS = `cliente "Cliente"\ngrupo "Servidor" {\n  api "API"\n  grupo "Dados" {\n    banco "Banco"\n    fila "Fila"\n  }\n}\ncliente > api : pede\napi > banco : lê\napi > fila\nfila > banco\n`;
  const scenes = [await scene(RAIA("direita")), await scene(RAIA("baixo")), await scene(GRUPOS)];
  const total = Number(process.env.OUTE_OPERACOES ?? 3000);
  let seed = Number(process.env.OUTE_SEMENTE ?? 1) >>> 0;
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32;
  const int = (a, b) => a + Math.floor(random() * (b - a + 1));
  const any = (list) => list[Math.floor(random() * list.length)];
  const delta = () => [int(-12, 12) * 5, int(-12, 12) * 5];

  let now, pages, mine, undo, redo, left;
  const restart = (cena, clock) => {
    pages = Object.fromEntries(Object.entries(makers).map(([name, make]) => [name, { follow: make(clock), els: cena }]));
    for (const page of Object.values(pages)) page.follow.behind(page.els, true);
    [mine, undo, redo] = [new Set(), null, null];
  };
  now = 0;
  const clock = () => now;
  restart(scenes[0], clock);
  left = 0;
  let [done, differences, byColleague] = [0, 0, 0];
  const examples = [];
  while (done < total) {
    if (!left--) {
      left = int(8, 30);
      restart(any(scenes), clock);
    }
    now += any([50, 1000, 4000, 11000]);
    const live = () => pages.base.els.filter((e) => !e.isDeleted);
    const nodes = [...new Set(live().flatMap((e) => (dsl(e).k === "node" ? [e.groupIds?.find((g) => g.startsWith("dsl-ng-")) ?? e.id] : [])))];
    const unit = (g) => new Set(live().filter((e) => e.id === g || e.groupIds?.includes(g)).map((e) => e.id));
    const frames = live().filter((e) => dsl(e).k === "group");
    const arrows = live().filter((e) => e.type === "arrow" && e.startBinding && e.endBinding);
    const roll = random();
    let name, change;
    if (roll < 0.3) {
      const ids = new Set([...unit(any(nodes)), ...(random() < 0.3 ? unit(any(nodes)) : [])]);
      const [dx, dy] = delta();
      name = "arrastar passos";
      change = { ids, dx, dy, steps: int(1, 6) };
      for (const id of ids) mine.add(id);
    } else if (roll < 0.45) {
      const frame = any(frames);
      const ids = unit(frame.groupIds?.[0] ?? frame.id);
      ids.add(frame.id);
      const [dx, dy] = delta();
      name = "arrastar um quadro";
      change = { ids, dx, dy, steps: int(1, 6) };
      // O quadro leva os passos dele: daqui em diante o colaborador não os move nesta cena.
      for (const n of nodes) for (const id of unit(n)) mine.add(id);
    } else if (roll < 0.52) {
      const ids = unit(any(nodes));
      const [dx, dy] = [any([-5, -1, 1, 5]), any([-5, -1, 0, 1, 5])];
      for (const id of ids) mine.add(id);
      name = "teclado";
      change = (els) => drag(els, ids, dx, dy);
    } else if (roll < 0.64 && (undo || redo)) {
      const [back, forth] = redo && (random() < 0.5 || !undo) ? ["refazer", redo] : ["desfazer", undo];
      name = back;
      change = (els, key) => els.map((e) => (forth[key].has(e.id) ? { ...forth[key].get(e.id), version: e.version + 1 } : e));
    } else if (roll < 0.71 && arrows.length) {
      const id = any(arrows).id;
      const tip = random() < 0.5;
      name = tip ? "puxar uma ponta" : "dobrar uma seta";
      change = (els) =>
        els.map((e) => {
          if (e.id !== id) return e;
          const k = tip ? e.points.length - 1 : Math.floor(e.points.length / 2);
          return { ...e, points: e.points.map((p, i) => (i === k ? [p[0] + (tip ? 3 : 9), p[1] + (tip ? 3 : 9)] : p)), version: e.version + 1 };
        });
    } else if (roll < 0.75 && arrows.length) {
      const id = any(arrows).id;
      name = "apagar uma seta";
      change = (els) => els.map((e) => (e.id === id ? { ...e, isDeleted: true, version: e.version + 1 } : e));
    } else {
      const free = nodes.filter((n) => [...unit(n)].every((id) => !mine.has(id)));
      if (!free.length) continue;
      const ids = unit(any(free));
      const [dx, dy] = delta();
      name = "colaborador move um passo";
      byColleague++;
      for (const page of Object.values(pages)) {
        const before = page.els;
        page.els = drag(page.els, ids, dx, dy);
        page.follow.accept(page.els.filter((e, k) => e !== before[k]));
        settle(page);
      }
      change = null;
    }
    const before = Object.fromEntries(Object.entries(pages).map(([key, page]) => [key, new Map(page.els.map((e) => [e.id, e]))]));
    if (change) {
      for (const [key, page] of Object.entries(pages)) {
        if (typeof change === "function") {
          page.els = change(page.els, key);
          settle(page);
        } else {
          const click = new Map(page.els.map((e) => [e.id, e]));
          for (let k = 1; k <= change.steps; k++) {
            const last = page.els;
            const moved = drag(last, change.ids, 0, 0).map((e) => (change.ids.has(e.id) ? { ...e, x: click.get(e.id).x + Math.round((change.dx * k) / change.steps), y: click.get(e.id).y + Math.round((change.dy * k) / change.steps) } : e));
            page.els = moved;
            settle(page, false);
          }
          settle(page, false, true);
          settle(page, true);
        }
      }
      const snapshot = Object.fromEntries(Object.entries(pages).map(([key, page]) => [key, new Map(page.els.flatMap((e) => (before[key].has(e.id) && shape(e) !== shape(before[key].get(e.id)) ? [[e.id, before[key].get(e.id)]] : [])))]));
      if (name === "desfazer") [undo, redo] = [null, snapshot];
      else if (name === "refazer") [undo, redo] = [snapshot, null];
      else [undo, redo] = [snapshot, null];
    } else [undo, redo] = [null, null];
    done++;
    const [a, b] = [pages.base.els.map(shape), pages.pr.els.map(shape)];
    const wrong = a.findIndex((s, i) => s !== b[i]);
    if (wrong >= 0 || a.length !== b.length) {
      differences++;
      if (examples.length < 5) examples.push(`operação ${done} (${name}): base ${a[wrong]}, PR ${b[wrong]}`);
      pages.pr.els = pages.base.els;
    }
  }
  for (const line of examples) console.log(line);
  console.log(`operações com o colaborador: ${byColleague}`);
  console.log(`oute-compara: ${done} operações, ${differences} diferenças`);
  process.exit(differences ? 1 : 0);
}

// carga
const code = Array.from({ length: 140 }, (_, i) => `grupo "G${i}" {\n  a${i} "A"\n  b${i} "B"\n}\na${i} > b${i} : liga\n`).join("");
const one = await scene(code);
let cena = one;
for (let copy = 1; cena.length < 12000; copy++)
  cena = cena.concat(
    one.map((e) => ({
      ...e,
      id: `${e.id}~${copy}`,
      x: e.x + copy * 3000,
      groupIds: e.groupIds?.map((g) => `${g}~${copy}`),
      startBinding: e.startBinding && { ...e.startBinding, elementId: `${e.startBinding.elementId}~${copy}` },
      endBinding: e.endBinding && { ...e.endBinding, elementId: `${e.endBinding.elementId}~${copy}` },
    })),
  );
const nodes = new Set(cena.filter((e) => e.groupIds?.some((g) => g.startsWith("dsl-ng-"))).map((e) => e.id));
const time = (make) => {
  const page = { follow: make(), els: cena };
  page.follow.behind(page.els, true);
  const t0 = performance.now();
  page.els = drag(page.els, nodes, 20, 10);
  settle(page, false);
  settle(page, false, true);
  settle(page, true);
  for (let k = 0; k < 5; k++) {
    const before = page.els;
    page.els = drag(page.els, nodes, 5, 5);
    page.follow.accept(page.els.filter((e, i) => e !== before[i]));
    settle(page, true);
  }
  return (performance.now() - t0) / 1000;
};
const base = time(makers.base);
const head = time(makers.pr);
console.log(`oute-carga: ${cena.length} elementos, ${base.toFixed(2)} s na base, ${head.toFixed(2)} s no PR`);
process.exit(head > 30 || (head > 1 && head > 3 * base) ? 1 : 0);
