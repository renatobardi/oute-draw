// O que acompanha a peça movida num diagrama feito pelo código (#565, #566, #483), com o diagrama como o compilador o faz.
import assert from "node:assert/strict";
import { before, test } from "node:test";

import { compileDiagram } from "../dsl/compile.ts";
import { decompile } from "../dsl/decompile.ts";
import { parseCode } from "../dsl/index.ts";
import { loadBrands } from "../dsl/packs.ts";
import { followArrowLabels } from "./arrowLabels.ts";
import { followDiagram, type DiagramFollower } from "./diagram.ts";
import { toSceneElement } from "./draw.ts";

type El = Record<string, any>;

before(async () => {
  await loadBrands();
});

const FLOW = `inicio "Início" [forma: terminal]
ok "Aprovado?" [forma: decisao]
seguir "Seguir"
revisar "Revisar"
inicio > ok
ok > seguir : sim
ok > revisar : não
`;
const GROUPS = `cliente "Cliente"
grupo "Servidor" {
  api "API" [icone: servidor]
  grupo "Dados" {
    banco "Banco"
    fila "Fila"
  }
}
cliente > api : pede
api > banco : lê
api > fila
fila > banco
destaque banco : "aqui"
`;

const scene = async (code: string): Promise<El[]> => {
  const { elements } = await compileDiagram(parseCode(code).diagram, code);
  return elements.map((e) => ({ version: 1, ...(toSceneElement(e) as El) }));
};
const dsl = (e: El) => e.customData?.dsl ?? {};
const get = (els: El[], id: string) => els.find((e) => e.id === id)!;
const apply = (els: El[], patches: ReadonlyMap<string, object>) => els.map((e) => (patches.has(e.id) ? { ...e, ...patches.get(e.id), version: e.version + 1 } : e));
const inGroup = (id: string) => (e: El) => e.groupIds?.includes(id);
const node = (id: string) => inGroup(`dsl-ng-${id}`);

/** O arrasto como a biblioteca o faz: move a seleção e leva só as pontas das setas presas a ela, para perto do meio do lado. */
const drag = (els: El[], who: (e: El) => boolean, dx: number, dy: number): El[] => {
  const ids = new Set(els.filter(who).map((e) => e.id));
  return els.map((e) => {
    if (ids.has(e.id)) return { ...e, x: e.x + dx, y: e.y + dy, version: e.version + 1 };
    if (e.type !== "arrow") return e;
    const [a, b] = [ids.has(e.startBinding?.elementId), ids.has(e.endBinding?.elementId)];
    if (!a && !b) return e;
    const abs = e.points.map(([x, y]: number[], i: number) => {
      const go = (i === 0 && a) || (i === e.points.length - 1 && b);
      return [e.x + x + (go ? dx : 0), e.y + y + (go ? dy : 0)];
    });
    return { ...e, x: abs[0][0], y: abs[0][1], points: abs.map(([x, y]: number[]) => [x - abs[0][0], y - abs[0][1]]), version: e.version + 1 };
  });
};
const settle = (follow: DiagramFollower, els: El[], rest = true) => apply(els, follow.behind(els, rest).patches);
const places = (els: El[]) => els.map((e) => [e.id, Math.round(e.x * 10), Math.round(e.y * 10), (e.points ?? []).map((p: number[]) => p.map((v) => Math.round(v * 10)))]);
const readable = (els: El[]) => decompile(els as never)!.diagram;

const border = (box: El, x: number, y: number) => {
  const out = Math.hypot(Math.max(box.x - x, 0, x - box.x - box.width), Math.max(box.y - y, 0, y - box.y - box.height));
  return out || Math.min(x - box.x, box.x + box.width - x, y - box.y, box.y + box.height - y);
};
/** Pontas na borda da caixa dos nós e trechos retos ou no canto arredondado (até 6 px). */
const straightAngles = (els: El[], id: string, by = 1) => {
  const e = get(els, id);
  const abs = e.points.map(([x, y]: number[]) => [e.x + x, e.y + y]);
  assert.ok(border(get(els, e.startBinding.elementId), abs[0][0], abs[0][1]) <= by, `${id}: saída na borda`);
  assert.ok(border(get(els, e.endBinding.elementId), abs.at(-1)[0], abs.at(-1)[1]) <= by, `${id}: chegada na borda`);
  for (let i = 1; i < abs.length; i++) {
    const [dx, dy] = [Math.abs(abs[i][0] - abs[i - 1][0]), Math.abs(abs[i][1] - abs[i - 1][1])];
    assert.ok(Math.min(dx, dy) <= 6.1, `${id}: trecho ${i} inclinado (${dx}, ${dy})`);
  }
};

