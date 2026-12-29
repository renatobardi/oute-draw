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
  const { diagram, errors } = parseCode(code);
  assert.deepEqual(errors, []);
  const { elements } = await compileDiagram(diagram, code);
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
const settle = (follow: DiagramFollower, els: El[], rest = true, drop = false) => apply(els, follow.behind(els, rest, drop).patches);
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

const LANES = `raia\ngrupo "A" {\n  um "Um"\n  tres "Três"\n}\ngrupo "B" {\n  dois "Dois"\n}\num > dois : vai\ndois > tres : volta\n`;
const lane = (gid: string) => (e: El) => dsl(e).gid === gid && ["group", "gpill", "gname"].includes(dsl(e).k);
const laneBox = (els: El[], gid: string) => els.find((e) => dsl(e).k === "group" && dsl(e).gid === gid)!;
const overlap = (a: El, b: El) => a.x < b.x + b.width - 0.5 && b.x < a.x + a.width - 0.5 && a.y < b.y + b.height - 0.5 && b.y < a.y + a.height - 0.5;
const ends = (els: El[], id: string) => {
  const e = get(els, id);
  return [0, e.points.length - 1].map((i) => [e.x + e.points[i][0], e.y + e.points[i][1]]);
};

test("raia: a faixa leva os passos, os nomes e as setas dela, e as setas entre faixas ficam presas nas duas pontas (#589)", async () => {
  const first = await scene(LANES);
  const follow = followDiagram();
  follow.behind(first, true);
  const mid = settle(follow, drag(first, lane("g1"), 30, 20), false);
  for (const id of ["dsl-n-um", "dsl-n-tres"]) assert.deepEqual([get(mid, id).x - get(first, id).x, get(mid, id).y - get(first, id).y], [30, 20], id);
  for (const id of ["dsl-n-um-label", "dsl-n-tres-label", "dsl-g-g1-pill", "dsl-g-g1-name", "dsl-g-g1"]) assert.equal(get(mid, id).x - get(first, id).x, 30, id);
  for (const id of ["dsl-n-dois-label", "dsl-g-g2", "dsl-g-g2-pill"]) assert.equal(get(mid, id).x, get(first, id).x, id);
  assert.equal(get(mid, "dsl-n-dois").x, get(first, "dsl-n-dois").x);
  // As setas entre faixas: a ponta do passo andou, a outra não.
  const [a, b] = [ends(first, "dsl-e-0"), ends(mid, "dsl-e-0")];
  assert.deepEqual(b[0].map(Math.round), [a[0][0] + 30, a[0][1] + 20].map(Math.round));
  assert.deepEqual(b[1].map(Math.round), a[1].map(Math.round));
  straightAngles(mid, "dsl-e-0");
});

test("raia: ao soltar, nenhuma faixa fica por cima da outra, tudo volta junto e o código lido é o mesmo (#589)", async () => {
  const first = await scene(LANES);
  const follow = followDiagram();
  follow.behind(first, true);
  const code = readable(first);
  const [a, b] = [laneBox(first, "g1"), laneBox(first, "g2")];
  const horizontal = Math.abs(a.x - b.x) < 1;
  const [dx, dy] = horizontal ? [40, b.y - a.y - 10] : [b.x - a.x - 10, 40];
  const moved = drag(first, lane("g1"), dx, dy);
  assert.ok(overlap(laneBox(moved, "g1"), b), "a faixa solta cai por cima da vizinha");
  const out = settle(follow, moved, false, true);
  assert.ok(!overlap(laneBox(out, "g1"), laneBox(out, "g2")));
  const [x, y] = [laneBox(out, "g1").x - a.x, laneBox(out, "g1").y - a.y];
  // O eixo das faixas volta; o do processo fica onde a pessoa deixou, e os passos seguem a faixa.
  assert.deepEqual([horizontal ? y : x, horizontal ? x : y].map((v, i) => (i ? Math.round(v) : v)), [0, Math.round(horizontal ? dx : dy)]);
  for (const id of ["dsl-n-um", "dsl-n-tres"]) assert.deepEqual([get(out, id).x - get(first, id).x, get(out, id).y - get(first, id).y].map(Math.round), [x, y].map(Math.round), id);
  const rested = settle(follow, out);
  assert.deepEqual(places(rested), places(out));
  assert.deepEqual(readable(rested), code);
  // Desfazer: a biblioteca volta ao desenho de antes, e o acerto não deixa nada para trás.
  assert.deepEqual(readable(settle(follow, first)), code);
});

test("raia: com tudo selecionado e solto, o desenho todo fica onde foi solto, sem faixa voltar sozinha (#589)", async () => {
  const first = await scene(LANES.replace("raia\n", "raia\ntitulo: Processo\n"));
  const follow = followDiagram();
  follow.behind(first, true);
  // O arrasto real chega em vários passos, cada um com o que o acerto anterior devolveu.
  let now = first;
  for (let i = 1; i <= 5; i++) now = settle(follow, drag(now, (e) => e.type !== "arrow", 7, 9), false);
  const out = settle(follow, now, false, true);
  for (const e of first) if (e.type !== "arrow") assert.deepEqual([get(out, e.id).x - e.x, get(out, e.id).y - e.y].map(Math.round), [35, 45], e.id);
  assert.ok(!overlap(laneBox(out, "g1"), laneBox(out, "g2")));
  straightAngles(out, "dsl-e-0");
});

test("raia com uma faixa só: não há vizinha, e a faixa solta fica onde foi solta, com o que leva (#589)", async () => {
  const first = await scene(`raia\ngrupo "A" {\n  um "Um"\n  dois "Dois"\n}\num > dois\n`);
  const follow = followDiagram();
  follow.behind(first, true);
  const out = settle(follow, drag(first, lane("g1"), 30, 40), false, true);
  for (const id of ["dsl-g-g1", "dsl-n-um", "dsl-n-dois"]) assert.deepEqual([get(out, id).x - get(first, id).x, get(out, id).y - get(first, id).y], [30, 40], id);
});