for (const [dx, dy] of [[160, 90], [-300, 40], [0, 220], [30, -260]]) {
  test(`nó arrastado (${dx}, ${dy}): ângulos retos, pontas na borda, rótulo ao lado; voltar repõe tudo`, async () => {
    const first = await scene(FLOW);
    const follow = followDiagram();
    assert.equal(follow.behind(first, true).patches.size, 0, "abrir não muda nada");
    const out = settle(follow, drag(first, node("ok"), dx, dy));
    for (const id of ["dsl-e-0", "dsl-e-1", "dsl-e-2"]) straightAngles(out, id);
    for (const id of ["dsl-e-1", "dsl-e-2"]) {
      const [e, pill, label] = [get(out, id), get(out, `${id}-pill`), get(out, `${id}-label`)];
      const [cx, cy] = [pill.x + pill.width / 2, pill.y + pill.height / 2];
      const near = Math.min(...e.points.slice(1).map((p: number[], i: number) => {
        const [a, b] = [e.points[i], p];
        const t = Math.max(0, Math.min(1, ((cx - e.x - a[0]) * (b[0] - a[0]) + (cy - e.y - a[1]) * (b[1] - a[1])) / ((b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2 || 1)));
        return Math.hypot(e.x + a[0] + t * (b[0] - a[0]) - cx, e.y + a[1] + t * (b[1] - a[1]) - cy);
      }));
      assert.ok(near <= Math.max(pill.width, pill.height) / 2 + 8, `${id}: rótulo a ${near} px`);
      assert.ok(Math.abs(label.x + label.width / 2 - cx) < 1 && Math.abs(label.y + label.height / 2 - cy) < 1, "o texto fica no meio da pílula");
    }
    assert.equal(follow.behind(out, true).patches.size, 0, "o que já está no lugar não muda de novo");
    assert.deepEqual(readable(out), readable(first), "o código lido é o mesmo");
    assert.deepEqual(places(settle(follow, drag(out, node("ok"), -dx, -dy))), places(first));
  });
}

test("desfazer que traz só o movimento (teclado, alinhar) e o que traz tudo terminam iguais", async () => {
  const first = await scene(FLOW);
  const follow = followDiagram();
  follow.behind(first, true);
  const out = settle(follow, drag(first, node("ok"), 90, 70));
  // Tudo no mesmo passo: a cena volta inteira, em versão nova.
  const whole = first.map((e) => ({ ...e, version: e.version + 10 }));
  assert.equal(follow.behind(whole, true).patches.size, 0);
  // Refazer, e desfazer trazendo só o nó e os pontos da seta (a origem dela ficou de fora).
  follow.behind(out.map((e) => ({ ...e, version: e.version + 20 })), true);
  const half = out.map((e) => (node("ok")(e) ? { ...get(first, e.id), version: 40 } : e.type === "arrow" ? { ...e, points: get(first, e.id).points, version: 40 } : e));
  assert.deepEqual(places(settle(follow, half)), places(first));
});

test("dois nós arrastados juntos, sem a seta na seleção: ela vai inteira", async () => {
  const first = await scene(FLOW);
  const follow = followDiagram();
  follow.behind(first, true);
  const out = settle(follow, drag(first, (e) => node("ok")(e) || node("seguir")(e), 70, 110));
  const [was, now] = [get(first, "dsl-e-1"), get(out, "dsl-e-1")];
  assert.ok(was.points.length > 2);
  assert.deepEqual([Math.round(now.x - was.x), Math.round(now.y - was.y), now.points.length], [70, 110, was.points.length]);
  straightAngles(out, "dsl-e-0");
  straightAngles(out, "dsl-e-1");
});

test("dobra posta à mão no traçado do código não é desfeita pelo arrasto", async () => {
  const first = (await scene(FLOW)).map((e) => (e.id === "dsl-e-1" ? { ...e, points: e.points.map((p: number[], i: number) => (i && i < e.points.length - 1 ? [p[0], p[1] + 60] : p)) } : e));
  const pts = get(first, "dsl-e-1").points.length;
  const follow = followDiagram();
  follow.behind(first, true);
  const dragged = drag(first, node("seguir"), 80, 50);
  assert.ok(pts > 2 ? !follow.behind(dragged, true).patches.has("dsl-e-1") : true);
});

test("arrastar o quadro leva nós, grupo de dentro, anotação e setas; quem cruza a borda segue preso", async () => {
  const first = await scene(GROUPS);
  const follow = followDiagram();
  follow.behind(first, true);
  const quadro = (e: El) => dsl(e).gid === "g1" && ["group", "gpill", "gname"].includes(dsl(e).k);
  // Em três passos, como o ponteiro; a mão solta só no fim.
  let out = first;
  for (let i = 0; i < 3; i++) out = settle(follow, drag(out, quadro, 40, 30), i === 2);
  for (const e of first) {
    const now = get(out, e.id);
    const stays = node("cliente")(e) || ["dsl-e-0", "dsl-e-0-pill", "dsl-e-0-label"].includes(e.id);
    if (!stays) assert.deepEqual([Math.round(now.x - e.x), Math.round(now.y - e.y)], [120, 90], e.id);
    else if (node("cliente")(e)) assert.deepEqual([now.x, now.y], [e.x, e.y]);
    if (e.type === "arrow" && !stays) assert.deepEqual(now.points, e.points, e.id);
  }
  straightAngles(out, "dsl-e-0");
  assert.deepEqual([get(out, "dsl-e-0").startBinding.elementId, get(out, "dsl-e-0").endBinding.elementId], ["dsl-n-cliente", "dsl-n-api"]);
  assert.deepEqual(readable(out), readable(first));
  assert.deepEqual(places(settle(follow, drag(out, quadro, -120, -90))), places(first), "voltar repõe tudo");
});

test("nó de dentro anda sozinho; seleção do quadro com um nó, e a seleção inteira, não andam em dobro", async () => {
  const first = await scene(GROUPS);
  const follow = followDiagram();
  follow.behind(first, true);
  const moved = [...follow.behind(drag(first, node("banco"), 15, 10), true).patches.keys()];
  assert.ok(moved.every((id) => id.startsWith("dsl-e-")), moved.join());
  follow.reset();
  follow.behind(first, true);
  const both = settle(follow, drag(first, (e) => dsl(e).gid === "g1" || node("api")(e), 50, 0));
  for (const id of ["dsl-n-api", "dsl-n-banco", "dsl-n-api-icon"]) assert.equal(get(both, id).x - get(first, id).x, 50, id);
  assert.equal(follow.behind(drag(both, () => true, 100, 50), true).patches.size, 0);
});

test("quadro redimensionado, de colaborador, em cópia do diagrama ou refeito pelo código: só anda o que deve", async () => {
  const first = await scene(GROUPS);
  const quadro = (e: El) => dsl(e).gid === "g1" && ["group", "gpill", "gname"].includes(dsl(e).k);
  const start = (els: El[]) => {
    const f = followDiagram();
    f.behind(els, true);
    return f;
  };
  const wider = first.map((e) => (e.id === "dsl-g-g1" ? { ...e, x: e.x - 40, width: e.width + 40, version: 2 } : e));
  assert.equal(start(first).behind(wider, true).patches.size, 0, "redimensionar");
  const remote = drag(first, quadro, 60, 0);
  const f = start(first);
  f.accept(remote.filter(quadro));
  assert.equal(f.behind(remote, true).patches.size, 0, "colaborador");
  const copy = first.map((e) => ({ ...e, id: `${e.id}-c`, y: e.y + 900, groupIds: e.groupIds?.map((g: string) => `${g}-c`), ...(e.type === "arrow" ? { startBinding: { elementId: `${e.startBinding.elementId}-c` }, endBinding: { elementId: `${e.endBinding.elementId}-c` } } : {}) }));
  const moves = start([...first, ...copy]).behind(drag([...first, ...copy], (e) => e.id.endsWith("-c") && quadro(e), 45, 0), true).patches;
  assert.ok(moves.size > 5);
  for (const id of moves.keys()) assert.ok(id.endsWith("-c") || id.startsWith("dsl-e-0-"), id);
  const again = start(first);
  again.reset();
  assert.equal(again.behind(drag(first, quadro, 60, 0), true).patches.size, 0, "código aplicado");
});

test("seta feita à mão: a ponta presa a um nó levado vai junto, a de dentro anda inteira, a solta fica", async () => {
  const hand = (id: string, a: string | null, b: string | null) => ({ id, type: "arrow", x: 0, y: 0, width: 50, height: 20, version: 1, points: [[0, 0], [50, 20]], startBinding: a && { elementId: a, focus: 0, gap: 1 }, endBinding: b && { elementId: b, focus: 0, gap: 1 } });
  const first = [...(await scene(GROUPS)), hand("cruza", "dsl-n-cliente", "dsl-n-api"), hand("dentro", "dsl-n-fila", "dsl-n-banco"), hand("solta", null, null)];
  const follow = followDiagram();
  follow.behind(first, true);
  // Os nós de dentro não foram movidos pela biblioteca, então ela não levou estas pontas.
  const out = settle(follow, drag(first, (e) => dsl(e).gid === "g1", 40, 30));
  assert.deepEqual([get(out, "cruza").x, get(out, "cruza").points], [0, [[0, 0], [90, 50]]]);
  assert.deepEqual([get(out, "dentro").x, get(out, "dentro").y, get(out, "dentro").points], [40, 30, [[0, 0], [50, 20]]]);
  assert.equal(get(out, "solta").version, 1);
});

test("dois arrastando ao mesmo tempo: as duas telas chegam ao mesmo traçado e param", async () => {
  const first = await scene(FLOW);
  let clock = 0;
  const [f, g] = [followDiagram(() => clock), followDiagram(() => clock)];
  f.behind(first, true);
  g.behind(first, true);
  let a = settle(f, drag(first, node("ok"), 120, 40));
  let b = settle(g, drag(first, node("seguir"), 60, 130));
  const merge = (mine: El[], theirs: El[]) => mine.map((e, i) => (theirs[i].version > e.version || (theirs[i].version === e.version && theirs === b) ? theirs[i] : e));
  let writes = 0;
  for (let i = 0; i < 10; i++) {
    clock += 100;
    const [toA, toB] = [merge(a, b), b.map((e, k) => (a[k].version > e.version ? a[k] : e))];
    f.accept(toA.filter((e, k) => e !== a[k]));
    g.accept(toB.filter((e, k) => e !== b[k]));
    const [pa, pb] = [f.behind(toA, true).patches, g.behind(toB, true).patches];
    writes += pa.size + pb.size;
    [a, b] = [apply(toA, pa), apply(toB, pb)];
  }
  assert.deepEqual(places(a), places(b));
  straightAngles(a, "dsl-e-1");
  assert.ok(writes <= 12, `${writes} escritas`);
});

test("o rótulo da ligação traçada aqui não é movido de novo pelo acerto dos rótulos", async () => {
  const first = await scene(FLOW);
  const [follow, labels] = [followDiagram(), followArrowLabels()];
  follow.behind(first, true);
  labels.behind(first);
  const { patches, edges } = follow.behind(drag(first, node("ok"), 90, 70), true);
  const out = apply(drag(first, node("ok"), 90, 70), patches);
  assert.equal(labels.behind(out, edges).size, 0);
  assert.equal(labels.behind(out).size, 0);
});

test("raia: a faixa anda sozinha; o passo arrastado sobre a dobra fica com a ponta na borda", async () => {
  const first = await scene(`raia\ngrupo "A" {\n  um "Um"\n  tres "Três"\n}\ngrupo "B" {\n  dois "Dois"\n}\num > dois\ndois > tres : volta\n`);
  const follow = followDiagram();
  follow.behind(first, true);
  const lane = (e: El) => dsl(e).gid === "g1" && ["group", "gpill", "gname"].includes(dsl(e).k);
  assert.equal(follow.behind(drag(first, lane, 30, 0), true).patches.size, 0);
  follow.reset();
  follow.behind(first, true);
  const e = get(first, "dsl-e-0");
  const mid = e.points[Math.floor(e.points.length / 2)];
  const two = get(first, "dsl-n-dois");
  const out = settle(follow, drag(first, node("dois"), e.x + mid[0] - two.x - two.width / 2, e.y + mid[1] - two.y - two.height / 2 + 30));
  straightAngles(out, "dsl-e-0");
  straightAngles(out, "dsl-e-1");
});

test("vista isométrica: o piso leva os blocos, e a linha não é refeita", async () => {
  const first = await scene(`estilo vista: isometrica\n${GROUPS.replace(/destaque.*\n/, "")}`);
  const follow = followDiagram();
  follow.behind(first, true);
  const out = settle(follow, drag(first, (e) => dsl(e).gid === "g1", 40, 30));
  for (const id of ["dsl-n-api", "dsl-n-api-left", "dsl-n-banco", "dsl-e-1"]) assert.equal(Math.round(get(out, id).x - get(first, id).x), 40, id);
  const [was, now] = [get(first, "dsl-e-0"), get(out, "dsl-e-0")];
  assert.deepEqual([now.x, now.points.at(-1)], [was.x, [was.points.at(-1)[0] + 40, was.points.at(-1)[1] + 30]]);
});

test("desenho hostil não derruba nem grava número inválido; teto de tempo", async () => {
  const odd = JSON.parse('{"toString": null, "valueOf": null}');
  const n = 5000;
  const make = (id: string, type: string, meta: El, extra: El = {}): El => ({ id, type, x: 0, y: 0, width: 40, height: 40, version: 1, groupIds: [], customData: { dsl: meta }, ...extra });
  const els: El[] = [
    // Grupos em fila, cada um dentro do anterior, com ciclo no fim, e todos com nós empilhados.
    ...Array.from({ length: n }, (_, i) => make(`g${i}`, "rectangle", { k: "group", gid: `g${i}`, parent: `g${(i || n) - 1}` }, { width: 1000, height: 1000 })),
    ...Array.from({ length: n }, (_, i) => make(`n${i}`, "rectangle", { k: "node", id: `n${i}`, group: `g${i}` }, { x: i % 7 })),
    ...Array.from({ length: n }, (_, i) =>
      make(`e${i}`, "arrow", { k: "edge", i, from: "a", to: "b", route: [[1e308, 1e308], [-1e308, 0], [5, 5]], rel: [0, 0], pill: [odd, 1, 1, 1] }, { points: [[0, 0], [5, 1e308], [3, 3]], startBinding: { elementId: `n${i}` }, endBinding: { elementId: `n${(i * 7) % n}` } })),
    ...Array.from({ length: n }, (_, i) => make(`p${i}`, "rectangle", { k: "epill", edge: `e${i}` })),
    make("x1", "rectangle", { k: "node", id: odd, group: odd }),
    make("x2", "rectangle", { k: "group", gid: odd, parent: odd }),
    make("x3", "text", { k: "nlabel", id: odd }),
    make("x4", "rectangle", { k: "mark", i: odd, nodes: [odd], gids: odd }),
    make("x5", "rectangle", { k: "node", id: "nan", group: "g0" }, { x: Number.NaN }),
    make("x6", "arrow", { k: "edge" }, { points: [[0, 0], null], startBinding: { elementId: odd }, endBinding: null }),
    make("x7", "text", { k: "elabel", edge: odd }),
  ];
  for (const who of [(e: El) => e.id === "g0", (e: El) => dsl(e).k === "group" && Number(e.id.slice(1)) % 2 === 0, (e: El) => dsl(e).k === "node" && e.id !== "x5"]) {
    const follow = followDiagram();
    follow.behind(els, true);
    const next = els.map((e) => (who(e) ? { ...e, x: e.x + 10, version: 2 } : e));
    const start = performance.now();
    const { patches } = follow.behind(next, true);
    const ms = performance.now() - start;
    console.log(`# diagram teto: ${els.length} elementos, ${patches.size} acertos em ${ms.toFixed(0)} ms`);
    assert.ok(ms < 3000, `${ms} ms`);
    for (const p of patches.values() as Iterable<El>) assert.ok([p.x ?? 0, p.y ?? 0, p.width ?? 0, p.height ?? 0, ...(p.points ?? []).flat()].every(Number.isFinite));
  }
});

test("desenho grande sem diagrama não paga nada", () => {
  const els = Array.from({ length: 5000 }, (_, i) => ({ id: `s${i}`, type: i % 2 ? "rectangle" : "arrow", x: i, y: i, width: 10, height: 10, version: 1, points: [[0, 0], [1, 1]] }));
  const follow = followDiagram();
  const times = Array.from({ length: 101 }, () => {
    const start = performance.now();
    assert.equal(follow.behind(els, true).patches.size, 0);
    return performance.now() - start;
  }).sort((a, b) => a - b);
  console.log(`# diagram sem diagrama, 5.000 elementos: mediana ${times[50].toFixed(3)} ms`);
  assert.ok(times[50] < 5);
});