test("teto da raia: 3 faixas de 100 passos e 600 setas, arrastar a faixa e soltar, e todas juntas, abaixo do teto (#589)", async () => {
  const lanes = ["A", "B", "C"].map((l, k) => `grupo "${l}" {\n${Array.from({ length: 100 }, (_, i) => `  p${k}_${i} "P ${k} ${i}"`).join("\n")}\n}`);
  const arrows = [
    ...Array.from({ length: 297 }, (_, i) => `p${Math.floor(i / 99)}_${i % 99} > p${Math.floor(i / 99)}_${(i % 99) + 1}`),
    ...Array.from({ length: 300 }, (_, i) => `p${Math.floor(i / 100)}_${i % 100} > p${(Math.floor(i / 100) + 1) % 3}_${i % 100}`),
    ...[0, 1, 2].map((k) => `p${k}_0 > p${k}_50`),
  ];
  const first = await scene(`raia\n${lanes.join("\n")}\n${arrows.join("\n")}\n`);
  assert.equal(first.filter((e) => dsl(e).k === "node").length, 300);
  assert.equal(first.filter((e) => dsl(e).k === "edge").length, 600);
  const follow = followDiagram();
  follow.behind(first, true);
  const start = performance.now();
  let now = first;
  for (let i = 1; i <= 3; i++) now = settle(follow, drag(now, lane("g1"), 10, 10), false);
  now = settle(follow, now, false, true);
  now = settle(follow, drag(now, (e) => e.type !== "arrow", 10, 10), false, true);
  const ms = performance.now() - start;
  // O servidor corta o pedido em 20 s; o gesto de um quadro tem de caber com folga na máquina do CI.
  assert.ok(ms < 5000, `${ms.toFixed(0)} ms`);
  assert.ok(!overlap(laneBox(now, "g1"), laneBox(now, "g2")));
});

/** Nenhum par de faixas, entre as que o filtro dá, se cobre. */
const apart = (els: El[], keep: (e: El) => boolean = () => true) => {
  const boxes = els.filter((e) => dsl(e).k === "group" && keep(e));
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) assert.ok(!overlap(boxes[i], boxes[j]), `${boxes[i].id} cobre ${boxes[j].id}`);
};
const LANES3 = `raia\ngrupo "A" {\n  um "Um"\n}\ngrupo "B" {\n  dois "Dois"\n}\ngrupo "C" {\n  tres "Três"\n}\num > dois\ndois > tres\n`;
const stackAxis = (els: El[]) => (Math.abs(laneBox(els, "g1").x - laneBox(els, "g2").x) < 1 ? "y" : "x");

test("raia: soltar sem um passo de arrasto antes leva a etiqueta e o nome da faixa com a caixa (#589)", async () => {
  const first = await scene(LANES);
  const follow = followDiagram();
  follow.behind(first, true);
  const a = laneBox(first, "g1");
  const axis = stackAxis(first);
  const moved = drag(first, lane("g1"), axis === "y" ? 40 : 82, axis === "y" ? 82 : 40);
  const out = settle(follow, moved, false, true);
  const by = [get(out, "dsl-g-g1").x - a.x, get(out, "dsl-g-g1").y - a.y];
  assert.deepEqual(by.map(Math.round), axis === "y" ? [40, 0] : [0, 40]);
  for (const id of ["dsl-g-g1-pill", "dsl-g-g1-name", "dsl-n-um", "dsl-n-tres"]) assert.deepEqual([get(out, id).x - get(first, id).x, get(out, id).y - get(first, id).y].map(Math.round), by.map(Math.round), id);
  apart(out);
});

test("raia: a faixa empurrada pelo teclado para o lado das outras não cobre a vizinha, e leva os passos nos dois sentidos (#589)", async () => {
  const first = await scene(LANES);
  const follow = followDiagram();
  follow.behind(first, true);
  const axis = stackAxis(first);
  // Só a caixa, a etiqueta e o nome andam (os passos não): o que a biblioteca faz com as setas do teclado.
  let now = first;
  for (let i = 0; i < 10; i++) now = settle(follow, drag(now, lane("g1"), axis === "y" ? 0 : 10, axis === "y" ? 10 : 0), true);
  apart(now);
  // A faixa só volta quando passaria por cima da vizinha: o que cabe no vão entre elas fica, e os passos não saem do lugar.
  assert.ok(Math.abs(get(now, "dsl-g-g1")[axis] - get(first, "dsl-g-g1")[axis]) <= get(first, "dsl-g-g2")[axis] - get(first, "dsl-g-g1")[axis] - get(first, "dsl-g-g1")[axis === "y" ? "height" : "width"] + 0.5);
  const by = [get(now, "dsl-g-g1").x - get(first, "dsl-g-g1").x, get(now, "dsl-g-g1").y - get(first, "dsl-g-g1").y].map(Math.round);
  for (const id of ["dsl-n-um", "dsl-n-tres"]) assert.deepEqual([get(now, id).x - get(first, id).x, get(now, id).y - get(first, id).y].map(Math.round), by, id);
  assert.deepEqual([get(now, "dsl-n-dois").x, get(now, "dsl-n-dois").y], [get(first, "dsl-n-dois").x, get(first, "dsl-n-dois").y]);
  // Ao longo do processo: a faixa fica onde foi posta e os passos vão com ela.
  now = first;
  const again = followDiagram();
  again.behind(first, true);
  for (let i = 0; i < 3; i++) now = settle(again, drag(now, lane("g1"), axis === "y" ? 10 : 0, axis === "y" ? 0 : 10), true);
  for (const id of ["dsl-g-g1", "dsl-g-g1-pill", "dsl-n-um", "dsl-n-tres"]) assert.deepEqual([get(now, id).x - get(first, id).x, get(now, id).y - get(first, id).y].map(Math.round), axis === "y" ? [30, 0] : [0, 30], id);
});

for (const direction of ["direita", "baixo"]) test(`raia ${direction}: vários gestos seguidos, de faixas diferentes e da mesma, nunca deixam uma faixa por cima de outra (#589)`, async () => {
  const first = await scene(LANES3.replace("raia\n", `raia\nestilo direcao: ${direction}\n`));
  const follow = followDiagram();
  follow.behind(first, true);
  const axis = stackAxis(first);
  assert.equal(axis, direction === "direita" ? "y" : "x");
  const [along, across] = axis === "y" ? [0, 1] : [1, 0];
  let now = first;
  for (const [g, o, c] of [["g1", 40, 95], ["g2", 30, -100], ["g1", 0, 60], ["g3", -20, -190], ["g1", 15, 100]] as [string, number, number][]) {
    const by = [0, 0];
    by[along] = o;
    by[across] = c;
    // Um passo de arrasto, depois a soltura, depois a mão solta: o que a biblioteca manda num gesto.
    now = settle(follow, settle(follow, drag(now, lane(g), by[0], by[1]), false), true);
    apart(now);
  }
  for (const g of ["g1", "g2", "g3"]) assert.equal(Math.round(laneBox(now, g)[axis] - laneBox(first, g)[axis]), 0, g);
});

test("raia: duas cópias lado a lado: soltar uma faixa de uma cópia a devolve, e a outra cópia não muda (#589)", async () => {
  const one = await scene(LANES);
  const axis = stackAxis(one);
  const suffix = "~c";
  const ids = new Set(one.map((e) => e.id));
  const re = (id?: string) => (id && ids.has(id) ? id + suffix : id);
  const copy = one.map((e) => ({
    ...e,
    id: e.id + suffix,
    x: e.x + 3000,
    groupIds: e.groupIds?.map((g: string) => g + suffix),
    containerId: re(e.containerId),
    startBinding: e.startBinding && { ...e.startBinding, elementId: re(e.startBinding.elementId) },
    endBinding: e.endBinding && { ...e.endBinding, elementId: re(e.endBinding.elementId) },
  }));
  const first = [...one, ...copy];
  const follow = followDiagram();
  follow.behind(first, true);
  const mine = (e: El) => !e.id.endsWith(suffix);
  const [a, b] = [laneBox(one, "g1"), laneBox(one, "g2")];
  // A faixa A de uma cópia solta em cima da B dela, com um deslocamento ao longo do processo.
  const [dx, dy] = axis === "y" ? [40, b.y - a.y - 10] : [b.x - a.x - 10, 40];
  const out = settle(follow, drag(first, (e) => mine(e) && lane("g1")(e), dx, dy), false, true);
  apart(out, mine);
  apart(out, (e) => !mine(e));
  const moved = get(out, "dsl-g-g1");
  assert.equal(Math.round(moved[axis] - a[axis]), 0);
  for (const e of copy) assert.deepEqual([get(out, e.id).x, get(out, e.id).y], [e.x, e.y], e.id);
});

/** Uma cópia colada de `els` (só as faixas pedidas, com o que elas têm), com ids novos e `dx` à direita. */
const pasted = (els: El[], suffix: string, dx: number, only?: RegExp, dy = 0) => {
  const keep = els.filter((e) => !only || only.test(e.id));
  const ids = new Set(keep.map((e) => e.id));
  const re = (id?: string) => (id && ids.has(id) ? id + suffix : id);
  return keep.filter((e) => e.type !== "arrow" || (ids.has(e.startBinding?.elementId) && ids.has(e.endBinding?.elementId))).map((e) => ({
    ...e,
    id: e.id + suffix,
    x: e.x + dx,
    y: e.y + dy,
    groupIds: e.groupIds?.map((g: string) => g + suffix),
    containerId: re(e.containerId),
    startBinding: e.startBinding && { ...e.startBinding, elementId: re(e.startBinding.elementId) },
    endBinding: e.endBinding && { ...e.endBinding, elementId: re(e.endBinding.elementId) },
  }));
};
const shifted = (a: El[], b: El[], ids: string[]) => ids.map((id) => [Math.round(get(b, id).x - get(a, id).x), Math.round(get(b, id).y - get(a, id).y)]);

test("raia: cola só as faixas B e C, depois a raia inteira, e move a segunda cópia inteira: ela fica onde foi solta e nenhuma faixa cobre outra (#589)", async () => {
  const one = await scene(LANES3);
  const axis = stackAxis(one);
  const follow = followDiagram();
  follow.behind(one, true);
  const part = pasted(one, "~p", 3000, /^dsl-(g-g[23]|n-(dois|tres)|e-1)/);
  const withPart = [...one, ...part];
  follow.behind(withPart, true);
  const full = pasted(one, "~q", 6000);
  const all = [...withPart, ...full];
  follow.behind(all, true);
  const by = axis === "y" ? [0, 50] : [50, 0];
  const out = settle(follow, drag(all, (e) => e.id.endsWith("~q") && ["group", "gpill", "gname"].includes(dsl(e).k), by[0], by[1]), false, true);
  for (const e of full) assert.deepEqual([get(out, e.id).x - e.x, get(out, e.id).y - e.y].map(Math.round), by, e.id);
  for (const e of [...one, ...part]) assert.deepEqual([get(out, e.id).x, get(out, e.id).y], [e.x, e.y], e.id);
  apart(out, (e) => e.id.endsWith("~q"));
});

test("raia: duas cópias inteiras coladas, com a faixa A da segunda enviada para trás: mover a primeira inteira a deixa onde foi solta (#589)", async () => {
  const one = await scene(LANES3);
  const axis = stackAxis(one);
  const [first, second] = [pasted(one, "~a", 3000), pasted(one, "~b", 6000)];
  const back = second.filter((e) => e.id.startsWith("dsl-g-g1") || e.id.startsWith("dsl-n-um"));
  const all = [...back, ...first, ...second.filter((e) => !back.includes(e))];
  const follow = followDiagram();
  follow.behind(all, true);
  const by = axis === "y" ? [0, 50] : [50, 0];
  const out = settle(follow, drag(all, (e) => e.id.endsWith("~a") && ["group", "gpill", "gname"].includes(dsl(e).k), by[0], by[1]), false, true);
  for (const e of first) assert.deepEqual([get(out, e.id).x - e.x, get(out, e.id).y - e.y].map(Math.round), by, e.id);
  for (const e of second) assert.deepEqual([get(out, e.id).x, get(out, e.id).y], [e.x, e.y], e.id);
  apart(out, (e) => e.id.endsWith("~a"));
});

test("raia: o desenho aberto de novo (follower novo), com a faixa B levada para longe ao longo do processo: soltar a A sobre a C a devolve (#589)", async () => {
  const one = await scene(LANES3);
  const axis = stackAxis(one);
  const far = drag(one, (e) => /^dsl-(g-g2|n-dois)/.test(e.id), axis === "y" ? 2000 : 0, axis === "y" ? 0 : 2000);
  const follow = followDiagram();
  follow.behind(far, true);
  const [a, c] = [laneBox(far, "g1"), laneBox(far, "g3")];
  const to = c[axis] - a[axis] - 10;
  const out = settle(follow, drag(far, lane("g1"), axis === "y" ? 30 : to, axis === "y" ? to : 30), false, true);
  assert.equal(Math.round(laneBox(out, "g1")[axis] - a[axis]), 0);
  assert.ok(!overlap(laneBox(out, "g1"), laneBox(out, "g3")));
  for (const id of ["dsl-n-um", "dsl-g-g1-pill"]) assert.deepEqual([get(out, id).x - get(far, id).x, get(out, id).y - get(far, id).y].map(Math.round), axis === "y" ? [30, 0] : [0, 30], id);
});

test("raia: o desenho aberto de novo com duas cópias inteiras a 20 px uma da outra: mover a segunda inteira 300 px a deixa onde foi solta (#589)", async () => {
  const one = await scene(LANES3);
  const axis = stackAxis(one);
  const [top, bottom] = [Math.min(...one.filter((e) => dsl(e).k === "group").map((e) => e.y)), Math.max(...one.filter((e) => dsl(e).k === "group").map((e) => e.y + e.height))];
  const second = pasted(one, "~b", 0).map((e) => ({ ...e, x: e.x, y: e.y + (bottom - top) + 20 }));
  const all = [...one, ...second];
  const follow = followDiagram();
  follow.behind(all, true);
  const out = settle(follow, drag(all, (e) => e.id.endsWith("~b") && ["group", "gpill", "gname"].includes(dsl(e).k), axis === "y" ? 0 : 300, axis === "y" ? 300 : 0), false, true);
  for (const e of second) assert.deepEqual([get(out, e.id).x - e.x, get(out, e.id).y - e.y].map(Math.round), axis === "y" ? [0, 300] : [300, 0], e.id);
  for (const e of one) assert.deepEqual([get(out, e.id).x, get(out, e.id).y], [e.x, e.y], e.id);
});

test("desenho misto: o quadro de um grupo do fluxo colado com uma raia fica onde foi solto, e a faixa da raia volta (#589)", async () => {
  const flow = await scene(GROUPS);
  const lanes = (await scene(LANES3)).map((e) => ({ ...e, id: e.id + "~r", x: e.x + 3000, updated: 9e15, groupIds: e.groupIds?.map((g: string) => g + "~r") }));
  const all = [...flow, ...lanes];
  const follow = followDiagram();
  follow.behind(all, true);
  const frame = flow.find((e) => dsl(e).k === "group" && dsl(e).gid === "g1")!;
  const out = settle(follow, drag(all, (e) => e.id === frame.id, 0, 90), false, true);
  assert.deepEqual([get(out, frame.id).x - frame.x, get(out, frame.id).y - frame.y].map(Math.round), [0, 90]);
  // A faixa da raia colada junto continua voltando: solta sobre a vizinha, ela volta à linha dela.
  const [a, b] = [lanes.find((e) => e.id === "dsl-g-g1~r")!, lanes.find((e) => e.id === "dsl-g-g2~r")!];
  const lane1 = settle(follow, drag(out, (e) => e.id === a.id, 0, b.y - a.y - 10), false, true);
  assert.equal(Math.round(get(lane1, a.id).y - a.y), 0);
});

test("teto com 300 faixas de um passo: abrir, soltar uma faixa e soltar todas, abaixo do teto (#589)", async () => {
  const code = `raia\n${Array.from({ length: 300 }, (_, i) => `grupo "F${i}" {\n  p${i} "P ${i}"\n}`).join("\n")}\n`;
  const first = await scene(code);
  assert.equal(first.filter((e) => dsl(e).k === "group").length, 300);
  const start = performance.now();
  const follow = followDiagram();
  follow.behind(first, true);
  let now = settle(follow, drag(first, lane("g150"), 10, 10), false, true);
  now = settle(follow, drag(now, (e) => e.type !== "arrow", 10, 10), false, true);
  const ms = performance.now() - start;
  assert.ok(ms < 5000, `${ms.toFixed(0)} ms`);
});

for (const direction of ["direita", "baixo"]) test(`raia ${direction}: quatro faixas, três selecionadas e soltas sobre a quarta: nenhuma fica por cima de outra, nem nas mãos soltas seguintes (#589)`, async () => {
  const code = `raia\nestilo direcao: ${direction}\n${["A", "B", "C", "D"].map((l, k) => `grupo "${l}" {\n  p${k} "P${k}"\n}`).join("\n")}\n`;
  const first = await scene(code);
  const axis = stackAxis(first);
  const follow = followDiagram();
  follow.behind(first, true);
  const [c, d] = [laneBox(first, "g3"), laneBox(first, "g4")];
  const toward = (d[axis] - c[axis]) / 2;
  const by = axis === "y" ? [0, toward] : [toward, 0];
  let now = settle(follow, drag(first, (e) => ["g1", "g2", "g3"].includes(dsl(e).gid) && ["group", "gpill", "gname"].includes(dsl(e).k), by[0], by[1]), false, true);
  for (let i = 0; i < 5; i++) {
    apart(now);
    now = settle(follow, now, true);
  }
  apart(now);
  assert.equal(Math.round(laneBox(now, "g4")[axis] - d[axis]), 0);
});

test("raia: uma raia inteira solta até a última faixa cobrir a primeira de outra cópia volta inteira, sem partir (#589)", async () => {
  const one = await scene(LANES3);
  const axis = stackAxis(one);
  const [top, bottom] = [Math.min(...one.filter((e) => dsl(e).k === "group").map((e) => e.y)), Math.max(...one.filter((e) => dsl(e).k === "group").map((e) => e.y + e.height))];
  const second = pasted(one, "~b", 0).map((e) => ({ ...e, y: e.y + (bottom - top) + 20 }));
  const all = [...one, ...second];
  const follow = followDiagram();
  follow.behind(all, true);
  const size = laneBox(one, "g3")[axis === "y" ? "height" : "width"];
  const move = bottom - top + 20 - 2 * size;
  const by = axis === "y" ? [0, move] : [move, 0];
  let now = settle(follow, drag(all, (e) => !e.id.endsWith("~b") && ["group", "gpill", "gname"].includes(dsl(e).k), by[0], by[1]), false, true);
  for (let i = 0; i < 4; i++) {
    apart(now, (e) => !e.id.endsWith("~b"));
    apart(now, (e) => e.id.endsWith("~b"));
    now = settle(follow, now, true);
  }
  for (const g of ["g1", "g2", "g3"]) assert.equal(Math.round(get(now, `dsl-g-${g}`)[axis] - get(one, `dsl-g-${g}`)[axis]), 0, g);
});

test("raia: de 2 a 6 faixas, todas as seleções, vários deslocamentos e as duas direções: depois de soltar, e das mãos soltas seguintes, nenhuma faixa cobre outra (#589)", async () => {
  let runs = 0;
  for (const direction of ["direita", "baixo"]) {
    for (let n = 2; n <= 6; n++) {
      const code = `raia\nestilo direcao: ${direction}\n${Array.from({ length: n }, (_, k) => `grupo "L${k}" {\n  p${k} "P${k}"\n}`).join("\n")}\n`;
      const first = await scene(code);
      const axis = stackAxis(first);
      const lane0 = laneBox(first, "g1");
      const pitch = laneBox(first, "g2")[axis] - lane0[axis];
      const size = lane0[axis === "y" ? "height" : "width"];
      for (let mask = 1; mask < 1 << n; mask++) {
        const chosen = Array.from({ length: n }, (_, k) => `g${k + 1}`).filter((_, k) => mask & (1 << k));
        for (const along of [0, 37, -500]) {
          for (const across of [-2 * pitch, -pitch - 5, -size / 2, -5, 5, size / 3, pitch - 3, pitch + size / 2, 3 * pitch, 5.5 * pitch]) {
            const by = axis === "y" ? [along, across] : [across, along];
            const follow = followDiagram();
            follow.behind(first, true);
            let now = settle(follow, drag(first, (e) => chosen.includes(dsl(e).gid) && ["group", "gpill", "gname"].includes(dsl(e).k), by[0], by[1]), false, true);
            for (let i = 0; i < 3; i++) {
              const label = `${direction} n=${n} seleção=${chosen} desloc=${by.map(Math.round)} mão solta ${i}`;
              const boxes = now.filter((e) => dsl(e).k === "group");
              for (let a = 0; a < boxes.length; a++) for (let b = a + 1; b < boxes.length; b++) assert.ok(!overlap(boxes[a], boxes[b]) || chosen.length === n, `${label}: ${boxes[a].id} cobre ${boxes[b].id}`);
              now = settle(follow, now, true);
            }
            runs++;
          }
        }
      }
    }
  }
  assert.ok(runs > 5000, `${runs} combinações`);
});

for (const direction of ["direita", "baixo"]) for (const caso of ["a faixa só ao longo do processo", "a faixa na diagonal", "a raia inteira na diagonal"]) {
  test(`duas raias lado a lado, raia ${direction}: ${caso} até a outra raia: nenhuma faixa pousa por cima da faixa de lá (#589)`, async () => {
    const one = await scene(LANES3.replace("raia\n", `raia\nestilo direcao: ${direction}\n`));
    const axis = stackAxis(one);
    const boxes = one.filter((e) => dsl(e).k === "group");
    const along = axis === "y" ? "x" : "y";
    const span = Math.max(...boxes.map((e) => e[along] + e[along === "x" ? "width" : "height"])) - Math.min(...boxes.map((e) => e[along])) + 20;
    const second = pasted(one, "~b", axis === "y" ? span : 0, undefined, axis === "y" ? 0 : span);
    const all = [...one, ...second];
    const pitch = laneBox(one, "g2")[axis] - laneBox(one, "g1")[axis];
    const oy = pitch * 0.7;
    const pick = caso === "a raia inteira na diagonal" ? ["g1", "g2", "g3"] : ["g1"];
    const [along0, across0] = caso === "a faixa só ao longo do processo" ? [span, 0] : [span, oy];
    const by = axis === "y" ? [along0, across0] : [across0, along0];
    const follow = followDiagram();
    follow.behind(all, true);
    let now = settle(follow, drag(all, (e) => !e.id.endsWith("~b") && pick.includes(dsl(e).gid) && ["group", "gpill", "gname"].includes(dsl(e).k), by[0], by[1]), false, true);
    for (let i = 0; i < 4; i++) {
      const boxesNow = now.filter((e) => dsl(e).k === "group");
      for (let a = 0; a < boxesNow.length; a++) for (let b = a + 1; b < boxesNow.length; b++) assert.ok(!overlap(boxesNow[a], boxesNow[b]), `mão solta ${i}: ${boxesNow[a].id} cobre ${boxesNow[b].id}`);
      now = settle(follow, now, true);
    }
  });
}

test("duas raias, lado a lado e empilhadas, nas duas direções, todas as seleções e deslocamentos nos dois eixos: depois de soltar, nenhuma sobreposição nova, e os passos e nomes seguem a faixa (#589)", async () => {
  let runs = 0;
  const nodeOf: Record<string, string> = { g1: "um", g2: "dois", g3: "tres" };
  for (const direction of ["direita", "baixo"]) {
    const one = await scene(LANES3.replace("raia\n", `raia\nestilo direcao: ${direction}\n`));
    const axis = stackAxis(one);
    const along = axis === "y" ? "x" : "y";
    const sizeOf = (a: "x" | "y") => (a === "x" ? "width" : "height") as "width" | "height";
    const boxes = one.filter((e) => dsl(e).k === "group");
    const extent = (a: "x" | "y") => Math.max(...boxes.map((e) => e[a] + e[sizeOf(a)])) - Math.min(...boxes.map((e) => e[a]));
    const pitch = laneBox(one, "g2")[axis] - laneBox(one, "g1")[axis];
    for (const layout of ["lado a lado", "empilhadas"]) {
      const [sx, sy] = (layout === "lado a lado" ? along : axis) === "x" ? [extent("x") + 20, 0] : [0, extent("y") + 20];
      const all = [...one, ...pasted(one, "~b", sx, undefined, sy)];
      const lanes = ["g1", "g2", "g3", "g1~b", "g2~b", "g3~b"];
      const frameOf = (l: string) => `dsl-g-${l.replace("~b", "")}${l.endsWith("~b") ? "~b" : ""}`;
      const initial = all.filter((e) => dsl(e).k === "group");
      const covered = (a: El, b: El) => overlap(a, b);
      for (let mask = 1; mask < 1 << lanes.length; mask++) {
        const chosen = lanes.filter((_, k) => mask & (1 << k));
        const pick = (e: El) => ["group", "gpill", "gname"].includes(dsl(e).k) && chosen.includes(`${dsl(e).gid}${e.id.endsWith("~b") ? "~b" : ""}`);
        for (const a of [-1.2 * extent(along), 0, 37, 0.6 * extent(along), extent(along) + 20]) {
          for (const c of [-2 * pitch, -pitch - 5, -5, 5, pitch / 2, pitch + 20, 2.5 * pitch, extent(axis) + 20]) {
            const by = axis === "y" ? [a, c] : [c, a];
            const follow = followDiagram();
            follow.behind(all, true);
            let now = settle(follow, drag(all, pick, by[0], by[1]), false, true);
            for (let i = 0; i < 2; i++) {
              const label = `${direction} ${layout} seleção=${chosen} desloc=${by.map(Math.round)} mão solta ${i}`;
              const frames = now.filter((e) => dsl(e).k === "group");
              for (let x = 0; x < frames.length; x++) for (let y = x + 1; y < frames.length; y++) {
                const [p0, q0] = [initial.find((e) => e.id === frames[x].id)!, initial.find((e) => e.id === frames[y].id)!];
                assert.ok(!covered(frames[x], frames[y]) || covered(p0, q0), `${label}: ${frames[x].id} cobre ${frames[y].id}`);
              }
              // Passos e nomes seguem a faixa deles.
              for (const l of lanes) {
                const [f, f0] = [get(now, frameOf(l)), get(all, frameOf(l))];
                const delta = [Math.round(f.x - f0.x), Math.round(f.y - f0.y)];
                const node = `dsl-n-${nodeOf[l.replace("~b", "")]}${l.endsWith("~b") ? "~b" : ""}`;
                const sfx = l.endsWith("~b") ? "~b" : "";
                const base = `dsl-g-${l.replace("~b", "")}`;
                for (const id of [node, `${node.replace("~b", "")}-label${sfx}`, `${base}-pill${sfx}`, `${base}-name${sfx}`]) assert.deepEqual([Math.round(get(now, id).x - get(all, id).x), Math.round(get(now, id).y - get(all, id).y)], delta, `${label}: ${id}`);
              }
              now = settle(follow, now, true);
            }
            runs++;
          }
        }
      }
    }
  }
  assert.ok(runs > 5000, `${runs} combinações`);
});

test("raia: o que já se cobria antes do arrasto não conta como sobreposição nova, e a faixa fica onde foi solta (#589)", async () => {
  const one = await scene(LANES3);
  const axis = stackAxis(one);
  const boxes = one.filter((e) => dsl(e).k === "group");
  const down = Math.max(...boxes.map((e) => e[axis] + e[axis === "y" ? "height" : "width"])) - Math.min(...boxes.map((e) => e[axis])) - 30;
  const second = pasted(one, "~b", 0, undefined, axis === "y" ? down : 0).map((e) => (axis === "y" ? e : { ...e, x: e.x + down }));
  const all = [...one, ...second];
  assert.ok(overlap(laneBox(one, "g3"), second.find((e) => e.id === "dsl-g-g1~b")!), "a última faixa da primeira já cobre a primeira da segunda");
  const follow = followDiagram();
  follow.behind(all, true);
  const out = settle(follow, drag(all, (e) => !e.id.endsWith("~b") && dsl(e).gid === "g3" && ["group", "gpill", "gname"].includes(dsl(e).k), axis === "y" ? 5 : 0, axis === "y" ? 0 : 5), false, true);
  assert.deepEqual([get(out, "dsl-g-g3").x - get(all, "dsl-g-g3").x, get(out, "dsl-g-g3").y - get(all, "dsl-g-g3").y].map(Math.round), axis === "y" ? [5, 0] : [0, 5]);
});

for (const direction of ["direita", "baixo"]) test(`raia ${direction}: teclado com a faixa e um passo dela selecionados juntos: a cada tecla nenhuma faixa cobre outra e o passo fica dentro da faixa (#589)`, async () => {
  const one = await scene(LANES3.replace("raia\n", `raia\nestilo direcao: ${direction}\n`));
  const axis = stackAxis(one);
  const follow = followDiagram();
  follow.behind(one, true);
  const who = (e: El) => (dsl(e).k === "group" || dsl(e).k === "gpill" || dsl(e).k === "gname") && dsl(e).gid === "g1" || e.id === "dsl-n-um" || e.id === "dsl-n-um-label";
  let now = one;
  for (let key = 0; key < 40; key++) {
    now = settle(follow, drag(now, who, axis === "y" ? 0 : 10, axis === "y" ? 10 : 0), true);
    const frames = now.filter((e) => dsl(e).k === "group");
    for (let a = 0; a < frames.length; a++) for (let b = a + 1; b < frames.length; b++) assert.ok(!overlap(frames[a], frames[b]), `tecla ${key}: ${frames[a].id} cobre ${frames[b].id}`);
    const [f, n] = [get(now, "dsl-g-g1"), get(now, "dsl-n-um")];
    assert.ok(n.x >= f.x - 0.5 && n.y >= f.y - 0.5 && n.x + n.width <= f.x + f.width + 0.5 && n.y + n.height <= f.y + f.height + 0.5, `tecla ${key}: o passo saiu da faixa`);
  }
});

test("raia: arrastar um passo continua movendo só o passo (#589)", async () => {
  const first = await scene(LANES);
  const follow = followDiagram();
  follow.behind(first, true);
  const out = settle(follow, drag(first, node("um"), 25, 0));
  for (const e of first) if (e.type !== "arrow" && !["epill", "elabel"].includes(dsl(e).k) && !node("um")(e)) assert.deepEqual([get(out, e.id).x, get(out, e.id).y], [e.x, e.y], e.id);
  assert.equal(get(out, "dsl-n-um").x - get(first, "dsl-n-um").x, 25);
});

test("raia: o passo arrastado sobre a dobra fica com a ponta na borda", async () => {
  const first = await scene(LANES);
  const follow = followDiagram();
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

const quadro = (e: El) => dsl(e).gid === "g1" && ["group", "gpill", "gname"].includes(dsl(e).k);

test("com outra pessoa no desenho, parada ou tendo mexido antes, o quadro leva tudo do mesmo jeito", async () => {
  const first = await scene(GROUPS);
  const follow = followDiagram();
  // Quando outra tela entra, o desenho inteiro volta de fora, nas mesmas versões.
  follow.accept(first);
  follow.behind(first, true);
  const out = settle(follow, drag(first, quadro, 40, 110));
  for (const e of first) if (!node("cliente")(e) && !/^dsl-e-0/.test(e.id)) assert.deepEqual([Math.round(get(out, e.id).x - e.x), Math.round(get(out, e.id).y - e.y)], [40, 110], e.id);
  straightAngles(out, "dsl-e-0");
  // O colega moveu um nó de dentro; depois, o quadro o leva de onde ele ficou.
  const theirs = drag(out, node("banco"), 10, 5);
  follow.accept(theirs.filter((e, i) => e !== out[i]));
  assert.equal(follow.behind(theirs, true).patches.size, 0);
  const again = settle(follow, drag(theirs, quadro, 20, 0));
  assert.equal(get(again, "dsl-n-banco").x - get(theirs, "dsl-n-banco").x, 20);
});

/** Um sorteio repetível. */
const dice = (seed: number) => () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);

test("duas pessoas arrastando o mesmo quadro, 200 sorteios: as telas ficam iguais, com cada peça no lugar dela no quadro", async () => {
  const first = (await scene(GROUPS)).map((e) => ({ ...e, versionNonce: 0 }));
  const inside = first.filter((e) => !node("cliente")(e) && !/^dsl-e-0/.test(e.id)).map((e) => e.id);
  for (let seed = 1; seed <= 200; seed++) {
    const roll = dice(seed);
    let clock = 0;
    const people = [0, 1].map(() => ({ follow: followDiagram(() => clock), els: first as El[], at: [0, 0], sent: first as El[], inbox: [] as El[][] }));
    for (const p of people) p.follow.behind(p.els, true);
    const fresh = (was: El[], now: El[]) => now.map((e, k) => (e.version !== was[k].version ? { ...e, versionNonce: roll() } : e));
    const run = (i: number, next: El[], rest: boolean) => {
      const p = people[i];
      p.els = fresh(p.els, next);
      // A mensagem pode sair entre o passo da biblioteca e o acerto: leva o quadro sem o que está dentro.
      if (roll() < 0.3) send(i);
      p.els = fresh(p.els, apply(p.els, p.follow.behind(p.els, rest).patches));
    };
    const receive = (p: (typeof people)[0], got: El[]) => {
      const by = new Map(got.map((e) => [e.id, e]));
      p.follow.accept(got);
      const next = p.els.map((e) => {
        const o = by.get(e.id);
        return o && (o.version > e.version || (o.version === e.version && o.versionNonce < e.versionNonce)) ? o : e;
      });
      p.els = next;
      // O que chega e o próximo passo do ponteiro podem cair no mesmo quadro da tela: o acerto vê os dois de uma vez.
      if (p.at.length && roll() < 0.5) return;
      const done = p.follow.behind(next, !p.at.length).patches;
      p.els = next.map((e) => (done.has(e.id) ? { ...e, ...done.get(e.id), version: e.version + 1, versionNonce: roll() } : e));
    };
    const send = (i: number) => {
      const p = people[i];
      const news = p.els.filter((e, k) => e.version !== p.sent[k].version || e.versionNonce !== p.sent[k].versionNonce);
      p.sent = p.els;
      if (news.length) people[1 - i].inbox.push(news);
    };
    const steps = [0, 1].map(() => 3 + Math.floor(roll() * 6));
    for (let turn = 0; turn < 120; turn++) {
      clock += 20;
      const i = roll() < 0.5 ? 0 : 1;
      const p = people[i];
      if (steps[i] > 0) {
        // A biblioteca põe o quadro na posição do começo mais o quanto o ponteiro andou, venha o que vier de fora.
        p.at = [p.at[0] + Math.round(roll() * 40 - 15), p.at[1] + Math.round(roll() * 30 - 5)];
        const last = --steps[i] === 0;
        run(i, p.els.map((e) => (quadro(e) ? { ...e, x: get(first, e.id).x + p.at[0], y: get(first, e.id).y + p.at[1], version: e.version + 1 } : e)), last);
        if (last) p.at = [];
      }
      if (roll() < 0.5) send(i);
      if (roll() < 0.5 && p.inbox.length) receive(p, p.inbox.shift()!);
    }
    for (let k = 0; k < 20; k++) for (const i of [0, 1]) {
      send(i);
      while (people[i].inbox.length) receive(people[i], people[i].inbox.shift()!);
    }
    const [a, b] = people.map((p) => p.els);
    assert.deepEqual(places(a), places(b), `sorteio ${seed}: telas iguais`);
    assert.ok(!people.some((p) => p.inbox.length), `sorteio ${seed}: ninguém escreve mais`);
    const by = (els: El[], id: string) => [get(els, id).x - get(first, id).x, get(els, id).y - get(first, id).y].map(Math.round);
    for (const id of inside) assert.deepEqual(by(a, id), by(a, "dsl-g-g1"), `sorteio ${seed}: ${id}`);
    straightAngles(a, "dsl-e-0");
  }
});

test("depois de dois arrastarem o mesmo quadro, o nó que um deles move sozinho fica onde ele pôs", async () => {
  const first = await scene(GROUPS);
  let clock = 0;
  const follow = followDiagram(() => clock);
  follow.behind(first, true);
  const mine = settle(follow, drag(first, quadro, 40, 30));
  const theirs = drag(mine, (e) => !node("cliente")(e) && e.type !== "arrow", 20, 10);
  follow.accept(theirs.filter((e, i) => e !== mine[i]));
  const both = settle(follow, theirs);
  clock += 3000;
  const alone = drag(both, node("banco"), 12, 8);
  follow.accept(alone.filter((e, i) => e !== both[i]));
  const patched = follow.behind(alone, true).patches;
  assert.ok(![...patched.keys()].some((id) => id.startsWith("dsl-n-")));
  // E é dali que o quadro o leva, também quando os dois voltam a arrastá-lo.
  clock += 3000;
  const still = apply(alone, patched);
  const again = drag(still, quadro, 5, 5);
  follow.accept(again.filter((e, i) => e !== still[i]));
  const out = settle(follow, drag(settle(follow, again), quadro, 30, 0));
  const spot = (els: El[], id: string) => [get(els, id).x - get(els, "dsl-g-g1").x, get(els, id).y - get(els, "dsl-g-g1").y].map(Math.round);
  for (const id of ["dsl-n-banco", "dsl-n-api", "dsl-n-fila"]) assert.deepEqual(spot(out, id), spot(still, id), id);
});

for (const connector of ["cotovelo", "reto", "arco"]) {
  for (const [corner, [sx, sy]] of Object.entries({ "cima à esquerda": [-1, -1], "cima à direita": [1, -1], "baixo à esquerda": [-1, 1], "baixo à direita": [1, 1] })) {
    test(`nó redimensionado por ${corner}, conector ${connector}: as pontas ficam no contorno`, async () => {
      const first = await scene(`estilo conector: ${connector}\na "A"\nb "B"\nc "C"\nl "L" [forma: decisao]\nt "T" [forma: terminal]\na > b\nb > c\nb > l\nl > t\n`);
      for (const id of ["b", "l", "t"]) for (const [dw, dh] of [[70, 60], [-40, -16], [0, 60], [70, 0]]) {
        const follow = followDiagram();
        follow.behind(first, true);
        const out = settle(follow, first.map((e) => (e.id === `dsl-n-${id}` ? { ...e, x: e.x - (sx < 0 ? dw : 0), y: e.y - (sy < 0 ? dh : 0), width: e.width + dw, height: e.height + dh, version: 2 } : e)));
        for (const e of out.filter((x) => x.type === "arrow")) for (const [end, p] of [[e.startBinding, e.points[0]], [e.endBinding, e.points.at(-1)]] as const) {
          const t = get(out, end.elementId);
          const [rx, ry] = [t.width / 2, t.height / 2];
          const [u, v] = [Math.abs(e.x + p[0] - t.x - rx), Math.abs(e.y + p[1] - t.y - ry)];
          const px = t.type === "diamond" ? (u / rx + v / ry - 1) * Math.min(rx, ry) : t.type === "ellipse" ? (Math.hypot(u / rx, v / ry) - 1) * Math.min(rx, ry) : Math.max(u - rx, v - ry);
          assert.ok(Math.abs(px) <= 2.5, `${id} ${dw},${dh}: ${e.id} a ${px.toFixed(1)} px de ${t.id}`);
        }
      }
    });
  }
}

test("ligação de um nó com ele mesmo anda inteira com ele", async () => {
  const first = await scene('a "A"\nb "B"\na > b\na > a : de novo\n');
  const follow = followDiagram();
  follow.behind(first, true);
  const out = settle(follow, drag(first, node("a"), 40, 60));
  for (const id of ["dsl-e-1", "dsl-e-1-pill"]) assert.deepEqual([Math.round(get(out, id).x - get(first, id).x), Math.round(get(out, id).y - get(first, id).y)], [40, 60], id);
  assert.equal(get(out, "dsl-e-1").points.length, get(first, "dsl-e-1").points.length);
});

const TABLE = `tabela
usuario "Usuário" {
  id: uuid chave
  nome: texto
  email: texto
}
desenho "Desenho" {
  id: uuid chave
  dono: uuid ref
  autor: uuid ref
}
versao "Versão" {
  id: uuid chave
  desenho: uuid ref
}
usuario 1 > * desenho : dono
usuario 1 > 0..1 desenho : autor
desenho 1 > * versao
usuario 1 > * versao
`;

for (const [dx, dy] of [[-20, -60], [60, 160], [-500, 220], [10, 400]]) {
  test(`entidade da tabela movida (${dx}, ${dy}): pontas na borda, cada uma no lugar dela, e o código igual`, async () => {
    const first = await scene(TABLE);
    assert.ok(get(first, "dsl-n-desenho"));
    const follow = followDiagram();
    follow.behind(first, true);
    const out = settle(follow, drag(first, node("desenho"), dx, dy));
    const tips: number[][] = [];
    for (const e of out.filter((x) => x.type === "arrow")) {
      straightAngles(out, e.id, 5);
      tips.push([e.x, e.y], [e.x + e.points.at(-1)[0], e.y + e.points.at(-1)[1]]);
    }
    assert.ok(tips.length === 8);
    tips.forEach((p, i) => tips.forEach((q, k) => assert.ok(k <= i || Math.hypot(p[0] - q[0], p[1] - q[1]) >= 10, `pontas ${i} e ${k} juntas`)));
    assert.deepEqual(readable(out), readable(first));
    // Com folga de um décimo: somar e tirar 400 px muda a última casa de alguns campos.
    const flat = (els: El[]) => places(els).flat(4).filter((v): v is number => typeof v === "number");
    const [back, was] = [flat(settle(follow, drag(out, node("desenho"), -dx, -dy))), flat(first)];
    assert.ok(back.length === was.length && back.every((v, i) => Math.abs(v - was[i]) <= 1), "voltar repõe tudo");
  });
}

for (const connector of ["cotovelo", "reto", "arco"]) {
  test(`teto com o conector ${connector}: nó enorme, nó muito longe e rota forjada com milhares de pontos`, async () => {
    const code = `estilo conector: ${connector}\na "A"\nb "B"\nc "C"\nd "D"\na > b : um\nb > c : dois\nc > a : volta\na > d\n`;
    const first = await scene(code);
    const hostile: Record<string, (e: El) => El> = {
      "nó de 1e6 px": (e) => (e.id === "dsl-n-d" ? { ...e, width: 1e6, height: 1e6 } : e),
      "nó a 1e9 px": (e) => (node("d")(e) ? { ...e, x: 1e9, y: 1e9 } : e),
      "nó de 1e300 px": (e) => (e.id === "dsl-n-d" ? { ...e, width: 1e300, height: 1e300 } : e),
      "rótulo de 1e8 px": (e) => (e.id === "dsl-e-0-pill" ? { ...e, width: 1e8, height: 1e8 } : e),
      "rota de 200 mil pontos": (e) => (dsl(e).k === "edge" ? { ...e, customData: { dsl: { ...dsl(e), route: Array.from({ length: 200_000 }, (_, i) => [i, i % 9]) } } } : e),
    };
    for (const [name, twist] of Object.entries(hostile)) {
      const els = first.map(twist);
      const follow = followDiagram();
      follow.behind(els, true);
      const moved = drag(els, node("a"), 30, 40);
      const start = performance.now();
      const { patches } = follow.behind(moved, false);
      const ms = performance.now() - start;
      assert.ok(ms < 500, `${name}: ${ms.toFixed(0)} ms`);
      for (const p of patches.values()) assert.ok([p.x ?? 0, p.y ?? 0, ...(p.points ?? []).flat()].every(Number.isFinite), name);
    }
  });
}
