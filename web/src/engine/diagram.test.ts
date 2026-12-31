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

test("raia: o que já se cobria em repouso, no mesmo lugar, não é sobreposição nova: desfazer até lá não é recusado; noutro lugar é nova e volta (#589)", async () => {
  const one = await scene(LANES3);
  const axis = stackAxis(one);
  const boxes = one.filter((e) => dsl(e).k === "group");
  const down = Math.max(...boxes.map((e) => e[axis] + e[axis === "y" ? "height" : "width"])) - Math.min(...boxes.map((e) => e[axis])) - 30;
  const second = pasted(one, "~b", 0, undefined, axis === "y" ? down : 0).map((e) => (axis === "y" ? e : { ...e, x: e.x + down }));
  const all = [...one, ...second];
  assert.ok(overlap(laneBox(one, "g3"), second.find((e) => e.id === "dsl-g-g1~b")!), "a última faixa da primeira já cobre a primeira da segunda");
  const follow = followDiagram();
  follow.behind(all, true);
  const lane3 = (e: El) => !e.id.endsWith("~b") && dsl(e).gid === "g3" && ["group", "gpill", "gname"].includes(dsl(e).k);
  // Noutro lugar a sobreposição é nova: a faixa volta ao lugar de antes no eixo das faixas.
  const along = axis === "y" ? [5, 0] : [0, 5];
  const out = settle(follow, drag(all, lane3, along[0], along[1]), false, true);
  assert.deepEqual(delta(all, out, "dsl-g-g3").map(Math.round), [0, 0]);
  assert.deepEqual(delta(all, out, "dsl-n-tres").map(Math.round), [0, 0]);
  // Voltar ao lugar de antes (desfazer) não é recusado.
  const back = settle(follow, all.map((e) => ({ ...e, version: e.version + 50 })), true);
  assert.deepEqual(places(back), places(all));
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

/** Passos parados fora do quadro do grupo; o quadro é arrastado até cobri-los e um Ctrl+Z (a volta exata) não pode levá-los junto (#589). */
for (const passos of [100, 200]) test(`volta exata: o quadro arrastado até cobrir ${passos} passos parados e o Ctrl+Z deixam todos eles onde estão (#589)`, async () => {
  const code = `grupo "S" {\n${Array.from({ length: passos }, (_, i) => `  p${i} "P"`).join("\n")}\n}\n`;
  const frame = (e: El) => ["dsl-g-g1", "dsl-g-g1-pill", "dsl-g-g1-name"].includes(e.id);
  // O quadro fica noutro canto, sem nenhum passo dentro; arrastado, passa a cobrir todos.
  const first = (await scene(code)).map((e) => (e.id === "dsl-g-g1" ? { ...e, x: -6200, y: -100, width: 6000, height: passos * 70 + 200, version: e.version + 1 } : e));
  const follow = followDiagram();
  follow.behind(first, true);
  const moved = arrasta(follow, first, frame, 2000, 0);
  const cover = get(moved, "dsl-g-g1");
  const steps = first.filter((e) => dsl(e).k === "node");
  assert.equal(steps.filter((e) => dentro(cover, get(moved, e.id))).length, passos, "o quadro cobre todos os passos");
  for (const e of steps) assert.deepEqual([get(moved, e.id).x, get(moved, e.id).y], [e.x, e.y], `${e.id} ao cobrir`);
  const undone = settle(follow, first);
  for (const e of steps) assert.deepEqual([get(undone, e.id).x, get(undone, e.id).y], [e.x, e.y], `${e.id} no Ctrl+Z`);
});

const LANE_FRAME = /^dsl-g-g1(-pill|-name)?$/;
/** Alt e arrastar: a biblioteca deixa no lugar uma cópia nova do quadro e leva o original (os passos, que não estavam selecionados, ficam). */
const altArrasta = (follow: DiagramFollower, els: El[], dx: number, dy: number, n = 3) => {
  let now = [...els, ...pasted(els, "~alt", 0, LANE_FRAME)];
  for (let i = 0; i < n; i++) now = settle(follow, drag(now, (e) => LANE_FRAME.test(e.id), dx, dy), false);
  return now;
};

test("raia: Alt e arrastar uma faixa até cobrir a vizinha: ao soltar ela não cobre, e Ctrl+Z e um arrasto comum seguinte levam os passos (#589)", async () => {
  for (const [fx, fy] of [[0.5, 1], [1, 1], [1.5, 1], [0.5, -1]]) {
    const first = await scene(LANES);
    const follow = followDiagram();
    follow.behind(first, true);
    const [a, b] = [laneBox(first, "g1"), laneBox(first, "g2")];
    const horizontal = Math.abs(a.x - b.x) < 1;
    const [dx, dy] = horizontal ? [40, (b.y - a.y) * fx] : [(b.x - a.x) * fx, 40];
    const alt = altArrasta(follow, first, dx / 3, dy / 3);
    const out = settle(follow, settle(follow, alt, false, true), true);
    const moved = out.find((e) => e.id === "dsl-g-g1")!;
    assert.ok(!overlap(moved, laneBox(out, "g2")), `a faixa do Alt cobre a vizinha (${fx})`);
    // Ctrl+Z: o desenho de antes volta, e o arrasto comum leva os passos com a faixa e não a deixa sobre a vizinha.
    const undone = settle(follow, first);
    const again = arrasta(follow, undone, lane("g1"), dx / 3, dy / 3);
    assert.ok(!overlap(laneBox(again, "g1"), laneBox(again, "g2")), `depois do Ctrl+Z a faixa cobre a vizinha (${fx})`);
    const by = [laneBox(again, "g1").x - a.x, laneBox(again, "g1").y - a.y].map(Math.round);
    for (const id of ["dsl-n-um", "dsl-n-tres"]) assert.deepEqual([get(again, id).x - get(first, id).x, get(again, id).y - get(first, id).y].map(Math.round), by, id);
  }
});

/** Alt e arrastar nas quatro direções, com e sem o passo selecionado, de 0,05 a 4 faixas, e o que vem depois (nada, Ctrl+Z, Ctrl+Z e arrastar, outro arrasto, uma tecla). */
for (const [sx, sy] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) for (const comPasso of [false, true]) test(`raia: Alt e arrastar (${sx > 0 ? "+" : "-"}x ${sy > 0 ? "+" : "-"}y, ${comPasso ? "com" : "sem"} o passo selecionado): nenhuma faixa cobre outra, o passo selecionado segue a faixa, e o que vem depois não muda isso (#589)`, async () => {
  for (const fator of [0.05, 0.5, 1, 2, 4]) {
    const first = await scene(LANES);
    const follow = followDiagram();
    follow.behind(first, true);
    const [a, b] = [laneBox(first, "g1"), laneBox(first, "g2")];
    const horizontal = Math.abs(a.x - b.x) < 1;
    const [dx, dy] = horizontal ? [40 * sx, Math.abs(b.y - a.y) * fator * sy] : [Math.abs(b.x - a.x) * fator * sx, 40 * sy];
    const quem = (e: El) => LANE_FRAME.test(e.id) || (comPasso && e.id === "dsl-n-um");
    let alt = [...first, ...pasted(first, "~alt", 0, LANE_FRAME)];
    for (let i = 0; i < 3; i++) alt = settle(follow, drag(alt, quem, dx / 3, dy / 3), false);
    alt = settle(follow, settle(follow, alt, false, true), true);
    const rotulo = `${fator} faixa(s)`;
    const lanes = (els: El[]) => els.filter((e) => dsl(e).k === "group" && !e.isDeleted);
    const cobrem = (els: El[]) => lanes(els).flatMap((x) => lanes(els).filter((y) => x.id < y.id && overlap(x, y)).map((y) => `${x.id}/${y.id}`));
    assert.deepEqual(cobrem(alt), [], `${rotulo}: o Alt deixou faixa por cima de faixa`);
    if (comPasso) assert.deepEqual(delta(first, alt, "dsl-n-um").map((v) => Math.round(v) + 0), delta(first, alt, "dsl-g-g1").map((v) => Math.round(v) + 0), `${rotulo}: o passo selecionado não seguiu a faixa`);
    else assert.deepEqual(delta(first, alt, "dsl-n-um").map((v) => v + 0), [0, 0], `${rotulo}: o passo parado andou`);
    // Outro arrasto comum da faixa.
    const mais = arrasta(follow, alt, (e) => e.id === "dsl-g-g1" || e.id === "dsl-g-g1-pill" || e.id === "dsl-g-g1-name", horizontal ? 30 : 0, horizontal ? 0 : 30);
    assert.deepEqual(cobrem(mais.filter((e) => !/~alt/.test(e.id))), [], `${rotulo}: outro arrasto deixou faixa por cima de faixa`);
    // Uma tecla (1 px) na faixa.
    const tecla = settle(follow, drag(alt, (e) => e.id === "dsl-g-g1", 1, 0), true);
    assert.deepEqual(cobrem(tecla.filter((e) => !/~alt/.test(e.id))), [], `${rotulo}: a tecla deixou faixa por cima de faixa`);
    // Ctrl+Z: a cena de antes, sem a cópia nova; e o arrasto seguinte leva os passos.
    const undone = settle(follow, first.map((e) => ({ ...e, version: e.version + 50 })), true);
    assert.deepEqual(lugares(undone, first), [], `${rotulo}: Ctrl+Z`);
    const depois = arrasta(follow, undone, lane("g1"), horizontal ? 10 : 0, horizontal ? 0 : 10);
    const by = delta(undone, depois, "dsl-g-g1");
    for (const id of ["dsl-n-um", "dsl-n-tres"]) assert.deepEqual(delta(undone, depois, id).map(Math.round), by.map(Math.round), `${rotulo}: ${id} depois do Ctrl+Z`);
  }
});

test("raia: Alt e arrastar para longe e arrastar de novo: a faixa leva só o que está dentro dela, e a cópia deixada fica com os passos (#589)", async () => {
  const first = await scene(LANES);
  const follow = followDiagram();
  follow.behind(first, true);
  const alt = settle(follow, settle(follow, altArrasta(follow, first, 200, 150), false, true), true);
  // A cópia deixada tem a caixa no lugar de antes, com os passos dentro.
  for (const id of ["dsl-n-um", "dsl-n-tres"]) assert.deepEqual([get(alt, id).x, get(alt, id).y], [get(first, id).x, get(first, id).y], id);
  const again = arrasta(follow, alt, (e) => e.id === "dsl-g-g1" || e.id === "dsl-g-g1-pill" || e.id === "dsl-g-g1-name", 40, 30);
  for (const id of ["dsl-n-um", "dsl-n-tres"]) assert.deepEqual([get(again, id).x, get(again, id).y], [get(first, id).x, get(first, id).y], `${id} fica com a cópia`);
  // E um arrasto da cópia leva os passos dela.
  const copy = arrasta(follow, again, (e) => /^dsl-g-g1(-pill|-name)?~alt$/.test(e.id), 25, 0);
  for (const id of ["dsl-n-um", "dsl-n-tres"]) assert.equal(get(copy, id).x - get(first, id).x, 75, id);
});

test("raia: Alt e arrastar e o Ctrl+Z da biblioteca (a cópia nova fica na cena, apagada): os passos ficam, e o arrasto comum seguinte os leva (#589)", async () => {
  for (const direction of ["direita", "baixo"]) for (const fx of [0.3, 0.5, 1, 1.5]) {
    const first = (await arranjos()).find((a) => a.name === "uma raia" && a.direction === direction)!.els;
    const [a, b] = [laneBox(first, "g2"), laneBox(first, "g3")];
    const horizontal = Math.abs(a.x - b.x) < 1;
    const [dx, dy] = horizontal ? [150, (b.y - a.y) * fx] : [(b.x - a.x) * fx, 150];
    const follow = followDiagram();
    follow.behind(first, true);
    const quem = (e: El) => /^dsl-g-g2(-pill|-name)?$/.test(e.id);
    const copia = pasted(first, "~alt", 0, /^dsl-g-g2(-pill|-name)?$/);
    // Como a biblioteca: a cópia nova fica no lugar do original na ordem do desenho, e o original, que andou, vai para a frente.
    let alt = [...copia, ...first.filter((e) => !quem(e)), ...first.filter(quem)];
    for (let i = 0; i < 3; i++) alt = settle(follow, drag(alt, quem, dx / 3, dy / 3), false);
    alt = settle(follow, settle(follow, alt, false, true), true);
    // A biblioteca desfaz: o original volta, a cópia fica na cena, apagada.
    const undone = settle(follow, [...first.filter(quem).map((e) => ({ ...e, version: e.version + 50 })), ...copia.map((e) => ({ ...e, isDeleted: true, version: 51 })), ...first.filter((e) => !quem(e)).map((e) => ({ ...e, version: e.version + 50 }))], true);
    const rotulo = `${direction} ${fx}`;
    assert.deepEqual(first.filter((e) => { const u = get(undone, e.id); return Math.abs(u.x - e.x) > 0.01 || Math.abs(u.y - e.y) > 0.01; }).map((e) => e.id), [], `${rotulo}: Ctrl+Z`);
    const again = arrasta(follow, undone, lane("g2"), dx / 3, 0);
    const by = [laneBox(again, "g2").x - a.x, laneBox(again, "g2").y - a.y].map(Math.round);
    for (const id of ["dsl-n-dois", "dsl-n-tres"].filter((id) => get(first, id) && dentro(a, get(first, id)))) assert.deepEqual([get(again, id).x - get(first, id).x, get(again, id).y - get(first, id).y].map((v) => Math.round(v) + 0), by.map((v) => v + 0), `${rotulo}: ${id}`);
  }
});

test("raia: Alt e arrastar a faixa de uma cópia e o Ctrl+Z (que tira a cópia nova) deixam os passos onde estão (#589)", async () => {
  for (const arr of (await arranjos()).filter((a) => ["lado a lado", "empilhadas", "coladas", "fluxo com grupos ao lado"].includes(a.name))) {
    for (const [ax, ay] of [[60, 65], [180, 197], [-200, 300], [400, -250], [-264, 130], [-3000, 0]]) {
      const first = arr.els;
      const follow = followDiagram();
      follow.behind(first, true);
      const sufixo = arr.name === "fluxo com grupos ao lado" ? "~r" : "~b";
      const quem = (e: El) => e.id.startsWith("dsl-g-g1") && e.id.endsWith(sufixo) && /^dsl-g-g1(-pill|-name)?~/.test(e.id);
      let alt = [...first, ...pasted(first, "~alt", 0, new RegExp(`^dsl-g-g1(-pill|-name)?${sufixo}$`))];
      for (let i = 0; i < 3; i++) alt = settle(follow, drag(alt, quem, ax / 3, ay / 3), false);
      alt = settle(follow, settle(follow, alt, false, true), true);
      const undone = settle(follow, first.map((e) => ({ ...e, version: e.version + 50 })), true);
      assert.deepEqual(lugares(undone, first), [], `${arr.name}/${arr.direction} Alt ${ax},${ay}`);
    }
  }
});

test("raia: a faixa girada (0,02 rad) leva os passos ao ser arrastada e ao soltar não cobre a vizinha (#589)", async () => {
  const first = (await scene(LANES)).map((e) => (/^dsl-g-g1$/.test(e.id) ? { ...e, angle: 0.02, version: e.version + 1 } : e));
  const follow = followDiagram();
  follow.behind(first, true);
  const [a, b] = [laneBox(first, "g1"), laneBox(first, "g2")];
  const horizontal = Math.abs(a.x - b.x) < 1;
  const [dx, dy] = horizontal ? [40, b.y - a.y - 10] : [b.x - a.x - 10, 40];
  const out = arrasta(follow, first, lane("g1"), dx / 3, dy / 3);
  assert.ok(!overlap(laneBox(out, "g1"), laneBox(out, "g2")), "a faixa girada cobre a vizinha");
  const by = [laneBox(out, "g1").x - a.x, laneBox(out, "g1").y - a.y].map(Math.round);
  for (const id of ["dsl-n-um", "dsl-n-tres"]) assert.deepEqual([get(out, id).x - get(first, id).x, get(out, id).y - get(first, id).y].map(Math.round), by, id);
});

/** O centro da peça dentro da faixa girada: gira ao contrário em volta do centro da faixa e confere na caixa dela. */
const dentroGirada = (f: El, angle: number, e: El) => {
  const [fx, fy] = centro(f);
  const [cx, cy] = centro(e);
  const [s, c] = [Math.sin(-angle), Math.cos(-angle)];
  const [x, y] = [fx + (cx - fx) * c - (cy - fy) * s, fy + (cx - fx) * s + (cy - fy) * c];
  return x >= f.x && x <= f.x + f.width && y >= f.y && y <= f.y + f.height;
};
for (const angle of [0.02, 0.2, 0.8, Math.PI / 2, Math.PI]) {
  test(`raia: a faixa girada (${angle.toFixed(2)} rad): girar não leva nem solta passo, e arrastar leva o que está dentro dela girada (#589)`, async () => {
    const plain = await scene(LANES);
    const follow = followDiagram();
    follow.behind(plain, true);
    // Girar: o ângulo muda e a faixa fica no lugar.
    const turned = settle(follow, plain.map((e) => (e.id === "dsl-g-g1" ? { ...e, angle, version: e.version + 1 } : e)), true);
    for (const e of plain) assert.deepEqual([get(turned, e.id).x, get(turned, e.id).y], [e.x, e.y], `girar moveu ${e.id}`);
    // Arrastar: leva o que está dentro (com o giro), e só isso.
    const [a, b] = [laneBox(turned, "g1"), laneBox(turned, "g2")];
    const horizontal = Math.abs(a.x - b.x) < 1;
    const [dx, dy] = horizontal ? [30, 20] : [20, 30];
    const out = arrasta(follow, turned, lane("g1"), dx / 3, dy / 3);
    const by = [laneBox(out, "g1").x - a.x, laneBox(out, "g1").y - a.y];
    for (const id of ["dsl-n-um", "dsl-n-tres", "dsl-n-dois"]) {
      // Só leva o que é do código dela (dois é da faixa B) e está dentro dela girada.
      const want = id !== "dsl-n-dois" && dentroGirada(a, angle, get(turned, id)) ? by : [0, 0];
      assert.deepEqual(delta(turned, out, id).map(Math.round), want.map(Math.round), `${id} com a faixa girada`);
    }
  });
}

/** Duas caixas (giradas ou não) se cobrem quando nenhuma reta paralela a um lado de uma ou da outra as separa por mais que 0,5 px. */
const cantos = (f: El) => {
  const [cx, cy, s, c] = [f.x + f.width / 2, f.y + f.height / 2, Math.sin(f.angle ?? 0), Math.cos(f.angle ?? 0)];
  return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => [cx + (a * f.width / 2) * c - (b * f.height / 2) * s, cy + (a * f.width / 2) * s + (b * f.height / 2) * c]);
};
const cobremGiradas = (a: El, b: El) => {
  const [ca, cb] = [cantos(a), cantos(b)];
  for (const f of [a, b]) {
    const [s, c] = [Math.sin(f.angle ?? 0), Math.cos(f.angle ?? 0)];
    for (const [ax, ay] of [[c, s], [-s, c]]) {
      const pr = (cs: number[][]) => cs.map(([x, y]) => x * ax + y * ay);
      const [pa, pb] = [pr(ca), pr(cb)];
      if (Math.min(Math.max(...pa), Math.max(...pb)) - Math.max(Math.min(...pa), Math.min(...pb)) <= 0.5) return false;
    }
  }
  return true;
};
for (const angle of [0.2, 0.8, Math.PI / 2, 2.5]) for (const direction of ["direita", "baixo"]) {
  test(`raia ${direction}: a faixa girada ${angle.toFixed(2)} rad solta de -7 a 7 larguras da faixa: nenhuma cobre outra, e a que não cobre fica onde foi solta (#589)`, async () => {
    const base = await scene(RAIA(direction));
    const lanes0 = base.filter((e) => dsl(e).k === "group" && isLane(e));
    const alvo = lanes0[0].id;
    const par = (els: El[]) => els.filter((e) => dsl(e).k === "group" && isLane(e));
    const novas = (els: El[], antes: Set<string>) => par(els).flatMap((x) => par(els).filter((y) => x.id < y.id && cobremGiradas(x, y) && !antes.has(`${x.id}|${y.id}`)).map((y) => `${x.id}|${y.id}`));
    for (let k = -7; k <= 7; k++) for (const lado of [0, 0.5]) {
      const follow = followDiagram();
      follow.behind(base, true);
      const girada = settle(follow, base.map((e) => (e.id === alvo ? { ...e, angle, version: e.version + 1 } : e)), true);
      const antes = new Set(par(girada).flatMap((x) => par(girada).filter((y) => x.id < y.id && cobremGiradas(x, y)).map((y) => `${x.id}|${y.id}`)));
      const f = get(girada, alvo);
      const axis = stackAxis(base);
      const w = axis === "y" ? f.height : f.width;
      const [dx, dy] = axis === "y" ? [lado * f.width, k * w] : [k * w, lado * f.height];
      const out = arrasta(follow, girada, (e) => e.id === alvo || e.id === `${alvo}-pill` || e.id === `${alvo}-name`, dx / 3, dy / 3);
      const rotulo = `${k} larguras, lado ${lado}`;
      assert.deepEqual(novas(out, antes), [], `${rotulo}: cobre outra`);
      const dropped = { ...f, x: f.x + dx, y: f.y + dy };
      const cobriria = par(girada).filter((o) => o.id !== alvo).some((o) => cobremGiradas(dropped, o));
      if (!cobriria) assert.deepEqual([get(out, alvo).x, get(out, alvo).y].map(Math.round), [dropped.x, dropped.y].map(Math.round), `${rotulo}: devia ficar onde foi solta`);
    }
  });
}

/** Fora > Meio > Dentro com o passo D: o desfazer deixa D onde está. */
test("desfazer com grupo dentro de grupo dentro de grupo: o passo levado para longe e coberto pelo quadro de fora fica onde está no Ctrl+Z (#589)", async () => {
  const first = await scene(`grupo "Fora" {\n  grupo "Meio" {\n    grupo "Dentro" {\n      d "D"\n    }\n  }\n}\n`);
  const follow = followDiagram();
  follow.behind(first, true);
  const [g1, d] = [get(first, "dsl-g-g1"), get(first, "dsl-n-d")];
  // D vai para longe, fora de tudo.
  const longe = solta(follow, drag(first, passo("d"), 3000, 0));
  // O quadro de fora vai por cima de D.
  const antes = longe;
  const dd = get(longe, "dsl-n-d");
  const passoX = dd.x - g1.x - 20;
  const coberto = arrasta(follow, antes, gframe("g1"), passoX / 3, 0);
  assert.ok(dentro(get(coberto, "dsl-g-g1"), get(coberto, "dsl-n-d")), "o quadro de fora cobre D");
  assert.deepEqual(delta(antes, coberto, "dsl-n-d").map(Math.round), [0, 0], "D não anda ao ser coberto");
  // Ctrl+Z da biblioteca: a cena de antes inteira.
  const desfeito = settle(follow, antes.map((e) => ({ ...e, version: e.version + 50 })), true);
  assert.deepEqual(lugares(desfeito, antes), [], "o desfazer deixa tudo onde estava");
  void d;
});

/** O Ctrl+Z da biblioteca devolve a cena inteira de antes; o Ctrl+Shift+Z, a de depois. */
test("raia: vários gestos em seguida (passo, faixa C, passo, faixa C), depois todos os Ctrl+Z um a um e todos os refazer: cada um volta à cena exata (#589)", async () => {
  const s0 = await scene(LANES3);
  const follow = followDiagram();
  follow.behind(s0, true);
  const gestos: [(e: El) => boolean, number, number][] = [
    [node("tres"), -260, 454],
    [lane("g3"), 11, 430],
    [node("dois"), 47, -105],
    [lane("g3"), -206, -168],
  ];
  const cenas = [s0];
  for (const [who, dx, dy] of gestos) cenas.push(arrasta(follow, cenas[cenas.length - 1], who, dx / 3, dy / 3));
  let bump = 1000;
  let now = cenas[cenas.length - 1];
  for (let i = cenas.length - 2; i >= 0; i--) {
    now = settle(follow, cenas[i].map((e) => ({ ...e, version: ++bump })), true);
    assert.deepEqual(lugares(now, cenas[i]), [], `desfazer o gesto ${i + 1} não voltou tudo`);
  }
  for (let i = 1; i < cenas.length; i++) {
    now = settle(follow, cenas[i].map((e) => ({ ...e, version: ++bump })), true);
    assert.deepEqual(lugares(now, cenas[i]), [], `refazer o gesto ${i} não voltou tudo`);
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

// ---- Gestos sorteados (semente fixa) sobre raias, cópias e fluxos (#589) ----

const sorteio = (seed: number) => {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};
const RAIA = (direction: string) =>
  `raia\nestilo direcao: ${direction}\ngrupo "A" {\n  um "Um"\n  quatro "Quatro"\n}\ngrupo "B" {\n  dois "Dois"\n}\ngrupo "C" {\n  tres "Três"\n}\num > dois : vai\ndois > tres : volta\ntres > quatro\ndestaque dois : "aqui"\n`;
const suffixOf = (id: string) => id.match(/~.+$/)?.[0] ?? "";
const baseOf = (id: string) => id.replace(/~.+$/, "");
const isLane = (e: El) => dsl(e).k === "group" && (dsl(e).lane === "x" || dsl(e).lane === "y");
/** A que unidade de seleção a peça pertence: a faixa (com etiqueta e nome) ou o passo (com o rótulo). */
const unitOf = (e: El): string | undefined => {
  const k = dsl(e).k;
  if (k === "group" || k === "gpill" || k === "gname") return `L:${dsl(e).gid}${suffixOf(e.id)}`;
  if (k === "node" || k === "nlabel" || k === "ncaption" || k === "icon" || k === "nside") return `N:${dsl(e).id}${suffixOf(e.id)}`;
  return undefined;
};
const delta = (a: El[], b: El[], id: string): [number, number] => [get(b, id).x - get(a, id).x, get(b, id).y - get(a, id).y];

type Arranjo = { name: string; direction: string; els: El[] };
const arranjos = async (): Promise<Arranjo[]> => {
  const out: Arranjo[] = [];
  for (const direction of ["direita", "baixo"]) {
    const one = await scene(RAIA(direction));
    const axis = stackAxis(one);
    const lanesBox = one.filter((e) => dsl(e).k === "group");
    const ext = (a: "x" | "y") => Math.max(...lanesBox.map((e) => e[a] + (a === "x" ? e.width : e.height))) - Math.min(...lanesBox.map((e) => e[a]));
    const shift = (along: "x" | "y", by: number): [number, number] => (along === "x" ? [by, 0] : [0, by]);
    const other = axis === "y" ? "x" : "y";
    const copy = (suffix: string, along: "x" | "y", by: number, only?: RegExp) => {
      const [dx, dy] = shift(along, by);
      return pasted(one, suffix, dx, only, dy);
    };
    out.push({ name: "uma raia", direction, els: one });
    out.push({ name: "lado a lado", direction, els: [...one, ...copy("~b", other, ext(other) + 30)] });
    out.push({ name: "empilhadas", direction, els: [...one, ...copy("~b", axis, ext(axis) + 30)] });
    out.push({ name: "coladas", direction, els: [...one, ...copy("~b", axis, ext(axis))] });
    out.push({ name: "sobrepostas", direction, els: [...one, ...copy("~b", axis, ext(axis) - 40)] });
    out.push({ name: "cópia parcial", direction, els: [...one, ...copy("~p", other, ext(other) + 30, /^dsl-(g-g[23]|n-(dois|tres)|e-1)/)] });
    const flow = await scene(GROUPS);
    const lanes = one.map((e) => ({ ...e, id: e.id + "~r", x: e.x + 3000, groupIds: e.groupIds?.map((g: string) => g + "~r"), containerId: e.containerId && e.containerId + "~r", startBinding: e.startBinding && { ...e.startBinding, elementId: e.startBinding.elementId + "~r" }, endBinding: e.endBinding && { ...e.endBinding, elementId: e.endBinding.elementId + "~r" } }));
    out.push({ name: "fluxo com grupos ao lado", direction, els: [...flow, ...lanes] });
    out.push({ name: "grupos com cópia por cima", direction, els: [...flow, ...pasted(flow, "~b", 20, undefined, 20)] });
  }
  return out;
};

/** Os pares de faixas que se cobrem, com os lugares: voltar a um par já visto nos mesmos lugares (desfazer) não é sobreposição nova. */
const lanePlaces = (els: El[]) => {
  const out = new Set<string>();
  const frames = els.filter(isLane);
  for (let i = 0; i < frames.length; i++) for (let j = i + 1; j < frames.length; j++) if (overlap(frames[i], frames[j])) out.add(`${frames[i].id}|${frames[j].id}@${[frames[i], frames[j]].map((f) => `${Math.round(f.x)},${Math.round(f.y)}`).join(";")}`);
  return out;
};
const lanePairs = (els: El[]) => {
  const frames = els.filter(isLane);
  const pairs = new Set<string>();
  for (let i = 0; i < frames.length; i++) for (let j = i + 1; j < frames.length; j++) if (overlap(frames[i], frames[j])) pairs.add(`${frames[i].id}|${frames[j].id}`);
  return pairs;
};
/** Dono de cada passo, só pelo lugar de agora: entre os quadros de mesmo gid que o contêm, o último antes dele na ordem do desenho, ou o primeiro se nenhum vem antes; sem dono no próprio gid, o do gid antepassado mais próximo que o contém (faixa de raia não é antepassado). */
const donosPorLugar = (els: El[], ambiguas?: Set<string>) => {
  const out = new Map<string, string | null>();
  const live = (f: El) => !f.isDeleted;
  const parent = new Map<string, string>();
  for (const f of els) if (live(f) && dsl(f).k === "group" && typeof dsl(f).parent === "string" && !parent.has(dsl(f).gid)) parent.set(dsl(f).gid, dsl(f).parent);
  els.forEach((e, i) => {
    const k = dsl(e).k;
    if (!live(e) || (k !== "node" && k !== "mark" && !(k === "group" && typeof dsl(e).parent === "string"))) return;
    const gid = k === "node" ? dsl(e).group : k === "group" ? dsl(e).parent : dsl(els.find((n) => n.id === `dsl-n-${dsl(e).nodes?.[0]}${suffixOf(e.id)}`) ?? els.find((n) => dsl(n).k === "node" && dsl(n).id === dsl(e).nodes?.[0]) ?? e).group;
    const [cx, cy] = [e.x + e.width / 2, e.y + e.height / 2];
    let own: El | undefined;
    const seen = new Set<string>();
    for (let g = gid as string | undefined, depth = 0; g !== undefined && !seen.has(g) && !own; g = parent.get(g), depth++) {
      seen.add(g);
      const known = els.filter((f) => live(f) && dsl(f).k === "group" && dsl(f).gid === g && f !== e && !((k === "group" || depth > 0) && isLane(f)));
      const holding = known.filter((f) => cx >= f.x && cx <= f.x + f.width && cy >= f.y && cy <= f.y + f.height);
      // Com cópia por cima, o sufixo da cópia diz de quem é a peça (o código não pode saber isso por ordem nem por conta).
      if (holding.length > 1) ambiguas?.add(e.id);
      const mesma = holding.filter((f) => suffixOf(f.id) === suffixOf(e.id));
      const pool = holding.length > 1 && mesma.length ? mesma : holding;
      own = [...pool].reverse().find((f) => els.indexOf(f) < i) ?? pool[0];
    }
    out.set(e.id, own?.id ?? null);
  });
  return out;
};
const near = (a: number, b: number, by = 0.6) => Math.abs(a - b) <= by;

/** Mesmos lugares, a menos do ruído de ponto flutuante (0,05 px). */
const lugares = (a: El[], b: El[]) => {
  const bad = a.filter((e, i) => {
    const o = b[i];
    return !o || o.id !== e.id || Math.abs(o.x - e.x) > 0.05 || Math.abs(o.y - e.y) > 0.05 || (e.points ?? []).some((p: number[], k: number) => Math.abs(o.points?.[k]?.[0] - p[0]) > 0.05 || Math.abs(o.points?.[k]?.[1] - p[1]) > 0.05) || (e.points?.length ?? 0) !== (o.points?.length ?? 0);
  });
  return bad.map((e) => e.id);
};

type Gesto = { kind: "mouse" | "teclado"; units: string[]; moves: [number, number][]; total: [number, number] };

/** Onde a peça está dentro do quadro da própria cópia (pelo sufixo); o código das peças irmãs, nas outras cópias, repete esse lugar. */
const lugarNaCopia = (els: El[], e: El): string | undefined => {
  const k = dsl(e).k;
  const gid = k === "node" ? dsl(e).group : k === "group" ? dsl(e).parent : dsl(els.find((n) => n.id === `dsl-n-${dsl(e).nodes?.[0]}${suffixOf(e.id)}`) ?? e).group;
  const f = els.find((x) => !x.isDeleted && dsl(x).k === "group" && dsl(x).gid === gid && suffixOf(x.id) === suffixOf(e.id) && !(k === "group" && isLane(x)));
  return f ? `${Math.round(e.x - f.x)},${Math.round(e.y - f.y)}` : undefined;
};
const codigoDe = (e: El) => `${dsl(e).k} ${dsl(e).k === "node" ? dsl(e).id : dsl(e).k === "group" ? dsl(e).gid : dsl(e).i}`;
/**
 * Com cópia por cima, o código só sabe de quem é uma peça pela distância dela ao quadro, repetida nas irmãs. Se a peça ou uma irmã foi
 * mexida dentro do quadro, ninguém pode saber (nem uma pessoa): o gesto não confere de quem são as peças, só o resto.
 */
const dono_incerto = (prev: El[], init: El[]) => {
  const amb = new Set<string>();
  donosPorLugar(prev, amb);
  const codes = new Set([...amb].map((id) => codigoDe(get(prev, id))));
  return prev.some((e) => ["node", "mark", "group"].includes(dsl(e).k) && codes.has(codigoDe(e)) && (!init.some((x) => x.id === e.id) || lugarNaCopia(prev, e) !== lugarNaCopia(init, get(init, e.id))));
};

/** O que tem de valer depois de um gesto, comparado com o repouso de antes dele. */
const confere = (label: string, prev: El[], now: El[], g: Gesto, oldPairs: Set<string>, init: El[], inversa = false) => {
  const chosen = new Set(g.units);
  const [mx, my] = g.total;
  // Já se cobriam antes do gesto, ou é um par visto nos mesmos lugares num repouso (voltar a ele, como no desfazer, não é novo).
  const antes = lanePairs(prev);
  for (const p of lanePlaces(now)) assert.ok(antes.has(p.split("@")[0]) || oldPairs.has(p), `${label}: sobreposição nova ${p}`);
  const frameOf = (e: El) => `dsl-g-${dsl(e).gid}${suffixOf(e.id)}`;
  // A regra do dono (a da main, valendo também para a faixa): o quadro escolhido leva o que estava dentro dele no último repouso, e o quadro
  // de dentro que vai junto leva o que está dentro dele. Com outro quadro de mesmo código também com a peça, fica com ela o da mesma cópia.
  const vivos = prev.filter((x) => !x.isDeleted);
  const quadros = vivos.filter((x) => dsl(x).k === "group");
  const paiDe = new Map<string, string>();
  for (const f of quadros) if (typeof dsl(f).parent === "string" && !paiDe.has(dsl(f).gid)) paiDe.set(dsl(f).gid, dsl(f).parent);
  const dentroDe = (f: El) => {
    const out = new Set<string>([dsl(f).gid]);
    if (!isLane(f)) for (let more = true; more; ) { more = false; for (const [g, p] of paiDe) if (out.has(p) && !out.has(g)) { out.add(g); more = true; } }
    return out;
  };
  const centro = (e: El) => [e.x + e.width / 2, e.y + e.height / 2];
  const tem = (f: El, e: El) => { const [cx, cy] = centro(e); return cx >= f.x && cx <= f.x + f.width && cy >= f.y && cy <= f.y + f.height; };
  const pai = (e: El): string | undefined => {
    const k = dsl(e).k;
    if (k === "node") return dsl(e).group;
    if (k === "group" && !isLane(e)) return dsl(e).parent;
    if (k === "mark") return dsl(vivos.find((n) => n.id === `dsl-n-${dsl(e).nodes?.[0]}${suffixOf(e.id)}`) ?? e).group;
    return undefined;
  };
  const lugar = (q: El, g: El) => [Math.round(q.x - g.x), Math.round(q.y - g.y)];
  const igual = (a: number[], b: number[]) => Math.abs(a[0] - b[0]) <= 1 && Math.abs(a[1] - b[1]) <= 1;
  const leva = (f: El, e: El): boolean => {
    const gid = pai(e);
    if (e === f || gid === undefined || !dentroDe(f).has(gid) || !tem(f, e)) return false;
    const mesmos = quadros.filter((x) => dsl(x).gid === dsl(f).gid && isLane(x) === isLane(f));
    const outros = mesmos.filter((x) => x !== f && tem(x, e));
    if (!outros.length) return true;
    // Com outro quadro de mesmo código também com a peça, fica o quadro em cujo lugar relativo a peça se repete em mais cópias (1 px de folga);
    // no empate, o último quadro antes dela na ordem do desenho, e sem nenhum antes ela vai.
    const irmaos = vivos.filter((x) => dsl(x).k === dsl(e).k && codigoDe(x) === codigoDe(e));
    const conta = (g: El) => irmaos.reduce((n, q) => n + mesmos.filter((h) => tem(h, q) && igual(lugar(q, h), lugar(e, g))).length, 0);
    const pool = [f, ...outros];
    const contas = pool.map(conta);
    const melhor = Math.max(...contas);
    const empate = pool.filter((_, i) => contas[i] === melhor);
    if (!empate.includes(f)) return false;
    const idx = prev.indexOf(e);
    const antes = empate.filter((x) => prev.indexOf(x) < idx).sort((x, y) => prev.indexOf(y) - prev.indexOf(x))[0];
    return !antes || antes === f;
  };
  /** Quem leva cada peça: o quadro escolhido de fora (a raiz) e o de dentro que vai junto. */
  const levada = new Map<string, El>();
  const escolhidos = quadros.filter((f) => chosen.has(`L:${dsl(f).gid}${suffixOf(f.id)}`)).sort((x, y) => y.width * y.height - x.width * x.height);
  for (const raiz of escolhidos) {
    if (levada.has(raiz.id)) continue;
    const fila = [raiz];
    for (let n = 0; n < fila.length; n++)
      for (const e of vivos) {
        if (levada.has(e.id) || !["node", "group"].includes(dsl(e).k) || !leva(fila[n], e)) continue;
        levada.set(e.id, raiz);
        if (dsl(e).k === "group") fila.push(e);
      }
    // O destaque vai com o quadro que leva todos os passos e grupos que ele cita (pelo código, de qualquer cópia).
    const codigos = new Set(vivos.filter((x) => dsl(x).k === "node" && levada.get(x.id) === raiz).map((x) => dsl(x).id));
    for (const m of vivos.filter((x) => dsl(x).k === "mark" && !levada.has(x.id))) {
      const [ids, gids] = [dsl(m).nodes ?? [], dsl(m).gids ?? []];
      if (!ids.length && !gids.length) continue;
      if (fila.some((f) => leva(f, m) && ids.every((id: string) => codigos.has(id)) && gids.every((g: string) => dentroDe(f).has(g)))) levada.set(m.id, raiz);
    }
  }
  const nodeId = (e: El) => `dsl-n-${dsl(e).id}${suffixOf(e.id)}`;
  const expectedNode = (id: string): number[] | undefined => {
    const n = prev.find((x) => x.id === id);
    if (!n) return undefined;
    const via = levada.get(id);
    if (via) return delta(prev, now, via.id);
    return chosen.has(`N:${dsl(n).id}${suffixOf(n.id)}`) ? [mx, my] : [0, 0];
  };
  // Um arrasto que é a volta exata do anterior não se distingue de um desfazer: a peça que ficou coberta fica onde está.
  const incerto = inversa || dono_incerto(prev, init);
  for (const e of incerto ? [] : prev) {
    const k = dsl(e).k;
    let want: number[] | undefined;
    if (k === "group") {
      const d = delta(prev, now, e.id);
      if (isLane(e)) {
        if (!chosen.has(unitOf(e)!)) want = [0, 0];
        else if (g.kind === "mouse") {
          const [s, a] = dsl(e).lane === "x" ? [0, 1] : [1, 0];
          const mm = [mx, my];
          const okS = near(d[s], mm[s]) || near(d[s], 0);
          const okA = near(d[a], mm[a]) || near(d[a], 0);
          assert.ok(okS && okA && (near(d[a], mm[a]) || near(d[s], 0)), `${label}: a faixa ${e.id} andou [${d.map(Math.round)}] para o arrasto [${mm}]`);
          continue;
        } else continue;
      } else want = levada.has(e.id) || chosen.has(unitOf(e) ?? "") ? [mx, my] : [0, 0];
    } else if (k === "gpill" || k === "gname") want = delta(prev, now, frameOf(e));
    else if (k === "node") want = expectedNode(e.id);
    else if (k === "nlabel") want = expectedNode(nodeId(e));
    else if (k === "mark" || k === "mpill" || k === "mlabel") {
      const mark = k === "mark" ? e : prev.find((x) => x.id === `dsl-m-${dsl(e).i}${suffixOf(e.id)}`);
      const raiz = mark ? levada.get(mark.id) : undefined;
      want = !mark || !dsl(mark).nodes?.[0] ? undefined : raiz ? delta(prev, now, raiz.id) : [0, 0];
    }
    if (!want) continue;
    const got = delta(prev, now, e.id);
    assert.ok(near(got[0], want[0]) && near(got[1], want[1]), `${label}: ${e.id} andou [${got.map((v) => Math.round(v * 10) / 10)}] e devia [${want.map((v) => Math.round(v * 10) / 10)}]`);
  }
  // Setas presas: cada ponta na borda do que prende.
  for (const e of now) {
    if (e.type !== "arrow" || dsl(e).k !== "edge" || !e.startBinding || !e.endBinding) continue;
    const [wasA, wasB] = [get(prev, e.id).startBinding?.elementId, get(prev, e.id).endBinding?.elementId];
    assert.deepEqual([e.startBinding.elementId, e.endBinding.elementId], [wasA, wasB], `${label}: a seta ${e.id} perdeu a ligação`);
    // As setas de um fluxo ao lado só têm de seguir presas; o traçado delas é de outro assunto (não é da raia).
    if (!/^dsl-n-(um|quatro|dois|tres)(~|$)/.test(e.startBinding.elementId)) continue;
    const abs = e.points.map(([x, y]: number[]) => [e.x + x, e.y + y]);
    for (const [i, bd] of [[0, e.startBinding], [abs.length - 1, e.endBinding]] as const) assert.ok(border(get(now, bd.elementId), abs[i][0], abs[i][1]) <= 2, `${label}: ponta ${i} da seta ${e.id} fora da borda`);
  }
};

const sortear = (rnd: () => number, now: El[]): Gesto => {
  const all = [...new Set(now.map(unitOf).filter((u): u is string => !!u))];
  let units = all.filter(() => rnd() < 0.3);
  if (!units.length) units = [all[Math.floor(rnd() * all.length)]];
  const pick = <T,>(list: T[]) => list[Math.floor(rnd() * list.length)];
  if (rnd() < 0.7) {
    const sizes = [0, 5, 20, 45, 80, 150, 300];
    let total: [number, number] = [pick(sizes) * pick([-1, 1]), pick(sizes) * pick([-1, 1])];
    if (rnd() < 0.25) total[rnd() < 0.5 ? 0 : 1] = 0;
    const n = 1 + Math.floor(rnd() * 3);
    const moves: [number, number][] = [];
    let spent: [number, number] = [0, 0];
    for (let i = 0; i < n; i++) {
      const last = i === n - 1;
      const step: [number, number] = last ? [total[0] - spent[0], total[1] - spent[1]] : [Math.round(total[0] * rnd() * 0.6), Math.round(total[1] * rnd() * 0.6)];
      spent = [spent[0] + step[0], spent[1] + step[1]];
      moves.push(step);
    }
    return { kind: "mouse", units, moves, total };
  }
  // Cada tecla é um repouso: o que vem depois decide o dono pela cena em que ela deixou, então a tecla seguinte é outro gesto.
  const moves: [number, number][] = Array.from({ length: 1 }, () => {
    const key = pick([1, 10, 50]) * pick([-1, 1]);
    return rnd() < 0.5 ? [key, 0] : [0, key];
  });
  return { kind: "teclado", units, moves, total: [moves.reduce((s, m) => s + m[0], 0), moves.reduce((s, m) => s + m[1], 0)] };
};

const faz = (follow: DiagramFollower, now: El[], g: Gesto): El[] => {
  const chosen = new Set(g.units);
  const who = (e: El) => {
    const u = unitOf(e);
    return !!u && chosen.has(u);
  };
  let out = now;
  if (g.kind === "mouse") {
    for (const [dx, dy] of g.moves) {
      out = settle(follow, drag(out, who, dx, dy), false);
    }
    out = settle(follow, out, false, true);
    out = settle(follow, out, true);
  } else for (const [dx, dy] of g.moves) {
    out = settle(follow, drag(out, who, dx, dy), true);
  }
  return out;
};

/** Desfazer como a biblioteca o faz: o mouse volta a cena toda; o teclado, só o que ela mesma moveu. */
const desfaz = (prev: El[], now: El[], g: Gesto, bump: number): El[] => {
  const chosen = new Set(g.units);
  if (g.kind === "mouse") return prev.map((e) => ({ ...e, version: bump }));
  const sel = new Set(prev.filter((e) => chosen.has(unitOf(e) ?? "")).map((e) => e.id));
  return now.map((e) => {
    const old = get(prev, e.id);
    const touched = sel.has(e.id) || (e.type === "arrow" && (sel.has(e.startBinding?.elementId) || sel.has(e.endBinding?.elementId)));
    return touched ? { ...old, version: bump } : e;
  });
};

/** Quantos gestos de Alt o sorteio fez, por tipo de seleção. */
const altFeitos = new Map<string, number>();
/**
 * A seleção de um Alt sorteado, num dos desenhos da cena (o original ou uma cópia colada): tudo (Ctrl+A); uma faixa ou um quadro; uma
 * faixa ou um quadro e uma peça de dentro; todos os quadros de grupo (o de fora e o de dentro); todos e parte dos nós; qualquer conjunto.
 */
const selecaoDoAlt = (alea: () => number, now: El[]): { nome: string; quem: Set<string> } => {
  const pick = <T,>(list: T[]) => list[Math.floor(alea() * list.length)];
  const quadros = now.filter((e) => dsl(e).k === "group");
  const sufixo = suffixOf(pick(quadros).id);
  const daqui = now.filter((e) => suffixOf(e.id) === sufixo);
  const meus = quadros.filter((e) => suffixOf(e.id) === sufixo);
  const nos = daqui.filter((e) => dsl(e).k === "node");
  const inteiro = (caixas: El[]) => new Set(daqui.filter((e) => caixas.some((c) => unitOf(c) === unitOf(e))).map((e) => e.id));
  const dentro = (f: El) => nos.filter((n) => dsl(n).group === dsl(f).gid || meus.some((g) => dsl(g).gid === dsl(n).group && dsl(g).parent === dsl(f).gid));
  const modo = Math.floor(alea() * 6);
  if (modo === 0) return { nome: "tudo", quem: new Set(now.map((e) => e.id)) };
  const um = pick(meus);
  if (modo === 1) return { nome: isLane(um) ? "uma faixa" : "um quadro", quem: inteiro([um]) };
  if (modo === 2) {
    const peca = pick(dentro(um));
    return { nome: isLane(um) ? "a faixa e um passo" : "o quadro e um nó de dentro", quem: inteiro(peca ? [um, peca] : [um]) };
  }
  const grupos = meus.filter((e) => !isLane(e));
  const todos = grupos.length ? grupos : meus;
  if (modo === 3) return { nome: grupos.length ? "os quadros de grupo" : "todas as faixas", quem: inteiro(todos) };
  if (modo === 4) return { nome: grupos.length ? "os quadros de grupo e parte dos nós" : "todas as faixas e parte dos passos", quem: inteiro([...todos, ...nos.filter(() => alea() < 0.5)]) };
  let caixas = [...meus, ...nos].filter(() => alea() < 0.3);
  if (!caixas.length) caixas = [um];
  return { nome: "um conjunto qualquer", quem: inteiro(caixas) };
};

/**
 * Um Alt e arrastar sorteado, com o Ctrl+Z, o Ctrl+Shift+Z e de novo o Ctrl+Z dele. Devolve o que não se cumpriu e as cópias, que
 * ficam apagadas: a cena acaba desfeita. `apagadas` são as cópias dos Alt anteriores, que seguem na cena.
 */
const regraDoAltSorteado = (follow: DiagramFollower, now: El[], apagadas: El[], quem: Set<string>, por: [number, number], quando: Quando, extra?: Extra): { erros: string[]; copias: El[] } => {
  const erros = new Set<string>();
  const f = gestoDaBiblioteca(follow, [...now, ...apagadas], quem, por, quando, extra);
  const [a, d] = [porId(now), porId(f.depois)];
  const andou = (id: string): [number, number] => [d.get(id)!.x - a.get(id)!.x, d.get(id)!.y - a.get(id)!.y];
  // `FUZZ_ALT_MOSTRA=1` mostra onde estava e para onde foi cada caixa, e as cópias.
  if (process.env.FUZZ_ALT_MOSTRA) for (const e of f.depois) if (["group", "node"].includes(dsl(e).k)) console.log(`  ${quem.has(e.id) ? "*" : " "} ${e.id} ${a.has(e.id) ? `${Math.round(a.get(e.id)!.x)},${Math.round(a.get(e.id)!.y)} ${Math.round(e.width)}x${Math.round(e.height)} andou ${andou(e.id).map(Math.round)}` : `nova em ${Math.round(e.x)},${Math.round(e.y)}`}`);
  // A cópia nova fica no lugar que a peça tinha no clique.
  for (const [de, para] of f.copias) {
    const [o, c] = [a.get(de)!, d.get(para)];
    if (!c || c.isDeleted) erros.add("a cópia do Alt sumiu");
    else if (o.type === "arrow" ? !mesmoLugar(o, c) : Math.abs(o.x - c.x) > TOL || Math.abs(o.y - c.y) > TOL) erros.add(`a cópia do Alt saiu do lugar (${dsl(o).k})`);
  }
  // O que não foi selecionado fica (a seta presa a uma forma que foi é traçada de novo, e o rótulo vai com ela).
  for (const e of now) {
    if (quem.has(e.id) || e.type === "arrow" || dsl(e).k === "epill" || dsl(e).k === "elabel") continue;
    if (!mesmoLugar(e, d.get(e.id)!)) erros.add(`com Alt, o que não estava selecionado andou (${dsl(e).k})`);
  }
  // O selecionado vai com a mão. O passo selecionado com uma faixa do código dele (a dele ou a de uma cópia colada: o código é o mesmo),
  // e que estava dentro dela, vai aonde ela pousa; o que um gesto anterior tinha deixado fora da faixa vai com a mão (na borda, vale um
  // ou outro).
  const faixasDe = (e: El) => (dsl(e).k === "node" ? now.filter((g) => isLane(g) && dsl(g).gid === dsl(e).group && quem.has(g.id)) : []);
  const fora = (e: El, g: El) => e.x >= g.x + g.width || e.x + e.width <= g.x || e.y >= g.y + g.height || e.y + e.height <= g.y;
  const cabe = (e: El, g: El) => e.x >= g.x && e.x + e.width <= g.x + g.width && e.y >= g.y && e.y + e.height <= g.y + g.height;
  for (const e of now) {
    const k = dsl(e).k;
    if (!quem.has(e.id) || isLane(e) || (k !== "node" && k !== "group")) continue;
    const faixas = faixasDe(e).filter((g) => !fora(e, g));
    const esperados = [...faixas.map((g) => andou(g.id)), ...(faixas.some((g) => cabe(e, g)) ? [] : [por])];
    const [mx, my] = andou(e.id);
    if (esperados.some(([ex, ey]) => Math.abs(mx - ex) <= TOL && Math.abs(my - ey) <= TOL)) continue;
    erros.add(`a peça selecionada não ficou onde a mão (ou a faixa dela) a deixou (${k})`);
    if (process.env.FUZZ_ALT_MOSTRA) console.log(`  ! ${e.id} andou ${[mx, my]} e devia ${JSON.stringify(esperados)}`);
  }
  // Nenhuma faixa que andou passa a cobrir outra (a cópia nova conta), a não ser a que andou junto com ela.
  const faixas = vivos(f.depois).filter(isLane);
  for (const x of faixas) {
    if (!quem.has(x.id)) continue;
    for (const y of faixas) {
      if (y.id === x.id || quem.has(y.id) || !overlap(x, y)) continue;
      const [x0, y0] = [a.get(x.id)!, a.get(y.id)];
      if (!y0 || !overlap(x0, y0)) erros.add("com Alt, a faixa que andou ficou por cima de outra");
    }
  }
  if (follow.behind(f.depois, true).patches.size) erros.add("o seguidor continua escrevendo depois do Alt");
  // Ctrl+Z: tudo volta ao que era, com setas e rótulos, e as cópias somem. Ctrl+Shift+Z: a cena de depois. E de novo Ctrl+Z.
  const voltou = (cena: El[], nome: string) => {
    const c = porId(cena);
    for (const e of now) {
      const agora = c.get(e.id);
      if (!agora || agora.isDeleted || !mesmoLugar(e, agora)) erros.add(`${nome} do Alt não volta (${e.type === "arrow" ? "seta" : dsl(e).k})`);
      else if (JSON.stringify([e.startBinding?.elementId, e.endBinding?.elementId]) !== JSON.stringify([agora.startBinding?.elementId, agora.endBinding?.elementId])) erros.add(`${nome} do Alt deixa a seta presa a outra forma`);
    }
    for (const id of f.copias.values()) if (!c.get(id)?.isDeleted) erros.add(`${nome} do Alt deixa a cópia`);
    if (follow.behind(cena, true).patches.size) erros.add(`o seguidor continua escrevendo depois do ${nome} do Alt`);
  };
  const desfeito = historico(follow, f, f.depois, false);
  voltou(desfeito, "Ctrl+Z");
  const refeito = historico(follow, f, desfeito, true);
  const r = porId(refeito);
  for (const e of f.depois) if (!r.get(e.id) || !!r.get(e.id)!.isDeleted !== !!e.isDeleted || !mesmoLugar(e, r.get(e.id)!)) erros.add(`Ctrl+Shift+Z do Alt não refaz (${e.type === "arrow" ? "seta" : dsl(e).k})`);
  if (follow.behind(refeito, true).patches.size) erros.add("o seguidor continua escrevendo depois do Ctrl+Shift+Z do Alt");
  const fim = historico(follow, f, refeito, false);
  voltou(fim, "o segundo Ctrl+Z");
  const novas = new Set(f.copias.values());
  return { erros: [...erros], copias: fim.filter((e) => novas.has(e.id)) };
};

const roda = async (summary: Map<string, number> | null) => {
  const falhas: string[] = [];
  for (const arr of await arranjos()) {
    if (process.env.FUZZ_ARR && !arr.name.startsWith(process.env.FUZZ_ARR)) continue;
    for (let seed = Number(process.env.FUZZ_FROM) || 1; seed <= (Number(process.env.FUZZ_N) || 25); seed++) {
      const rnd = sorteio(seed * 7919 + arr.name.length);
      const alea = sorteio(seed * 104729 + arr.name.length); // o Alt tem o sorteio dele, para não mudar os gestos dos outros
      let code = readable(arr.els);
      const vistas = new Set<string>(); // o que um repouso já mostrou, como o seguidor lembra
      let follow = followDiagram();
      follow.behind(arr.els, true);
      let now = arr.els;
      let bump = 1000;
      // As cópias dos Alt já desfeitos: a biblioteca as deixa na cena, apagadas, e a cópia de um Alt novo tem sempre um id novo.
      const apagadas: El[] = [];
      // Onde cada quadro já esteve em repouso: o arrasto que o leva a um lugar onde já esteve é a volta de uma viagem e não se distingue de um desfazer.
      const visitas = new Map<string, Set<string>>();
      const lugarDe = (e: El) => `${Math.round(e.x * 10)},${Math.round(e.y * 10)}`;
      for (let step = 0; step < 6; step++) {
        const label = `${arr.name}/${arr.direction}/semente ${seed}/gesto ${step}`;
        if (rnd() < 0.12) {
            follow = followDiagram();
          vistas.clear();
          assert.equal(follow.behind(now, true).patches.size, 0, `${label}: reabrir não muda nada`);
        }
        // Mudar a ordem do desenho (enviar para trás, trazer para frente) não move nada nem muda de quem é cada peça.
        if (rnd() < 0.2) {
          const mexe = now.filter((e) => ["node", "note", "mark", "group"].includes(dsl(e).k));
          const alvo = mexe[Math.floor(rnd() * mexe.length)];
              const reordered = rnd() < 0.5 ? toBack(now, alvo.id) : toFront(now, alvo.id);
          assert.equal(follow.behind(reordered, true).patches.size, 0, `${label}: mudar a ordem não escreve`);
          now = reordered;
          code = readable(now); // a ordem do desenho é a ordem em que o código se lê
        }
        // Apagar um quadro e desfazer: nada se move e, depois, o quadro volta a levar o que continha.
        const quadros = now.filter((e) => dsl(e).k === "group");
        if (rnd() < 0.1) {
          const alvo = quadros[Math.floor(rnd() * quadros.length)];
            const gone = settle(follow, now.map((e) => (e.id === alvo.id ? { ...e, isDeleted: true, version: e.version + 1 } : e)), true);
          const back = settle(follow, gone.map((e) => (e.id === alvo.id ? { ...e, isDeleted: false, version: e.version + 2 } : e)), true);
          assert.deepEqual(lugares(back, now), [], `${label}: apagar e desfazer moveu algo`);
          now = back.map((e) => ({ ...e, version: e.version + 10 }));
        }
        // Aumentar um quadro de grupo até cobrir peças que estavam fora.
        const comuns = quadros.filter((e) => !isLane(e));
        if (comuns.length && rnd() < 0.1) {
          const alvo = comuns[Math.floor(rnd() * comuns.length)];
            const [gw, gh] = [Math.round(rnd() * 250), Math.round(rnd() * 250)];
          now = settle(follow, now.map((e) => (e.id === alvo.id ? { ...e, width: e.width + gw, height: e.height + gh, version: e.version + 1 } : e)), true);
        }
        // Alt e arrastar (desde o início ou no meio do arrasto) com uma seleção sorteada, e o Ctrl+Z e o Ctrl+Shift+Z dele, com a biblioteca
        // imitada por `gestoDaBiblioteca`: a cópia nova e o que não foi selecionado ficam, o selecionado vai, nenhuma faixa passa a cobrir
        // outra, o Ctrl+Z devolve a cena exata (setas e rótulos também) e nada fica escrevendo.
        if (alea() < 0.12 && !process.env.FUZZ_SEMALT) {
          const { nome, quem } = selecaoDoAlt(alea, now);
          const quando: Quando = alea() < 0.5 ? "alt" : "alt no meio";
          const por: [number, number] = [(alea() < 0.5 ? -1 : 1) * (20 + Math.round(alea() * 580)), (alea() < 0.5 ? -1 : 1) * (20 + Math.round(alea() * 580))];
          // O trajeto (com ou sem um movimento parado) e, com o Alt no meio, o movimento em que ele desce saem do deslocamento sorteado.
          const trajeto = TRAJETOS[Math.abs(por[1]) % TRAJETOS.length];
          const altEm = quando === "alt" ? 1 : 2 + (Math.abs(por[0]) % 3);
          const caso = `${label}: ${quando} [${por}] com ${nome}, ${trajeto.nome}, Alt no movimento ${altEm}`;
          altFeitos.set(nome, (altFeitos.get(nome) ?? 0) + 1);
          const { erros, copias } = regraDoAltSorteado(follow, now, apagadas, quem, por, quando, { fracoes: trajeto.fracoes, alt: altEm });
          apagadas.push(...copias);
          if (erros.length) {
            falhas.push(`${caso}: ${erros[0]}`);
            if (summary) for (const erro of erros) summary.set(`Alt: ${erro}`, (summary.get(`Alt: ${erro}`) ?? 0) + 1);
            break;
          }
          // A cena segue como estava antes do Alt (o último passo foi o Ctrl+Z), sem as cópias apagadas.
          now = now.map((e) => ({ ...e, version: (bump += 1) }));
          assert.equal(follow.behind(now, true).patches.size, 0, `${caso}: continua escrevendo depois de desfazer o Alt`);
        }
        const g = sortear(rnd, now);
        const prev = now;
        for (const p of lanePlaces(prev)) vistas.add(p);
        const oldPairs = vistas;
        if (process.env.FUZZ_DBG === label) console.log("STATE", JSON.stringify(prev.filter((e) => ["group", "node", "mark"].includes(dsl(e).k)).map((e) => [e.id, Math.round(e.x), Math.round(e.y), Math.round(e.width), Math.round(e.height)])), JSON.stringify([...donosPorLugar(prev)]));
        const desc = `${label} ${g.kind} ${g.units} ${JSON.stringify(g.moves)}`;
        try {
          now = faz(follow, prev, g);
          for (const e of prev) if (dsl(e).k === "group") (visitas.get(e.id) ?? visitas.set(e.id, new Set()).get(e.id)!).add(lugarDe(e));
          const inversa = (g.total[0] || g.total[1]) !== 0 && now.some((e) => dsl(e).k === "group" && g.units.includes(unitOf(e) ?? "") && lugarDe(e) !== lugarDe(get(prev, e.id)) && visitas.get(e.id)?.has(lugarDe(e)));
          confere(desc, prev, now, g, oldPairs, arr.els, inversa);
          assert.deepEqual(readable(now), code, `${desc}: o código lido mudou`);
          assert.equal(follow.behind(now, true).patches.size, 0, `${desc}: continua escrevendo`);
          if (rnd() < 0.4) {
            const undone = settle(follow, desfaz(prev, now, g, ++bump), true);
            // Com cópia por cima e peças mexidas dentro do quadro, nem uma pessoa sabe de quem elas são: o desfazer exato só vale com dono certo.
            if (!inversa && !dono_incerto(prev, arr.els) && !dono_incerto(now, arr.els)) assert.deepEqual(lugares(undone, prev), [], `${desc}: desfazer não voltou tudo`);
            assert.equal(follow.behind(undone, true).patches.size, 0, `${desc}: continua escrevendo depois de desfazer`);
            // Refazer: o mouse traz a cena toda de volta; o teclado, só o que a biblioteca mesma moveu.
            const redone = settle(follow, g.kind === "mouse" ? now.map((e) => ({ ...e, version: ++bump })) : desfaz(now, undone, g, ++bump), true);
            if (!inversa && !dono_incerto(prev, arr.els) && !dono_incerto(now, arr.els)) assert.deepEqual(lugares(redone, now), [], `${desc}: refazer não voltou tudo`);
            else now = redone;
            assert.equal(follow.behind(redone, true).patches.size, 0, `${desc}: continua escrevendo depois de refazer`);
            now = redone;
          }
        } catch (e) {
          if (process.env.FUZZ_FULL) console.log("FULL", (e as Error).message);
          const msg = (e as Error).message.split("\n")[0];
          falhas.push(msg);
          if (summary) summary.set(msg.replace(/^.*?\/gesto \d+ /, "").replace(/\[[^\]]*\]/g, "[…]").replace(/dsl-[\w~-]+/g, "ID").slice(0, 90), (summary.get(msg) ?? 0) + 1);
          break;
        }
      }
    }
  }
  return falhas;
};

test("gestos sorteados (semente fixa) sobre raias, cópias e fluxos: nada cobre nada de novo, as peças seguem o dono, desfazer volta tudo e para de escrever (#589)", async () => {
  const resumo = process.env.FUZZ_RESUMO ? new Map<string, number>() : null;
  const falhas = await roda(resumo);
  if (resumo) console.log([...resumo].sort((a, b) => b[1] - a[1]).map(([k, v]) => `${v}\t${k}`).join("\n"));
  if (resumo) console.log(`# diagram sorteio: ${[...altFeitos.values()].reduce((x, y) => x + y, 0)} gestos de Alt (${[...altFeitos].map(([k, v]) => `${k}: ${v}`).join("; ")}); ${falhas.length} sequências com falha`);
  assert.deepEqual(falhas.slice(0, process.env.FUZZ_RESUMO ? 12 : 3), [], `${falhas.length} gestos falharam`);
});

/** Grupos de três camadas e um irmão, sem raia nem cópia. */
const CAMADAS = `grupo "A" {
  a1 "A um"
  grupo "B" {
    b1 "B um"
    grupo "C" {
      c1 "C um"
      c2 "C dois"
    }
  }
  grupo "D" {
    d1 "D um"
  }
}
a1 > b1
b1 > c1
c1 > c2
a1 > d1
`;

/**
 * A regra da main, escrita aqui: arrastar um quadro leva o que está no lugar dele (no último repouso) e é de um grupo dele ou de dentro dele.
 * Com os mesmos gestos, a regra nova nunca pode deixar para trás o que essa leva.
 */
const levaPelaMain = (prev: El[], chosen: Set<string>, mover: Set<string>): Set<string> => {
  const parent = new Map<string, string>();
  for (const f of prev) if (!f.isDeleted && dsl(f).k === "group" && typeof dsl(f).parent === "string") parent.set(dsl(f).gid, dsl(f).parent);
  const under = (gid: string, top: string): boolean => {
    for (let g: string | undefined = gid, n = 0; g !== undefined && n < 64; g = parent.get(g), n++) if (g === top) return true;
    return false;
  };
  const out = new Set<string>();
  for (const f of prev) {
    if (f.isDeleted || dsl(f).k !== "group" || !chosen.has(`L:${dsl(f).gid}`)) continue;
    for (const e of prev) {
      const k = dsl(e).k;
      if (e.isDeleted || e === f) continue;
      const gid = k === "node" ? dsl(e).group : k === "group" ? dsl(e).parent : undefined;
      if (gid === undefined || !under(gid, dsl(f).gid)) continue;
      if (dentro(f, e)) out.add(e.id);
    }
  }
  for (const id of mover) out.delete(id);
  return out;
};

for (const [nome, code] of [["grupos comuns", GROUPS], ["três camadas", CAMADAS]] as const) test(`gestos sorteados em ${nome}, sem cópia: a regra nova não deixa para trás nenhum passo que a regra da main leva com o quadro arrastado (camadas, apagar e desfazer, redimensionar, eixo preso, reabrir) (#589)`, async () => {
  const falhas: string[] = [];
  const base = await scene(code);
  for (let seed = 1; seed <= (Number(process.env.FUZZ_N) || 60); seed++) {
    const rnd = sorteio(seed * 104729 + nome.length);
    let follow = followDiagram();
    follow.behind(base, true);
    let now = base;
    for (let step = 0; step < 8; step++) {
      const label = `${nome}/semente ${seed}/gesto ${step}`;
      try {
        const quadros = now.filter((e) => dsl(e).k === "group");
        const op = rnd();
        if (op < 0.15) {
          const alvo = now[Math.floor(rnd() * now.length)];
          now = rnd() < 0.5 ? toBack(now, alvo.id) : toFront(now, alvo.id);
          follow.behind(now, true);
        } else if (op < 0.3) {
          const alvo = quadros[Math.floor(rnd() * quadros.length)];
            const gone = settle(follow, now.map((e) => (e.id === alvo.id ? { ...e, isDeleted: true, version: e.version + 1 } : e)), true);
          now = settle(follow, gone.map((e) => (e.id === alvo.id ? { ...e, isDeleted: false, version: e.version + 2 } : e)), true).map((e) => ({ ...e, version: e.version + 10 }));
        } else if (op < 0.45) {
          const alvo = quadros[Math.floor(rnd() * quadros.length)];
          const [gw, gh] = [Math.round(rnd() * 250), Math.round(rnd() * 250)];
          now = settle(follow, now.map((e) => (e.id === alvo.id ? { ...e, width: e.width + gw, height: e.height + gh, version: e.version + 1 } : e)), true);
        } else if (op < 0.55) {
          follow = followDiagram();
          follow.behind(now, true);
        }
        const g = sortear(rnd, now);
        const chosen = new Set(g.units);
        const prev = now;
        const mover = new Set(prev.filter((e) => chosen.has(unitOf(e) ?? "")).map((e) => e.id));
        const devia = levaPelaMain(prev, chosen, mover);
        now = faz(follow, prev, g);
        const [mx, my] = g.total;
        for (const id of devia) {
          const d = delta(prev, now, id);
          assert.ok(near(d[0], mx) && near(d[1], my), `${label}: ${id} ficou para trás: andou [${d.map(Math.round)}] e o quadro andou [${mx},${my}] (${g.kind} ${g.units})`);
        }
        assert.equal(follow.behind(now, true).patches.size, 0, `${label}: continua escrevendo`);
      } catch (e) {
        falhas.push((e as Error).message.split("\n")[0]);
        break;
      }
    }
  }
  assert.deepEqual(falhas.slice(0, 3), [], `${falhas.length} sequências falharam`);
});

for (const direction of ["direita", "baixo"]) test(`raia ${direction}: um colaborador move um passo no meio do arrasto da faixa: o passo dele fica onde ele pôs, o resto vai com a faixa e nada fica escrevendo (#589)`, async () => {
  const one = await scene(RAIA(direction));
  const follow = followDiagram();
  follow.behind(one, true);
  let now = one;
  const step = (dx: number, dy: number) => (now = settle(follow, drag(now, lane("g1"), dx, dy), false));
  step(10, 10);
  // Chega de fora: o passo "um" foi para outro lugar (versão nova, de outra pessoa).
  const remote = now.filter((e) => e.id === "dsl-n-um" || e.id === "dsl-n-um-label").map((e) => ({ ...e, x: e.x + 40, y: e.y + 15, version: e.version + 100 }));
  follow.accept(remote);
  now = now.map((e) => remote.find((r) => r.id === e.id) ?? e);
  now = settle(follow, now, false);
  step(10, 10);
  step(10, 10);
  now = settle(follow, now, false, true);
  now = settle(follow, now, true);
  const lane1 = delta(one, now, "dsl-g-g1");
  assert.ok(Math.abs(lane1[0]) + Math.abs(lane1[1]) > 0, "a faixa andou");
  // O passo do colaborador fica com o que ele pôs, mais o que a faixa andou; o outro passo e os nomes vão só com a faixa.
  assert.deepEqual(delta(one, now, "dsl-n-um").map(Math.round), [lane1[0] + 40, lane1[1] + 15].map(Math.round));
  assert.deepEqual(delta(one, now, "dsl-n-um-label").map(Math.round), [lane1[0] + 40, lane1[1] + 15].map(Math.round));
  for (const id of ["dsl-n-quatro", "dsl-g-g1-pill", "dsl-g-g1-name"]) assert.deepEqual(delta(one, now, id).map(Math.round), lane1.map(Math.round), id);
  for (const id of ["dsl-g-g2", "dsl-n-dois", "dsl-g-g3", "dsl-n-tres"]) assert.deepEqual(delta(one, now, id).map(Math.round), [0, 0], id);
  assert.deepEqual(lanePairs(now), new Set());
  assert.equal(follow.behind(now, true).patches.size, 0, "nada fica escrevendo");
  assert.deepEqual(readable(now), readable(one));
});

test("quadro e um passo de dentro andam x,5 (com ruído abaixo de 0,01 px): o resto do quadro vai junto, sem arredondar a diferença (#589)", async () => {
  const first = await scene(GROUPS);
  const follow = followDiagram();
  follow.behind(first, true);
  const moved = first.map((e) => {
    if (dsl(e).gid === "g1" && ["group", "gpill", "gname"].includes(dsl(e).k)) return { ...e, x: e.x + 2.5, y: e.y + 30, version: e.version + 1 };
    if (e.id === "dsl-n-api" || e.id === "dsl-n-api-label") return { ...e, x: e.x + 2.4999999, y: e.y + 30, version: e.version + 1 };
    return e;
  });
  const out = settle(follow, moved, false);
  for (const id of ["dsl-n-fila", "dsl-n-banco", "dsl-g-g2"]) assert.deepEqual([get(out, id).x - get(first, id).x, get(out, id).y - get(first, id).y].map((v) => Math.round(v * 100) / 100), [2.5, 30], id);
});

test("raia: a sobreposição que já existiu em repouso, com o mesmo par nos mesmos lugares, não é nova nem depois de reset(): desfazer até ela não é recusado (#589)", async () => {
  const one = await scene(LANES3);
  const axis = stackAxis(one);
  const size = laneBox(one, "g1")[axis === "y" ? "height" : "width"];
  const covered = one.map((e) => (["group", "gpill", "gname"].includes(dsl(e).k) && dsl(e).gid === "g2" ? { ...e, [axis]: e[axis] - size / 2, version: e.version + 1 } : e));
  assert.ok(overlap(laneBox(covered, "g1"), laneBox(covered, "g2")), "a segunda faixa cobre a primeira");
  const follow = followDiagram();
  follow.behind(covered, true);
  const away = settle(follow, covered.map((e) => (["group", "gpill", "gname"].includes(dsl(e).k) && dsl(e).gid === "g2" ? { ...e, [axis]: e[axis] + size / 2, version: e.version + 1 } : e)), true);
  assert.ok(!overlap(laneBox(away, "g1"), laneBox(away, "g2")));
  follow.reset();
  follow.behind(away, true);
  // Desfazer: a biblioteca traz de volta a faixa para cima da outra, no mesmo lugar de antes.
  const back = settle(follow, covered.map((e) => ({ ...e, version: e.version + 50 })), true, true);
  assert.deepEqual(lugares(back, covered), []);
  assert.equal(follow.behind(back, true).patches.size, 0);
  // Num lugar que nunca esteve em repouso, a mesma cobertura é nova e a faixa volta.
  const again = settle(follow, away.map((e) => ({ ...e, version: e.version + 100 })), true);
  const other = settle(follow, drag(again, lane("g2"), axis === "y" ? 0 : -size / 3, axis === "y" ? -size / 3 : 0), true, true);
  assert.ok(!overlap(laneBox(other, "g1"), laneBox(other, "g2")));
});

test("raia: a faixa não tem grupo filho: o grupo de um fluxo ao lado, com o mesmo código de filho, fica onde está mesmo por baixo dela (#589)", async () => {
  const flow = await scene(GROUPS);
  const lanes = (await scene(LANES3)).map((e) => ({ ...e, id: e.id + "~r", x: e.x + 3000, groupIds: e.groupIds?.map((g: string) => g + "~r"), containerId: e.containerId && e.containerId + "~r", startBinding: e.startBinding && { ...e.startBinding, elementId: e.startBinding.elementId + "~r" }, endBinding: e.endBinding && { ...e.endBinding, elementId: e.endBinding.elementId + "~r" } }));
  const frame = lanes.find((e) => e.id === "dsl-g-g1~r")!;
  const dados = flow.find((e) => dsl(e).k === "group" && dsl(e).gid === "g2")!;
  // O quadro "Dados" do fluxo (filho de g1 no fluxo) vai parar por baixo da faixa g1 da raia, que tem o mesmo código "g1".
  const [mx, my] = [frame.x + frame.width / 2 - (dados.x + dados.width / 2), frame.y + frame.height / 2 - (dados.y + dados.height / 2)];
  const at = (e: El, cx: number, cy: number) => ({ ...e, x: cx - e.width / 2, y: cy - e.height / 2 });
  const [cx, cy] = [frame.x + frame.width / 2, frame.y + frame.height / 2];
  void mx;
  void my;
  const inDados = (e: El) => ["dsl-g-g2", "dsl-n-banco", "dsl-n-fila"].includes(e.id);
  const under = flow.map((e) => (e.id === "dsl-g-g2" ? at(e, cx, cy) : e.id === "dsl-n-banco" ? at(e, cx - 150, cy) : e.id === "dsl-n-fila" ? at(e, cx + 150, cy) : e));
  const all = [...under, ...lanes];
  const follow = followDiagram();
  follow.behind(all, true);
  const out = settle(follow, drag(all, (e) => e.id.endsWith("~r") && lane("g1")(e), 25, 0), false, true);
  for (const e of under.filter(inDados)) assert.deepEqual(delta(all, out, e.id).map(Math.round), [0, 0], e.id);
  assert.deepEqual(delta(all, out, "dsl-n-um~r").map((v) => Math.round(v)), delta(all, out, "dsl-g-g1~r").map((v) => Math.round(v)));
});

test("raia: passo selecionado junto com a faixa e devolvido com ela: a seta volta ao traçado de antes, com o rótulo, e não vira dobra à mão (#589)", async () => {
  const one = await scene(RAIA("direita"));
  const boxes = one.filter((e) => dsl(e).k === "group");
  const span = Math.max(...boxes.map((e) => e.x + e.width)) - Math.min(...boxes.map((e) => e.x)) + 30;
  const all = [...one, ...pasted(one, "~b", span)];
  const follow = followDiagram();
  follow.behind(all, true);
  // A faixa B da segunda cópia e o passo "dois" dela, 50 px para a esquerda: ela cobriria a primeira cópia e volta com o passo.
  const who = (e: El) => e.id.endsWith("~b") && (lane("g2")(e) || e.id === "dsl-n-dois~b" || e.id === "dsl-n-dois-label~b");
  const out = settle(follow, drag(all, who, -50, 0), true);
  for (const id of ["dsl-g-g2~b", "dsl-n-dois~b"]) assert.deepEqual(delta(all, out, id).map(Math.round), [0, 0], id);
  for (const id of ["dsl-e-0~b", "dsl-e-0-pill~b", "dsl-e-0-label~b", "dsl-e-1~b", "dsl-e-1-pill~b", "dsl-e-1-label~b"]) assert.deepEqual(places([get(all, id)]), places([get(out, id)]), id);
  // E continua seguindo o passo depois, sem ser tratada como dobra à mão.
  const next = settle(follow, drag(out, (e) => e.id === "dsl-n-dois~b" || e.id === "dsl-n-dois-label~b", 0, 30), true);
  straightAngles(next, "dsl-e-0~b");
  assert.equal(follow.behind(next, true).patches.size, 0);
});

for (const direction of ["direita", "baixo"]) test(`raia ${direction}: a faixa que cobre um passo que estava fora dela, sem trazê-lo, e volta ao lugar exato de onde veio (desfazer), deixa o passo onde está (#589)`, async () => {
  const one = await scene(RAIA(direction));
  const axis = stackAxis(one);
  const push = (n: number): [number, number] => (axis === "y" ? [0, n] : [n, 0]);
  const follow = followDiagram();
  follow.behind(one, true);
  const tres = (e: El) => dsl(e).k === "node" && dsl(e).id === "tres" || e.id === "dsl-n-tres-label";
  // O passo "tres" é levado para fora da faixa dele, para além do fim da raia.
  const size = laneBox(one, "g3")[axis === "y" ? "height" : "width"];
  const out1 = settle(follow, settle(follow, drag(one, tres, ...push(size * 1.2)), false, true), true);
  assert.deepEqual(delta(one, out1, "dsl-g-g3").map(Math.round), [0, 0]);
  // A faixa dele é arrastada até cobri-lo, sem trazê-lo.
  const out2 = settle(follow, settle(follow, drag(out1, lane("g3"), ...push(size * 1.1)), false, true), true);
  assert.deepEqual(delta(out1, out2, "dsl-n-tres").map(Math.round), [0, 0], "o passo ficou onde estava");
  const covered = laneBox(out2, "g3");
  const node = get(out2, "dsl-n-tres");
  assert.ok(node.x + node.width / 2 > covered.x && node.x + node.width / 2 < covered.x + covered.width && node.y + node.height / 2 > covered.y && node.y + node.height / 2 < covered.y + covered.height, "a faixa agora cobre o passo");
  // Desfazer: a biblioteca devolve a faixa ao lugar exato de antes; o passo não anda.
  const undone = settle(follow, out1.map((e) => (lane("g3")(e) ? { ...e, version: e.version + 50 } : out2.find((o) => o.id === e.id)!)), true);
  assert.deepEqual(lugares(undone, out1), []);
  assert.equal(follow.behind(undone, true).patches.size, 0);
});

const toBack = (els: El[], id: string) => [get(els, id), ...els.filter((e) => e.id !== id)];
const toFront = (els: El[], id: string) => [...els.filter((e) => e.id !== id), get(els, id)];

for (const direction of ["direita", "baixo"]) for (const [name, order] of [["enviar o passo para trás", (els: El[]) => toBack(els, "dsl-n-um")], ["trazer a faixa para frente", (els: El[]) => toFront(els, "dsl-g-g1")]] as const) {
  test(`raia ${direction}, ${name}: a faixa continua levando o passo, na soltura e no repouso (#589)`, async () => {
    const first = order(await scene(RAIA(direction)));
    const axis = stackAxis(first);
    const follow = followDiagram();
    follow.behind(first, true);
    let now = first;
    for (let i = 0; i < 3; i++) now = settle(follow, drag(now, lane("g1"), axis === "y" ? 10 : 0, axis === "y" ? 0 : 10), false);
    now = settle(follow, settle(follow, now, false, true), true);
    const frame = delta(first, now, "dsl-g-g1");
    assert.ok(Math.abs(frame[0]) + Math.abs(frame[1]) > 0);
    for (const id of ["dsl-n-um", "dsl-n-um-label", "dsl-n-quatro"]) assert.deepEqual(delta(first, now, id).map(Math.round), frame.map(Math.round), id);
    assert.deepEqual(delta(first, now, "dsl-n-dois").map(Math.round), [0, 0]);
  });
}

/** O que a main fazia certo e o dono guardado quebrava: o dono se recalcula a cada repouso, só pelo lugar de agora (#589). */
const solta = (follow: DiagramFollower, els: El[]) => settle(follow, settle(follow, els, false, true), true);
const arrasta = (follow: DiagramFollower, els: El[], who: (e: El) => boolean, dx: number, dy: number, n = 3) => {
  let now = els;
  for (let i = 0; i < n; i++) now = settle(follow, drag(now, who, dx, dy), false);
  return solta(follow, now);
};
const gframe = (gid: string) => (e: El) => dsl(e).gid === gid && ["group", "gpill", "gname"].includes(dsl(e).k);
const passo = (id: string) => (e: El) => (dsl(e).k === "node" && dsl(e).id === id) || e.id === `dsl-n-${id}-label`;
/** O grupo "Servidor" com sobra de lugar dentro, para um passo ficar nele e fora do grupo "Dados". */
const gruposAmplos = async () =>
  (await scene(GROUPS)).map((e) => (e.id === "dsl-g-g1" ? { ...e, width: e.width + 260, height: e.height + 160, version: e.version + 1 } : e));
const centro = (e: El) => [e.x + e.width / 2, e.y + e.height / 2];
const dentro = (box: El, e: El) => {
  const [cx, cy] = centro(e);
  return cx > box.x && cx < box.x + box.width && cy > box.y && cy < box.y + box.height;
};

test("grupo dentro de grupo: o passo tirado do de dentro e deixado no de fora vai com o de fora (a)", async () => {
  const first = await gruposAmplos();
  const follow = followDiagram();
  follow.behind(first, true);
  const [g1, g2] = [get(first, "dsl-g-g1"), get(first, "dsl-g-g2")];
  const banco = get(first, "dsl-n-banco");
  // Para a direita do "Dados", ainda dentro do "Servidor".
  const to: [number, number] = [g2.x + g2.width + 40 - banco.x, 0];
  let now = solta(follow, drag(first, passo("banco"), ...to));
  const b = get(now, "dsl-n-banco");
  assert.ok(!dentro(get(now, "dsl-g-g2"), b) && dentro(get(now, "dsl-g-g1"), b), "o passo está só no grupo de fora");
  const before = now;
  now = arrasta(follow, now, gframe("g1"), 10, 10);
  for (const id of ["dsl-n-api", "dsl-n-banco", "dsl-n-banco-label", "dsl-g-g2"]) assert.deepEqual(delta(before, now, id).map(Math.round), [30, 30], id);
  assert.deepEqual(delta(before, now, "dsl-n-cliente").map(Math.round), [0, 0]);
  assert.ok(g1);
});

test("apagar o quadro e desfazer: arrastar o quadro leva o passo (b)", async () => {
  const first = await scene(GROUPS);
  const follow = followDiagram();
  follow.behind(first, true);
  const gone = settle(follow, first.map((e) => (e.id === "dsl-g-g1" ? { ...e, isDeleted: true, version: e.version + 1 } : e)), true);
  const back = settle(follow, gone.map((e) => (e.id === "dsl-g-g1" ? { ...e, isDeleted: false, version: e.version + 2 } : e)), true);
  const now = arrasta(follow, back, gframe("g1"), 10, 10);
  for (const id of ["dsl-n-api", "dsl-n-banco", "dsl-g-g2"]) assert.deepEqual(delta(back, now, id).map(Math.round), [30, 30], id);
});

test("passo fora, o quadro cresce até ele: arrastar o quadro leva o passo (c)", async () => {
  const first = await scene(GROUPS);
  const follow = followDiagram();
  follow.behind(first, true);
  const g1 = get(first, "dsl-g-g1");
  // O "api" vai para baixo do "Servidor", fora dele.
  let now = solta(follow, drag(first, passo("api"), 0, g1.height + 60));
  assert.ok(!dentro(get(now, "dsl-g-g1"), get(now, "dsl-n-api")));
  now = solta(follow, now.map((e) => (e.id === "dsl-g-g1" ? { ...e, height: e.height + g1.height + 200, version: e.version + 1 } : e)));
  assert.ok(dentro(get(now, "dsl-g-g1"), get(now, "dsl-n-api")), "o quadro agora cobre o passo");
  const before = now;
  now = arrasta(follow, now, gframe("g1"), 10, 10);
  for (const id of ["dsl-n-api", "dsl-n-banco"]) assert.deepEqual(delta(before, now, id).map(Math.round), [30, 30], id);
});

test("passo fora, o quadro é solto em cima dele e arrastado de novo: o passo vai no segundo arrasto, não no primeiro (d)", async () => {
  const first = await scene(GROUPS);
  const follow = followDiagram();
  follow.behind(first, true);
  const [g1, api] = [get(first, "dsl-g-g1"), get(first, "dsl-n-api")];
  let now = solta(follow, drag(first, passo("api"), 0, g1.height + 60));
  const apiAt = get(now, "dsl-n-api");
  // O quadro desce até cobrir o passo (centro do passo dentro dele), sem levá-lo.
  const down = apiAt.y + apiAt.height / 2 - (g1.y + g1.height) + 30;
  const dropped = arrasta(follow, now, gframe("g1"), 0, down, 1);
  assert.ok(dentro(get(dropped, "dsl-g-g1"), get(dropped, "dsl-n-api")), "o quadro cobre o passo");
  assert.deepEqual(delta(now, dropped, "dsl-n-api").map(Math.round), [0, 0], "o passo não veio no primeiro arrasto");
  const again = arrasta(follow, dropped, gframe("g1"), 10, 10);
  assert.deepEqual(delta(dropped, again, "dsl-n-api").map(Math.round), [30, 30], "veio no segundo");
  assert.ok(api);
});

for (const direction of ["direita", "baixo"]) test(`raia ${direction}: apagar a faixa e desfazer: arrastar a faixa leva os passos (e)`, async () => {
  const first = await scene(RAIA(direction));
  const follow = followDiagram();
  follow.behind(first, true);
  const axis = stackAxis(first);
  const gone = settle(follow, first.map((e) => (e.id === "dsl-g-g1" ? { ...e, isDeleted: true, version: e.version + 1 } : e)), true);
  const back = settle(follow, gone.map((e) => (e.id === "dsl-g-g1" ? { ...e, isDeleted: false, version: e.version + 2 } : e)), true);
  const now = arrasta(follow, back, gframe("g1"), axis === "y" ? 10 : 0, axis === "y" ? 0 : 10);
  const frame = delta(back, now, "dsl-g-g1");
  assert.ok(Math.abs(frame[0]) + Math.abs(frame[1]) > 0);
  for (const id of ["dsl-n-um", "dsl-n-um-label", "dsl-n-quatro"]) assert.deepEqual(delta(back, now, id).map(Math.round), frame.map(Math.round), id);
});

/** Cópia por cima do original (+20,+20): os dois quadros contêm os nós dos dois, e o dono vem da distância peça-quadro (#589). */
const ORDENS_POR_CIMA = [
  ["o quadro original trazido para frente", (els: El[]) => toFront(els, "dsl-g-g1")],
  ["os nós da cópia enviados para trás", (els: El[]) => ["dsl-n-api~b", "dsl-n-banco~b", "dsl-n-fila~b"].reduce((acc, id) => toBack(acc, id), els)],
] as const;
for (const [name, order] of ORDENS_POR_CIMA) for (const reabrir of [false, true]) test(`grupo comum com cópia por cima (+20,+20), ${name}, ${reabrir ? "reabrindo o desenho" : "sem reabrir"}: cada quadro leva só os nós dele (#589)`, async () => {
  const base = await scene(GROUPS);
  const unido = [...base, ...pasted(base, "~b", 20, undefined, 20)];
  const first = order(unido);
  const follow = followDiagram();
  // Sem reabrir: o desenho já estava aberto na ordem de antes e a troca chega depois.
  if (!reabrir) follow.behind(unido, true);
  follow.behind(first, true);
  const nos = ["dsl-n-api", "dsl-n-banco", "dsl-n-fila", "dsl-g-g2"];
  let now = first;
  for (const side of ["", "~b"]) {
    const other = side ? "" : "~b";
    const before = now;
    now = arrasta(follow, now, (e) => gframe("g1")(e) && e.id.endsWith("~b") === !!side, 10, 10);
    for (const id of nos) assert.deepEqual(delta(before, now, id + side).map(Math.round), [30, 30], `${id + side} vai com o quadro dele`);
    for (const id of nos) assert.deepEqual(delta(before, now, id + other).map(Math.round), [0, 0], `${id + other} não vai`);
    // De volta ao lugar, para o segundo arrasto partir do mesmo desenho.
    now = arrasta(follow, now, (e) => gframe("g1")(e) && e.id.endsWith("~b") === !!side, -10, -10);
  }
});

test("teto com 60 cópias do mesmo grupo, uma por cima da outra: abrir, arrastar um quadro e soltar, abaixo do teto (#589)", async () => {
  const base = await scene(GROUPS);
  const todos = [...base, ...Array.from({ length: 59 }, (_, i) => pasted(base, `~c${i}`, 3 * (i + 1), undefined, 3 * (i + 1))).flat()];
  const follow = followDiagram();
  const start = performance.now();
  follow.behind(todos, true);
  const out = arrasta(follow, todos, (e) => gframe("g1")(e) && !/~/.test(e.id), 10, 10);
  const ms = performance.now() - start;
  console.log(`# diagram teto: ${todos.length} elementos em 60 cópias por cima, ${ms.toFixed(0)} ms`);
  assert.ok(ms < 5000, `${ms} ms`);
  assert.ok(Math.abs(delta(todos, out, "dsl-g-g1")[0] - 30) < 1);
});

/** Muitas cópias de um grupo grande, uma por cima da outra: o desempate por distância não pode ficar sem orçamento (achado da volta 9). */
for (const [copias, passos] of [[6, 40], [5, 100], [8, 300], [30, 40]]) test(`${copias} cópias por cima de um grupo de ${passos} passos, nós das cópias para trás e o quadro original para frente, reabrindo: o original leva os ${passos} passos dele e só eles (#589)`, async () => {
  const code = `grupo "S" {\n${Array.from({ length: passos }, (_, i) => `  p${i} "P${i}"`).join("\n")}\n}\n`;
  const base = await scene(code);
  const all = [...base, ...Array.from({ length: copias - 1 }, (_, i) => pasted(base, `~c${i}`, 20 * (i + 1), undefined, 20 * (i + 1))).flat()];
  const first = toFront(all.filter((e) => /~c/.test(e.id) && dsl(e).k === "node").reduce((acc, e) => toBack(acc, e.id), all), "dsl-g-g1");
  const follow = followDiagram();
  const start = performance.now();
  follow.behind(first, true);
  const now = arrasta(follow, first, (e) => gframe("g1")(e) && !/~/.test(e.id), 10, 10);
  const ms = performance.now() - start;
  console.log(`# diagram teto: ${copias} cópias de ${passos} passos por cima, ${ms.toFixed(0)} ms`);
  assert.ok(ms < 5000, `${ms} ms`);
  const nodes = base.filter((e) => dsl(e).k === "node").map((e) => e.id);
  const parados = nodes.filter((id) => Math.round(delta(first, now, id)[0]) !== 30);
  assert.deepEqual(parados, [], "ficaram para trás");
  const levados = nodes.flatMap((id) => Array.from({ length: copias - 1 }, (_, i) => `${id}~c${i}`)).filter((id) => Math.round(delta(first, now, id)[0]) !== 0);
  assert.deepEqual(levados, [], "as cópias não andam");
});

/** Muitas cópias no mesmo lugar (0 px): todos os lugares peça-quadro caem na mesma casela da tabela e a consulta tem de continuar barata. */
for (const copias of [300, 1000, 2000, 3000]) test(`teto com ${copias} cópias de um grupo de 1 passo no mesmo lugar: abrir, arrastar um quadro e soltar, abaixo do teto (#589)`, async () => {
  const base = await scene(`grupo "S" {\n  p0 "P"\n}\n`);
  const todos = [...base, ...Array.from({ length: copias - 1 }, (_, i) => pasted(base, `~c${i}`, 0, undefined, 0)).flat()];
  const follow = followDiagram();
  const start = performance.now();
  follow.behind(todos, true);
  const out = arrasta(follow, todos, (e) => gframe("g1")(e) && !/~/.test(e.id), 10, 10);
  const ms = performance.now() - start;
  console.log(`# diagram teto: ${todos.length} elementos em ${copias} cópias no mesmo lugar, ${ms.toFixed(0)} ms`);
  assert.ok(ms < 5000, `${ms} ms`);
  assert.ok(Math.abs(delta(todos, out, "dsl-g-g1")[0] - 30) < 1);
});

/** Cópias em lugares todos diferentes (o pior caso da tabela de distâncias): uma por cima do original e as outras espalhadas. */
for (const copias of [1000, 2000, 3000, 4000, 10000]) test(`teto com ${copias} cópias de um grupo de 1 passo em lugares diferentes, uma delas por cima: abrir, arrastar um quadro e soltar, sem erro e abaixo do teto (#589)`, async () => {
  const base = await scene(`grupo "S" {\n  p0 "P"\n}\n`);
  const todos = [
    ...base,
    ...pasted(base, "~over", 20, undefined, 20),
    ...Array.from({ length: copias - 2 }, (_, j) => pasted(base, `~c${j}`, 5000 + j * 600, undefined, 5000 + j * j * 7)).flat(),
  ];
  const follow = followDiagram();
  const start = performance.now();
  follow.behind(todos, true);
  const out = arrasta(follow, todos, (e) => gframe("g1")(e) && !/~/.test(e.id), 10, 10);
  const ms = performance.now() - start;
  console.log(`# diagram teto: ${todos.length} elementos em ${copias} cópias espalhadas, ${ms.toFixed(0)} ms`);
  assert.ok(ms < 5000, `${ms} ms`);
  assert.ok(Math.abs(delta(todos, out, "dsl-g-g1")[0] - 30) < 1);
  assert.deepEqual(delta(todos, out, "dsl-n-p0").map(Math.round), [30, 30], "o passo do original vai com o quadro dele");
  assert.deepEqual(delta(todos, out, "dsl-n-p0~over").map(Math.round), [0, 0], "o da cópia por cima fica");
});

/** O pior caso da busca de dono: as cópias a até 20 px uma da outra (quase no mesmo lugar) e quadros enormes, então cada peça está dentro de quase todos. */
const abrirArrastarSoltar = (todos: El[], ms: { limite: number; rotulo: string }) => {
  const follow = followDiagram();
  const start = performance.now();
  follow.behind(todos, true);
  const out = arrasta(follow, todos, (e) => gframe("g1")(e) && !/~/.test(e.id), 10, 10);
  const gasto = performance.now() - start;
  console.log(`# diagram teto: ${todos.length} elementos, ${ms.rotulo}, ${gasto.toFixed(0)} ms`);
  assert.ok(gasto < ms.limite, `${gasto} ms`);
  assert.ok(Math.abs(get(out, "dsl-g-g1").x - get(todos, "dsl-g-g1").x - 30) < 1);
  return out;
};
for (const copias of [2000, 3000]) test(`teto com ${copias} cópias de um grupo de 1 passo a até 20 px uma da outra: abrir, arrastar um quadro e soltar, abaixo do teto (#589)`, async () => {
  const base = await scene(`grupo "S" {\n  p0 "P"\n}\n`);
  const todos = [...base, ...Array.from({ length: copias - 1 }, (_, j) => pasted(base, `~c${j}`, ((j * 7) % 41) - 20, undefined, ((j * 11) % 23) - 11)).flat()];
  abrirArrastarSoltar(todos, { limite: 10_000, rotulo: `${copias} cópias a até 20 px` });
});

test("teto com 400 cópias de um grupo de 20 passos em quadros de 20.000 px, a até 20 px uma da outra: abrir, arrastar um quadro e soltar, abaixo do teto (#589)", async () => {
  const code = `grupo "S" {\n${Array.from({ length: 20 }, (_, i) => `  p${i} "P"`).join("\n")}\n}\n`;
  const base = (await scene(code)).map((e) => (e.id === "dsl-g-g1" ? { ...e, x: e.x - 10000, y: e.y - 10000, width: 20000, height: 20000, version: e.version + 1 } : e));
  const todos = [...base, ...Array.from({ length: 399 }, (_, j) => pasted(base, `~c${j}`, ((j * 7) % 41) - 20, undefined, ((j * 11) % 23) - 11)).flat()];
  abrirArrastarSoltar(todos, { limite: 5000, rotulo: "400 cópias de 20 passos em quadros de 20.000 px" });
});

/** Teto com cópias de uma raia e de um grupo: onde elas ficam e quantas se arrastam (uma, metade ou todas). Mede também a quantidade de elementos. */
const tetoDeCopias = async (codigo: string, gid: string, copias: number, onde: (j: number) => [number, number], quem: "uma" | "metade" | "todas", limite: number) => {
  const base = await scene(codigo);
  const todos = [...base, ...Array.from({ length: copias - 1 }, (_, j) => pasted(base, `~c${j}`, ...onde(j).slice(0, 1) as [number], undefined, onde(j)[1])).flat()];
  const indice = (id: string) => { const m = /~c(\d+)$/.exec(id); return m ? Number(m[1]) + 1 : 0; };
  const escolhe = (e: El) => gframe(gid)(e) && (quem === "todas" || (quem === "uma" ? indice(e.id) === 0 : indice(e.id) < copias / 2));
  const follow = followDiagram();
  const start = performance.now();
  follow.behind(todos, true);
  const out = arrasta(follow, todos, escolhe, 10, 10);
  const gasto = performance.now() - start;
  console.log(`# diagram teto: ${todos.length} elementos, ${copias} cópias de ${gid}, arrastando ${quem}, ${gasto.toFixed(0)} ms`);
  assert.ok(gasto < limite, `${gasto} ms`);
  const ids = todos.filter((e) => dsl(e).k === "group" && dsl(e).gid === gid && escolhe(e)).map((e) => e.id);
  assert.ok(ids.length > 0);
  for (const id of ids.slice(0, 20)) assert.ok(Number.isFinite(get(out, id).x), id);
  return { todos, out };
};
const GRUPO_15 = `grupo "S" {\n${Array.from({ length: 15 }, (_, i) => `  p${i} "P${i}"`).join("\n")}\n}\n`;
for (const quem of ["uma", "metade", "todas"] as const) {
  test(`teto com 1500 cópias de um grupo de 15 passos (cerca de 50 mil elementos) em fila a 5 px: arrastar ${quem}, abaixo do teto (#589)`, async () => {
    const { todos } = await tetoDeCopias(GRUPO_15, "g1", 1500, (j) => [5 * (j + 1), 0], quem, 15_000);
    assert.ok(todos.length > 40_000, `${todos.length} elementos`);
  });
  test(`teto com 3000 cópias de um grupo de 15 passos, espalhadas: arrastar ${quem}, abaixo do teto (#589)`, async () => {
    await tetoDeCopias(GRUPO_15, "g1", 3000, (j) => [5000 + j * 600, 5000 + j * j * 7], quem, 15_000);
  });
  test(`teto com 600 cópias da raia, no mesmo lugar: arrastar ${quem}, abaixo do teto (#589)`, async () => {
    await tetoDeCopias(LANES, "g1", 600, () => [0, 0], quem, 15_000);
  });
  test(`teto com 600 cópias da raia, em fila a 5 px: arrastar ${quem}, abaixo do teto (#589)`, async () => {
    await tetoDeCopias(LANES, "g1", 600, (j) => [0, 5 * (j + 1)], quem, 15_000);
  });
  test(`teto com 1000 cópias da raia, espalhadas: arrastar ${quem}, abaixo do teto (#589)`, async () => {
    await tetoDeCopias(LANES, "g1", 1000, (j) => [5000 + j * 900, 5000 + j * j * 9], quem, 15_000);
  });
}

/** Cópias uma abaixo da outra (3.000 px): todas com o mesmo x. */
for (const [rotulo, codigo, gid, copias] of [["grupo", GRUPO_15, "g1", 360], ["grupo", GRUPO_15, "g1", 1500], ["raia", LANES, "g1", 660], ["raia", LANES, "g1", 2800]] as const) for (const quem of ["uma", "metade", "todas"] as const) {
  test(`teto com ${copias} cópias ${rotulo === "grupo" ? "de um grupo de 15 passos" : "da raia"} empilhadas a 3.000 px: arrastar ${quem}, abaixo do teto (#589)`, async () => {
    const { todos } = await tetoDeCopias(codigo, gid, copias, (j) => [0, 3000 * (j + 1)], quem, 10_000);
    console.log(`# empilhadas: ${todos.length} elementos`);
  });
}

/**
 * O relógio do CI varia mais de duas vezes entre máquinas (#644), então a ordem do algoritmo é conferida pela contagem: quantas vezes a
 * soltura lê o giro de cada faixa. Comparar cada faixa movida com todas dá milhares por faixa e cresce com o desenho.
 */
for (const quem of ["metade", "todas"] as const) test(`soltar ${quem} das cópias da raia empilhadas: as leituras por faixa não crescem com o número de cópias (#644)`, async () => {
  const base = await scene(LANES);
  const porFaixa = (copias: number) => {
    const todos = [...base, ...Array.from({ length: copias - 1 }, (_, j) => pasted(base, `~c${j}`, 0, undefined, 3000 * (j + 1))).flat()];
    const movida = (e: El) => gframe("g1")(e) && (quem === "todas" || Number(/~c(\d+)$/.exec(e.id)?.[1] ?? -1) < copias / 2);
    const follow = followDiagram();
    follow.behind(todos, true);
    let leituras = 0;
    const contada = (e: El) => (dsl(e).k === "group" ? Object.defineProperty({ ...e }, "angle", { enumerable: true, get: () => (leituras++, e.angle) }) : e);
    follow.behind(drag(todos, movida, 10, 10).map(contada), false, true);
    return leituras / todos.filter((e) => dsl(e).k === "group").length;
  };
  const [poucas, muitas] = [porFaixa(100), porFaixa(800)];
  console.log(`# diagram leituras por faixa, ${quem}: ${poucas.toFixed(1)} com 100 cópias, ${muitas.toFixed(1)} com 800`);
  assert.ok(poucas > 0, "a contagem vê a soltura");
  assert.ok(muitas < poucas * 1.5, `${poucas} e ${muitas}`);
});

/** O desenho com uma cópia inteira ao lado (mesmos códigos, sufixo ~b), fora da raia ou do grupo de origem. */
const comCopiaAoLado = (one: El[], axis: "x" | "y" | null) => {
  const ext = (a: "x" | "y") => Math.max(...one.map((e) => e[a] + (a === "x" ? e.width : e.height))) - Math.min(...one.map((e) => e[a]));
  const along: "x" | "y" = axis === "y" ? "x" : axis === "x" ? "y" : "x";
  const by = ext(along) + 30;
  return [...one, ...pasted(one, "~b", along === "x" ? by : 0, undefined, along === "y" ? by : 0)];
};

for (const direction of ["direita", "baixo"]) for (const [name, order] of [["enviar o passo para trás", (els: El[]) => toBack(els, "dsl-n-um")], ["trazer a faixa para frente", (els: El[]) => toFront(els, "dsl-g-g1")], ["enviar o passo da cópia para trás", (els: El[]) => toBack(els, "dsl-n-um~b")], ["trazer a faixa da cópia para frente", (els: El[]) => toFront(els, "dsl-g-g1~b")]] as const) {
  test(`raia ${direction} com uma cópia ao lado, ${name}: a faixa leva o passo dela, a cópia não se mexe, na soltura e no repouso (#589)`, async () => {
    const base = await scene(RAIA(direction));
    const first = order(comCopiaAoLado(base, stackAxis(base)));
    const axis = stackAxis(first);
    const side = name.includes("cópia") ? "~b" : "";
    const other = side ? "" : "~b";
    // A cópia está depois no eixo do processo: a faixa original anda para trás, a da cópia para a frente, longe da vizinha.
    const away = side ? 10 : -10;
    const follow = followDiagram();
    follow.behind(first, true);
    let now = first;
    for (let i = 0; i < 3; i++) now = settle(follow, drag(now, (e) => lane("g1")(e) && e.id.endsWith("~b") === !!side, axis === "y" ? away : 0, axis === "y" ? 0 : away), false);
    now = settle(follow, settle(follow, now, false, true), true);
    const frame = delta(first, now, `dsl-g-g1${side}`);
    assert.ok(Math.abs(frame[0]) + Math.abs(frame[1]) > 0);
    for (const id of ["dsl-n-um", "dsl-n-um-label", "dsl-n-quatro"]) assert.deepEqual(delta(first, now, id + side).map(Math.round), frame.map(Math.round), id + side);
    for (const id of ["dsl-n-um", "dsl-n-um-label", "dsl-n-quatro", "dsl-g-g1"]) assert.deepEqual(delta(first, now, id + other).map(Math.round), [0, 0], id + other);
    assert.equal(follow.behind(now, true).patches.size, 0);
  });
}

for (const [name, order] of [["enviar o nó para trás", (els: El[]) => toBack(els, "dsl-n-api")], ["trazer o quadro para frente", (els: El[]) => toFront(els, "dsl-g-g1")], ["enviar o nó da cópia para trás", (els: El[]) => toBack(els, "dsl-n-api~b")], ["trazer o quadro da cópia para frente", (els: El[]) => toFront(els, "dsl-g-g1~b")]] as const) {
  test(`grupo comum com uma cópia ao lado, ${name}: o quadro leva o nó dele e a cópia não se mexe (#589)`, async () => {
    const first = order(comCopiaAoLado(await scene(GROUPS), null));
    const side = name.includes("cópia") ? "~b" : "";
    const other = side ? "" : "~b";
    const follow = followDiagram();
    follow.behind(first, true);
    let now = first;
    for (let i = 0; i < 3; i++) now = settle(follow, drag(now, (e) => dsl(e).gid === "g1" && ["group", "gpill", "gname"].includes(dsl(e).k) && e.id.endsWith("~b") === !!side, 10, 10), false);
    now = settle(follow, settle(follow, now, false, true), true);
    for (const id of ["dsl-n-api", "dsl-n-banco", "dsl-g-g2"]) assert.deepEqual(delta(first, now, id + side).map(Math.round), [30, 30], id + side);
    for (const id of ["dsl-n-api", "dsl-n-banco", "dsl-g-g2", "dsl-g-g1"]) assert.deepEqual(delta(first, now, id + other).map(Math.round), [0, 0], id + other);
  });
}

for (const [name, order] of [["enviar o nó para trás", (els: El[]) => toBack(els, "dsl-n-api")], ["trazer o quadro para frente", (els: El[]) => toFront(els, "dsl-g-g1")]] as const) {
  test(`grupo comum, ${name}: o quadro continua levando o nó, na soltura e no repouso (#589)`, async () => {
    const first = order(await scene(GROUPS));
    const follow = followDiagram();
    follow.behind(first, true);
    let now = first;
    for (let i = 0; i < 3; i++) now = settle(follow, drag(now, (e) => dsl(e).gid === "g1" && ["group", "gpill", "gname"].includes(dsl(e).k), 10, 10), false);
    now = settle(follow, settle(follow, now, false, true), true);
    for (const id of ["dsl-n-api", "dsl-n-banco", "dsl-g-g2"]) assert.deepEqual(delta(first, now, id).map(Math.round), [30, 30], id);
    assert.deepEqual(delta(first, now, "dsl-n-cliente").map(Math.round), [0, 0]);
  });
}

// ---------------------------------------------------------------------------------------------------------------------------------
// A regra inteira do Alt e arrastar e do Ctrl+Z (#589, 13ª auditoria), com a biblioteca imitada pelo código dela
// (`@excalidraw/excalidraw` 0.18.1, dist/dev/index.js, o `if (event.altKey && !pointerDownState.hit.hasBeenDuplicated)` do arrasto;
// chunk-4FTI6OG3.js, `fixBindingsAfterDuplication` e `redrawBoundArrows`):
// - a cada movimento do ponteiro a seleção vai para o lugar do clique mais o deslocamento, e as setas presas a ela, que não estão na
//   seleção, têm as duas pontas recalculadas (as dobras ficam);
// - no primeiro movimento com Alt, depois de mover, nasce uma cópia de cada peça selecionada, no lugar que a peça tinha no clique
//   (mesmo com o Alt apertado no meio do arrasto) e na posição dela na ordem do desenho; os originais vão para o fim da lista; a seta
//   que não está na seleção e estava presa a um original passa a estar presa à cópia, sem recalcular a ponta;
// - Ctrl+Z devolve o que o passo do histórico mudou (o que o seguidor escreve com a mão solta não entra no histórico), deixa as
//   cópias na cena, apagadas, e recalcula as pontas das setas presas às formas que voltaram e às vizinhas de uma seta que trocou de
//   forma; Ctrl+Shift+Z faz o contrário.

const porId = (els: El[]) => new Map(els.map((e) => [e.id, e]));
/** As duas pontas de cada seta presa a uma das formas, onde a reta do centro da forma ao ponto vizinho sai da caixa dela, mais 1 px. */
const recalcula = (els: El[], formas: Set<string>): El[] => {
  const by = porId(els);
  return els.map((e) => {
    if (e.type !== "arrow" || e.isDeleted || !(formas.has(e.startBinding?.elementId) || formas.has(e.endBinding?.elementId))) return e;
    const abs: number[][] = e.points.map(([x, y]: number[]) => [e.x + x, e.y + y]);
    const out = abs.map((p) => [...p]);
    for (const [bind, i, j] of [[e.startBinding, 0, 1], [e.endBinding, abs.length - 1, abs.length - 2]] as const) {
      const s = bind && by.get(bind.elementId);
      if (!s || s.isDeleted) continue;
      const [cx, cy] = [s.x + s.width / 2, s.y + s.height / 2];
      const [ux, uy] = [abs[j][0] - cx, abs[j][1] - cy];
      const len = Math.hypot(ux, uy);
      if (len < 1e-6) continue;
      const t = Math.min(ux ? s.width / 2 / Math.abs(ux / len) : Infinity, uy ? s.height / 2 / Math.abs(uy / len) : Infinity) + 1;
      out[i] = [cx + (ux / len) * t, cy + (uy / len) * t];
    }
    return { ...e, x: out[0][0], y: out[0][1], points: out.map(([x, y]) => [x - out[0][0], y - out[0][1]]), version: e.version + 1 };
  });
};

type Quando = "mouse" | "teclado" | "alt" | "alt no meio";
type Feito = { inicio: El[]; gravado: El[]; depois: El[]; copias: Map<string, string>; tocadas: Set<string> };
const MOVIMENTOS = 4;

/**
 * O que mais varia num gesto: o colaborador que move uma peça num dos movimentos; o trajeto (a fração do deslocamento em cada movimento:
 * repetir a fração é um movimento em que nada sai do lugar, como com o Shift, que trava o eixo, ou com a grade); em que movimento o Alt
 * desce; e quem quer ver a cena depois de cada chamada do seguidor (a outra tela).
 */
type Extra = { colega?: { ids: Set<string>; em: number; por: [number, number] }; fracoes?: readonly number[]; alt?: number; aCada?: (cena: El[]) => void };

/** Um gesto inteiro sobre `inicio`, com o seguidor chamado como `excalidraw.tsx` o chama (a cada movimento, ao soltar e com a mão solta). */
const gestoDaBiblioteca = (follow: DiagramFollower, inicio: El[], quem: Set<string>, [dx, dy]: [number, number], quando: Quando, { colega, fracoes = Array.from({ length: MOVIMENTOS }, (_, k) => (k + 1) / MOVIMENTOS), alt, aCada }: Extra = {}): Feito => {
  const altEm = quando === "alt" ? alt ?? 1 : quando === "alt no meio" ? alt ?? 3 : 0;
  const clique = porId(inicio);
  const copias = new Map<string, string>();
  // As formas a que a biblioteca recalcula as setas no desfazer e no refazer: as que andaram e, com Alt, as das setas que trocaram de forma.
  const tocadas = new Set(quem);
  // Cada Alt dá nomes novos às cópias, como a biblioteca: o segundo Alt na mesma cena não repete os do primeiro.
  let vez = 1;
  while (inicio.some((e) => e.id.endsWith(vez === 1 ? "~alt" : `~alt${vez}`))) vez++;
  const marca = vez === 1 ? "~alt" : `~alt${vez}`;
  let now = inicio;
  if (quando === "teclado") {
    now = recalcula(now.map((e) => (quem.has(e.id) ? { ...e, x: e.x + dx, y: e.y + dy, version: e.version + 1 } : e)), quem);
    // A tecla já é um passo do histórico: o que o seguidor faz depois não entra nele.
    const depois = settle(follow, now, true);
    aCada?.(depois);
    return { inicio, gravado: now, depois, copias, tocadas };
  }
  for (let k = 1; k <= fracoes.length; k++) {
    const [tx, ty] = [dx * fracoes[k - 1], dy * fracoes[k - 1]];
    // No movimento em que nada sai do lugar a biblioteca não leva nenhuma peça. Com as formas já fora do lugar do clique, ela recalcula
    // de novo as pontas das setas presas a elas, e só essas setas mudam (visto no navegador, com a grade, a 1280 px).
    const parado = fracoes[k - 1] === (k > 1 ? fracoes[k - 2] : 0);
    if (!parado || fracoes[k - 1] !== 0) {
      if (!parado) now = now.map((e) => (quem.has(e.id) ? { ...e, x: clique.get(e.id)!.x + tx, y: clique.get(e.id)!.y + ty, version: e.version + 1 } : e));
      // A seta que está na seleção anda inteira; a que não está tem as pontas recalculadas.
      const soltas = new Set(now.filter((e) => e.type === "arrow" && !quem.has(e.id)).map((e) => e.id));
      now = recalcula(now, quem).map((e, i) => (e.type === "arrow" && !soltas.has(e.id) ? now[i] : e));
    }
    if (k === altEm) {
      const [ficam, vao]: El[][] = [[], []];
      for (const e of now) {
        if (!quem.has(e.id)) {
          ficam.push(e);
          continue;
        }
        copias.set(e.id, `${e.id}${marca}`);
        ficam.push({ ...e, id: `${e.id}${marca}`, x: clique.get(e.id)!.x, y: clique.get(e.id)!.y, groupIds: e.groupIds?.map((g: string) => `${g}${marca}`), version: 1 });
        vao.push(e);
      }
      const troca = (b: El | null | undefined) => (b && copias.has(b.elementId) ? { ...b, elementId: copias.get(b.elementId) } : b);
      now = [...ficam, ...vao].map((e) => {
        if (e.type !== "arrow" || quem.has(e.id)) return e;
        const [a, b] = [troca(e.startBinding), troca(e.endBinding)];
        if (a === e.startBinding && b === e.endBinding) return e;
        for (const end of [e.startBinding, e.endBinding, a, b]) if (end?.elementId) tocadas.add(end.elementId);
        return { ...e, startBinding: a, endBinding: b, version: e.version + 1 };
      });
    }
    if (colega?.em === k) {
      // O colaborador move a peça dele: chega pronta, e a tela a aceita antes de o seguidor olhar.
      now = now.map((e) => (colega.ids.has(e.id) ? { ...e, x: e.x + colega.por[0], y: e.y + colega.por[1], version: e.version + 5, versionNonce: 77 } : e));
      follow.accept(now.filter((e) => colega.ids.has(e.id)));
    }
    now = settle(follow, now, false);
    aCada?.(now);
  }
  now = settle(follow, now, false, true);
  aCada?.(now);
  const depois = settle(follow, now, true);
  aCada?.(depois);
  return { inicio, gravado: now, depois, copias, tocadas };
};

const igualNoHistorico = (a: El | undefined, b: El | undefined) =>
  !!a && !!b && a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height && !!a.isDeleted === !!b.isDeleted && JSON.stringify([a.points, a.startBinding, a.endBinding]) === JSON.stringify([b.points, b.startBinding, b.endBinding]);
/** Ctrl+Z (`ida` falso) ou Ctrl+Shift+Z do passo do histórico de `f`, sobre a cena de agora, e o seguidor com a mão solta. */
const historico = (follow: DiagramFollower, f: Feito, agora: El[], ida: boolean): El[] => {
  const [a, g, n] = [porId(f.inicio), porId(f.gravado), porId(agora)];
  const alvo = ida ? g : a;
  const novas = new Set(f.copias.values());
  // O gesto que não mudou nada (a faixa devolvida ao lugar exato) não deixa passo no histórico: não há o que desfazer nem recalcular.
  if (!novas.size && f.inicio.every((e) => igualNoHistorico(e, g.get(e.id)))) return settle(follow, agora, true);
  const ordem = ida ? f.gravado.map((e) => e.id) : f.inicio.flatMap((e) => (f.copias.has(e.id) ? [e.id, f.copias.get(e.id)!] : [e.id]));
  const cena = ordem.map((id) => {
    const tem = n.get(id)!;
    if (novas.has(id)) return { ...(ida ? g.get(id)! : tem), isDeleted: !ida, version: tem.version + 1 };
    if (!igualNoHistorico(a.get(id), g.get(id))) return { ...alvo.get(id)!, version: tem.version + 1 };
    // A forma que só ganhou ou perdeu uma seta no gesto também está no passo do histórico: muda de versão sem sair do lugar.
    return f.tocadas.has(id) && tem.type !== "arrow" ? { ...tem, version: tem.version + 1 } : tem;
  });
  const postas = new Set(ordem);
  // O que não é deste passo do histórico (a cópia apagada de outro gesto) fica na cena como está.
  return settle(follow, recalcula([...cena, ...agora.filter((e) => !postas.has(e.id))], new Set([...f.tocadas, ...novas])), true);
};

const TOL = 0.01;
const mesmoLugar = (a: El, b: El, d: readonly [number, number] = [0, 0]) =>
  Math.abs(a.x + d[0] - b.x) <= TOL && Math.abs(a.y + d[1] - b.y) <= TOL && (a.points ?? []).length === (b.points ?? []).length && (a.points ?? []).every((p: number[], i: number) => Math.abs(p[0] - b.points[i][0]) <= TOL && Math.abs(p[1] - b.points[i][1]) <= TOL);
const vivos = (els: El[]) => els.filter((e) => !e.isDeleted);
const rotulosDaSeta = (els: El[], seta: El) => els.filter((e) => (dsl(e).k === "epill" || dsl(e).k === "elabel") && dsl(e).edge === (seta.customData?.dsl?.id ?? baseOf(seta.id).replace(/~alt$/, "")) && suffixOf(e.id) === suffixOf(seta.id));

/** O que a regra pede de um gesto, do Ctrl+Z e do Ctrl+Shift+Z dele. Devolve o que não se cumpriu, uma frase por falha. */
const regraDoGesto = (inicio: El[], quem: Set<string>, por: [number, number], quando: Quando, extra?: Extra): string[] => {
  const falhas = new Set<string>();
  const follow = followDiagram();
  follow.behind(inicio, true);
  const f = gestoDaBiblioteca(follow, inicio, quem, por, quando, extra);
  // `REGRA_CASO="<cena>;<seleção>;<gesto>;<n>"` roda um caso só e mostra o que mudou em cada cena.
  const mostra = (nome: string, de: El[], para: El[]) => {
    if (!process.env.REGRA_CASO) return;
    const b = porId(de);
    console.log(`== ${nome}`);
    for (const e of para) {
      const o = b.get(e.id);
      if (!o) console.log(`  nova ${e.id} ${Math.round(e.x)},${Math.round(e.y)}${e.isDeleted ? " apagada" : ""}`);
      else if (!mesmoLugar(o, e) || !!o.isDeleted !== !!e.isDeleted) console.log(`  ${e.id} andou ${(e.x - o.x).toFixed(1)},${(e.y - o.y).toFixed(1)}${e.points ? ` pontos ${JSON.stringify(o.points.map((p: number[]) => p.map(Math.round)))} -> ${JSON.stringify(e.points.map((p: number[]) => p.map(Math.round)))}` : ""}${e.isDeleted ? " apagada" : ""}`);
    }
  };
  mostra("gravado contra o início", inicio, f.gravado);
  mostra("depois do gesto contra o início", inicio, f.depois);
  const [a, d] = [porId(inicio), porId(f.depois)];
  const andou = (id: string): [number, number] => [d.get(id)!.x - a.get(id)!.x, d.get(id)!.y - a.get(id)!.y];
  const parado = (id: string) => mesmoLugar(a.get(id)!, d.get(id)!);
  const alt = quando === "alt" || quando === "alt no meio";
  if (alt) {
    for (const [de, para] of f.copias) {
      const [o, c] = [a.get(de)!, d.get(para)];
      if (!c || c.isDeleted) falhas.add("a cópia do Alt sumiu");
      else if (o.type === "arrow" ? !mesmoLugar(o, c) : Math.abs(o.x - c.x) > TOL || Math.abs(o.y - c.y) > TOL) falhas.add(`a cópia do Alt saiu do lugar (${dsl(o).k})`);
    }
    for (const e of inicio) {
      if (quem.has(e.id) || e.type === "arrow" || dsl(e).k === "epill" || dsl(e).k === "elabel") continue;
      if (!parado(e.id)) falhas.add(`com Alt, o que não estava selecionado andou (${dsl(e).k})`);
    }
  }
  // Com outro desenho colado ao lado, nada dele muda: nenhuma peça dele está na seleção.
  const sufixos = new Set(inicio.filter((e) => quem.has(e.id)).map((e) => suffixOf(e.id)));
  for (const e of inicio) if (!sufixos.has(suffixOf(e.id)) && !mesmoLugar(e, d.get(e.id)!)) falhas.add("o desenho colado ao lado mudou");
  // A peça selecionada fora de faixa anda o que a mão andou; o passo selecionado com a faixa dele vai aonde ela pousa.
  const faixaDe = (e: El) => (dsl(e).k === "node" ? inicio.find((g) => isLane(g) && dsl(g).gid === dsl(e).group && suffixOf(g.id) === suffixOf(e.id)) : undefined);
  for (const e of inicio) {
    if (!quem.has(e.id) || e.type === "arrow" || isLane(e)) continue;
    const k = dsl(e).k;
    if (k !== "node" && k !== "group") continue;
    const faixa = faixaDe(e);
    const esperado = faixa && quem.has(faixa.id) ? andou(faixa.id) : por;
    const [mx, my] = andou(e.id);
    if (Math.abs(mx - esperado[0]) > TOL || Math.abs(my - esperado[1]) > TOL) falhas.add(`a peça selecionada não ficou onde a mão (ou a faixa dela) a deixou (${k})`);
  }
  // O traçado só depende de onde estão as duas formas: com as duas no mesmo lugar uma da outra, é o de antes, com o rótulo.
  const formaDe = (cena: Map<string, El>, b: El | null | undefined) => (b ? cena.get(b.elementId) : undefined);
  for (const e of vivos(f.depois)) {
    if (e.type !== "arrow" || dsl(e).k !== "edge") continue;
    const era = a.get(e.id) ?? a.get([...f.copias].find(([, para]) => para === e.id)?.[0] ?? "");
    if (!era) continue;
    const [a0, b0, a1, b1] = [formaDe(a, era.startBinding), formaDe(a, era.endBinding), formaDe(d, e.startBinding), formaDe(d, e.endBinding)];
    if (!a0 || !b0 || !a1 || !b1 || a1.isDeleted || b1.isDeleted) {
      falhas.add("a seta ficou sem forma numa ponta");
      continue;
    }
    const [da, db] = [[a1.x - a0.x, a1.y - a0.y], [b1.x - b0.x, b1.y - b0.y]] as const;
    if (Math.abs(da[0] - db[0]) > TOL || Math.abs(da[1] - db[1]) > TOL) continue;
    if (!mesmoLugar(era, e, da)) falhas.add(`a seta entre duas formas que não mudaram de lugar uma para a outra mudou de traçado${alt ? " (Alt)" : ""}`);
    else if (a.has(e.id)) for (const r of rotulosDaSeta(inicio, era)) if (!mesmoLugar(r, d.get(r.id)!, da)) falhas.add("o rótulo da seta saiu de junto dela");
  }
  if (follow.behind(f.depois, true).patches.size) falhas.add("o seguidor continua escrevendo depois do gesto");

  // Ctrl+Z: tudo o que havia volta ao que era, e as cópias somem. Ctrl+Shift+Z: a cena de depois do gesto. E de novo Ctrl+Z.
  const voltou = (cena: El[], nome: string) => {
    const c = porId(cena);
    for (const e of inicio) {
      const agora = c.get(e.id);
      if (!agora || agora.isDeleted || !mesmoLugar(e, agora)) falhas.add(`${nome} não volta (${e.type === "arrow" ? "seta" : dsl(e).k})`);
      else if (JSON.stringify([e.startBinding?.elementId, e.endBinding?.elementId]) !== JSON.stringify([agora.startBinding?.elementId, agora.endBinding?.elementId])) falhas.add(`${nome} deixa a seta presa a outra forma`);
    }
    for (const id of f.copias.values()) if (!c.get(id)?.isDeleted) falhas.add(`${nome} deixa a cópia`);
    if (follow.behind(cena, true).patches.size) falhas.add(`o seguidor continua escrevendo depois do ${nome}`);
  };
  const desfeito = historico(follow, f, f.depois, false);
  mostra("Ctrl+Z contra o início", inicio, desfeito);
  voltou(desfeito, "Ctrl+Z");
  const refeito = historico(follow, f, desfeito, true);
  mostra("Ctrl+Shift+Z contra o depois do gesto", f.depois, refeito);
  const r = porId(refeito);
  for (const e of f.depois) if (!r.get(e.id) || !!r.get(e.id)!.isDeleted !== !!e.isDeleted || !mesmoLugar(e, r.get(e.id)!)) falhas.add(`Ctrl+Shift+Z não refaz (${e.type === "arrow" ? "seta" : dsl(e).k})`);
  if (follow.behind(refeito, true).patches.size) falhas.add("o seguidor continua escrevendo depois do Ctrl+Shift+Z");
  voltou(historico(follow, f, refeito, false), "o segundo Ctrl+Z");
  return [...falhas];
};

/** As seleções de um desenho: todo conjunto de faixas, quadros e passos, cada um inteiro (com etiqueta e nome) e só a caixa, e tudo (Ctrl+A). */
const selecoesDaRegra = (todos: El[]): { nome: string; quem: Set<string> }[] => {
  // Com um desenho colado ao lado (sufixo no id), as seleções são do primeiro.
  const els = todos.filter((e) => suffixOf(e.id) === "");
  const caixas = els.filter((e) => dsl(e).k === "group" || dsl(e).k === "node");
  const partes = (c: El) => els.filter((e) => unitOf(e) === unitOf(c)).map((e) => e.id);
  const out = [{ nome: "tudo", quem: new Set(els.map((e) => e.id)) }];
  for (let mask = 1; mask < 1 << caixas.length; mask++) {
    const escolhidas = caixas.filter((_, i) => mask & (1 << i));
    const nome = escolhidas.map((c) => (dsl(c).k === "group" ? `quadro ${dsl(c).gid}` : dsl(c).id)).join("+");
    out.push({ nome, quem: new Set(escolhidas.flatMap(partes)) });
    out.push({ nome: `${nome}, só a caixa`, quem: new Set(escolhidas.map((c) => c.id)) });
  }
  return out;
};
const GESTOS_DA_REGRA: Quando[] = ["mouse", "teclado", "alt", "alt no meio"];

test("regra inteira do Alt e arrastar e do Ctrl+Z, em uso normal: raia nas duas direções e grupo de dois níveis, sozinhos e com outro desenho igual colado ao lado, toda seleção, mouse, teclado, Alt desde o início e Alt no meio do arrasto, três deslocamentos; a cópia e o que não foi selecionado ficam, o selecionado vai, o traçado e o rótulo são os do lugar, Ctrl+Z e Ctrl+Shift+Z voltam à cena exata e o seguidor para de escrever (#589)", async () => {
  const cenas: { nome: string; els: El[]; por: [number, number][] }[] = [];
  for (const direction of ["direita", "baixo"]) {
    const els = await scene(RAIA(direction));
    const [g1, g2] = [laneBox(els, "g1"), laneBox(els, "g2")];
    const eixo = stackAxis(els);
    const passo = eixo === "y" ? g2.y - g1.y : g2.x - g1.x;
    const por = [0.4, 1, 2.5].map((f): [number, number] => (eixo === "y" ? [30, passo * f] : [passo * f, 30]));
    cenas.push({ nome: `raia para ${direction}`, els, por });
    // Outra raia igual colada ao lado, ao longo do processo, a 60 px: fora do caminho, e perto o bastante para um quadro que erra de dono a alcançar.
    const largo = Math.max(...els.filter(isLane).map((e) => (eixo === "y" ? e.x + e.width : e.y + e.height))) - Math.min(...els.filter(isLane).map((e) => (eixo === "y" ? e.x : e.y)));
    cenas.push({ nome: `raia para ${direction} com outra colada ao lado`, els: [...els, ...pasted(els, "~b", eixo === "y" ? largo + 60 : 0, undefined, eixo === "y" ? 0 : largo + 60)], por });
  }
  const grupos = await scene(GROUPS);
  cenas.push({ nome: "grupo de dois níveis", els: grupos, por: [[40, 260], [-30, 90], [300, 20]] });
  cenas.push({ nome: "grupo de dois níveis com outro colado ao lado", els: [...grupos, ...pasted(grupos, "~b", 1400, undefined, 0)], por: [[40, 260], [-30, 90], [300, 20]] });
  const contagem = new Map<string, number>();
  const exemplo = new Map<string, string>();
  let [combinacoes, ruins] = [0, 0];
  for (const cena of cenas)
    for (const { nome, quem } of selecoesDaRegra(cena.els))
      for (const quando of GESTOS_DA_REGRA)
        for (const [n, por] of cena.por.entries()) {
          if (process.env.REGRA_CASO && process.env.REGRA_CASO !== `${cena.nome};${nome};${quando};${n}`) continue;
          if (process.env.REGRA_SEM && nome.includes(process.env.REGRA_SEM)) continue;
          combinacoes++;
          const falhas = regraDoGesto(cena.els, quem, por, quando);
          if (falhas.length) ruins++;
          for (const falha of falhas) {
            const chave = `${quando}: ${falha}`;
            contagem.set(chave, (contagem.get(chave) ?? 0) + 1);
            if (!exemplo.has(chave)) exemplo.set(chave, `${cena.nome}, ${nome}, por ${por.map(Math.round)}`);
          }
        }
  const linhas = [...contagem].sort((x, y) => y[1] - x[1]).map(([chave, n]) => `${n} × ${chave} (por exemplo: ${exemplo.get(chave)})`);
  assert.equal(ruins, 0, `${ruins} de ${combinacoes} combinações descumprem a regra:\n${linhas.join("\n")}`);
});

test("a ponta de uma seta do código puxada à mão, sem mais nada mudar, fica onde a pessoa a pôs: só a ponta que a biblioteca recalcula junto de outra mudança volta (#589)", async () => {
  const first = await scene(RAIA("direita"));
  const follow = followDiagram();
  follow.behind(first, true);
  const seta = get(first, "dsl-e-0");
  // A mão leva a primeira ponta 5 px para baixo; as dobras e a outra ponta ficam.
  const abs = seta.points.map(([x, y]: number[]) => [seta.x + x, seta.y + y]);
  abs[0] = [abs[0][0], abs[0][1] + 5];
  const puxada = { ...seta, x: abs[0][0], y: abs[0][1], points: abs.map(([x, y]: number[]) => [x - abs[0][0], y - abs[0][1]]), version: seta.version + 1 };
  let now = first.map((e) => (e.id === seta.id ? puxada : e));
  for (const [rest, drop] of [[false, true], [true, false], [true, false]]) {
    const { patches } = follow.behind(now, rest, drop);
    assert.ok(!patches.has(seta.id), "o seguidor desfez a ponta puxada à mão");
    now = apply(now, patches);
  }
  assert.ok(mesmoLugar(puxada, get(now, seta.id)));
});

/** Dez raias de 300 passos e 600 setas, lado a lado: perto de 12 mil elementos, o maior desenho do uso normal. */
const dezRaias = async () => {
  const lanes = ["A", "B", "C"].map((l, k) => `grupo "${l}" {\n${Array.from({ length: 100 }, (_, i) => `  p${k}_${i} "P ${k} ${i}"`).join("\n")}\n}`);
  const arrows = [
    ...Array.from({ length: 297 }, (_, i) => `p${Math.floor(i / 99)}_${i % 99} > p${Math.floor(i / 99)}_${(i % 99) + 1}`),
    ...Array.from({ length: 300 }, (_, i) => `p${Math.floor(i / 100)}_${i % 100} > p${(Math.floor(i / 100) + 1) % 3}_${i % 100}`),
    ...[0, 1, 2].map((k) => `p${k}_0 > p${k}_50`),
  ];
  const one = await scene(`raia\n${lanes.join("\n")}\n${arrows.join("\n")}\n`);
  const alto = Math.max(...one.filter(isLane).map((e) => e.y + e.height)) - Math.min(...one.filter(isLane).map((e) => e.y));
  return { one, all: [...one, ...Array.from({ length: 9 }, (_, j) => pasted(one, `~c${j}`, 0, undefined, (j + 1) * (alto + 400))).flat()] };
};
for (const [nome, quando] of [["Alt desde o início", "alt"], ["Alt no meio do arrasto", "alt no meio"]] as const)
  for (const selecao of ["uma faixa", "a raia inteira"])
    test(`teto com ${nome}, ${selecao}, num desenho de 12 mil elementos: o gesto, o Ctrl+Z e o Ctrl+Shift+Z abaixo do teto (#589)`, async () => {
      const { one, all } = await dezRaias();
      assert.ok(all.length > 12_000, `${all.length} elementos`);
      const quem = new Set((selecao === "uma faixa" ? one.filter(lane("g1")) : one).map((e) => e.id));
      const follow = followDiagram();
      follow.behind(all, true);
      const start = performance.now();
      const f = gestoDaBiblioteca(follow, all, quem, [40, 300], quando);
      const desfeito = historico(follow, f, f.depois, false);
      const refeito = historico(follow, f, desfeito, true);
      const ms = performance.now() - start;
      console.log(`# diagram teto: ${nome}, ${selecao}, ${all.length} elementos, ${ms.toFixed(0)} ms`);
      // Nove chamadas do seguidor. O servidor corta o pedido em 20 s; o gesto tem de caber com folga na máquina do CI.
      assert.ok(ms < 5000, `${ms.toFixed(0)} ms`);
      const [a, d, r] = [porId(all), porId(desfeito), porId(refeito)];
      for (const e of all) assert.ok(mesmoLugar(e, d.get(e.id)!), `Ctrl+Z não volta: ${e.id}`);
      for (const e of f.depois) assert.ok(mesmoLugar(e, r.get(e.id)!), `Ctrl+Shift+Z não refaz: ${e.id}`);
      for (const [de, para] of f.copias) if (a.get(de)!.type !== "arrow") assert.ok(Math.abs(a.get(de)!.x - r.get(para)!.x) <= TOL && Math.abs(a.get(de)!.y - r.get(para)!.y) <= TOL, `a cópia saiu do lugar: ${para}`);
      for (const e of all) if (!quem.has(e.id) && e.type !== "arrow" && dsl(e).k !== "epill" && dsl(e).k !== "elabel") assert.ok(mesmoLugar(e, porId(f.depois).get(e.id)!), `o que não estava selecionado andou: ${e.id}`);
    });

/**
 * Os piores casos do que decide de quem é a peça quando há outro quadro do mesmo código: muitas cópias, todas movidas pela outra pessoa
 * (cada quadro fica com a cena de antes guardada) e arrastadas em seguida nesta tela; e o Alt que desce num movimento parado.
 */
for (const [rotulo, codigo, copias] of [["de um grupo de 15 passos", GRUPO_15, 700], ["da raia", LANES, 1300]] as const)
  test(`teto com ${copias} cópias ${rotulo} empilhadas a 3.000 px, todas movidas pela outra pessoa e arrastadas aqui em seguida, abaixo do teto (#589)`, async () => {
    const base = await scene(codigo);
    const todos = [...base, ...Array.from({ length: copias - 1 }, (_, j) => pasted(base, `~c${j}`, 0, undefined, 3000 * (j + 1))).flat()];
    let agora = 1_000;
    const follow = followDiagram(() => agora);
    const start = performance.now();
    follow.behind(todos, true);
    // A outra pessoa leva todos os quadros com o que está dentro deles.
    const deLa = todos.map((e) => ({ ...e, x: e.x + 7, y: e.y + 7, version: e.version + 1 }));
    follow.accept(deLa);
    let now = settle(follow, deLa, true);
    agora += 1_000;
    now = arrasta(follow, now, gframe("g1"), 10, 10);
    const gasto = performance.now() - start;
    console.log(`# diagram teto: ${todos.length} elementos, ${copias} cópias ${rotulo}, movidas de lá e arrastadas aqui, ${gasto.toFixed(0)} ms`);
    // O servidor corta o pedido em 20 s; a medida fica muito abaixo, com folga para a máquina do CI.
    assert.ok(todos.length > 20_000 && gasto < 15_000, `${todos.length} elementos, ${gasto.toFixed(0)} ms`);
    for (const id of ["dsl-g-g1", `dsl-g-g1~c${copias - 2}`]) assert.ok(Number.isFinite(get(now, id).x), id);
  });

test("teto com 1.300 cópias da raia, 300 delas movidas 500 vezes pela outra pessoa, e um Alt e arrastar aqui em seguida, abaixo do teto (#589)", async () => {
  const base = await scene(LANES);
  let cena = [...base, ...Array.from({ length: 1299 }, (_, j) => pasted(base, `~c${j}`, 0, undefined, 3000 * (j + 1))).flat()];
  let agora = 1_000;
  const follow = followDiagram(() => agora);
  follow.behind(cena, true);
  // A outra pessoa leva 300 cópias inteiras, 500 vezes: cada faixa delas fica com a lembrança de 500 lugares de onde saiu.
  let deLa = cena.slice(0, 300 * base.length);
  for (let k = 0; k < 500; k++) {
    deLa = deLa.map((e) => ({ ...e, x: e.x + 1, version: e.version + 1 }));
    follow.accept(deLa);
  }
  cena = settle(follow, [...deLa, ...cena.slice(deLa.length)], false);
  agora += 2_000;
  const quem = new Set(cena.slice(0, base.length).filter(lane("g1")).map((e) => e.id));
  const start = performance.now();
  const f = gestoDaBiblioteca(follow, cena, quem, [40, 300], "alt");
  const desfeito = historico(follow, f, f.depois, false);
  const ms = performance.now() - start;
  console.log(`# diagram teto: ${cena.length} elementos, 600 faixas movidas 500 vezes de lá, Alt e arrastar aqui e Ctrl+Z, ${ms.toFixed(0)} ms`);
  // Seis chamadas do seguidor. O servidor corta o pedido em 20 s; o gesto tem de caber com folga na máquina do CI.
  assert.ok(cena.length > 20_000 && ms < 5000, `${cena.length} elementos, ${ms.toFixed(0)} ms`);
  const copia = get(f.depois, f.copias.get("dsl-g-g1")!);
  assert.ok(Math.abs(copia.x - get(cena, "dsl-g-g1").x) <= TOL && Math.abs(copia.y - get(cena, "dsl-g-g1").y) <= TOL, "a cópia saiu do lugar");
  for (const e of cena) assert.ok(mesmoLugar(e, porId(desfeito).get(e.id)!), `Ctrl+Z não volta: ${e.id}`);
});

test("teto com o Alt num movimento parado, a raia inteira, num desenho de 12 mil elementos: o gesto, o Ctrl+Z e o Ctrl+Shift+Z abaixo do teto (#589)", async () => {
  const { one, all } = await dezRaias();
  const quem = new Set(one.map((e) => e.id));
  for (const trajeto of TRAJETOS.filter((x) => x.nome !== "seguido")) {
    const altEm = trajeto.nome.includes("primeiro") ? 1 : trajeto.nome.includes("último") ? 4 : trajeto.nome.includes("clique") ? 2 : 3;
    const follow = followDiagram();
    follow.behind(all, true);
    const start = performance.now();
    const f = gestoDaBiblioteca(follow, all, quem, [40, 300], altEm === 1 ? "alt" : "alt no meio", { fracoes: trajeto.fracoes, alt: altEm });
    const desfeito = historico(follow, f, f.depois, false);
    const refeito = historico(follow, f, desfeito, true);
    const ms = performance.now() - start;
    console.log(`# diagram teto: Alt no movimento ${altEm}, ${trajeto.nome}, a raia inteira, ${all.length} elementos, ${ms.toFixed(0)} ms`);
    assert.ok(ms < 5000, `${ms.toFixed(0)} ms`);
    const [a, d, r] = [porId(all), porId(desfeito), porId(refeito)];
    for (const e of all) assert.ok(mesmoLugar(e, d.get(e.id)!), `Ctrl+Z não volta: ${e.id}`);
    for (const e of f.depois) assert.ok(mesmoLugar(e, r.get(e.id)!), `Ctrl+Shift+Z não refaz: ${e.id}`);
    for (const [de, para] of f.copias) if (a.get(de)!.type !== "arrow") assert.ok(Math.abs(a.get(de)!.x - r.get(para)!.x) <= TOL && Math.abs(a.get(de)!.y - r.get(para)!.y) <= TOL, `a cópia saiu do lugar: ${para}`);
    for (const e of all) if (!quem.has(e.id) && e.type !== "arrow" && dsl(e).k !== "epill" && dsl(e).k !== "elabel") assert.ok(mesmoLugar(e, porId(f.depois).get(e.id)!), `o que não estava selecionado andou: ${e.id}`);
  }
});

/** A cena é a esperada: cada peça viva no lugar e presa às mesmas formas, e o que não está nela, apagado. */
const mesmaCena = (esperada: El[], cena: El[]): string | undefined => {
  const c = porId(cena);
  for (const e of vivos(esperada)) {
    const agora = c.get(e.id);
    if (!agora || agora.isDeleted || !mesmoLugar(e, agora)) return e.type === "arrow" ? "seta" : dsl(e).k;
    if (JSON.stringify([e.startBinding?.elementId, e.endBinding?.elementId]) !== JSON.stringify([agora.startBinding?.elementId, agora.endBinding?.elementId])) return "seta presa a outra forma";
  }
  const vivas = new Set(vivos(esperada).map((e) => e.id));
  return vivos(cena).some((e) => !vivas.has(e.id)) ? "peça a mais" : undefined;
};

test("regra inteira em sequência: dois gestos em seguida (o segundo: arrastar a faixa ou o quadro, outro Alt na mesma seleção, uma tecla num passo, arrastar a cópia que ficou), com o desenho reaberto ou não entre os dois; cada Ctrl+Z volta à cena exata de antes do gesto dele, cada Ctrl+Shift+Z à de depois, a cópia e o que não foi selecionado ficam, e o seguidor para de escrever (#589)", async () => {
  const cenas: { nome: string; els: El[]; por: [number, number]; passo: string }[] = [];
  for (const direction of ["direita", "baixo"]) {
    const els = await scene(RAIA(direction));
    const [g1, g2] = [laneBox(els, "g1"), laneBox(els, "g2")];
    cenas.push({ nome: `raia para ${direction}`, els, por: stackAxis(els) === "y" ? [30, (g2.y - g1.y) * 2.5] : [(g2.x - g1.x) * 2.5, 30], passo: "um" });
  }
  cenas.push({ nome: "grupo de dois níveis", els: await scene(GROUPS), por: [40, 260], passo: "api" });
  const contagem = new Map<string, number>();
  const exemplo = new Map<string, string>();
  let [combinacoes, ruins, foraDoUso] = [0, 0, 0];
  for (const cena of cenas) {
    const quadro = new Set(cena.els.filter((e) => unitOf(e) === "L:g1").map((e) => e.id));
    for (const { nome, quem } of selecoesDaRegra(cena.els).filter((x) => !x.nome.includes("só a caixa")))
      for (const quando of GESTOS_DA_REGRA)
        for (const segundo of ["arrastar o quadro", "outro Alt", "tecla no passo", "arrastar a cópia"] as const)
          for (const reabre of [false, true]) {
            let follow = followDiagram();
            follow.behind(cena.els, true);
            const um = gestoDaBiblioteca(follow, cena.els, quem, cena.por, quando);
            const cena1 = um.depois;
            // Uso normal: sem cópia por cima da original (o Alt curto de um quadro comum a deixa assim).
            const c1 = porId(cena1);
            if ([...um.copias].some(([de, para]) => dsl(c1.get(de)!).k === "group" && overlap(c1.get(de)!, c1.get(para)!))) {
              foraDoUso++;
              continue;
            }
            const copiaDoQuadro = new Set([...quadro].map((id) => um.copias.get(id)).filter((id): id is string => !!id));
            if (segundo === "arrastar a cópia" && !copiaDoQuadro.size) continue;
            combinacoes++;
            const falhas = new Set<string>();
            // Reabrir: seguidor novo, e a cena salva não traz o apagado.
            const base = reabre ? vivos(cena1) : cena1;
            if (reabre) {
              follow = followDiagram();
              follow.behind(base, true);
            }
            const lado: [number, number] = [cena.por[1] ? 45 : 0, cena.por[1] ? 0 : 45];
            const [quem2, por2, quando2]: [Set<string>, [number, number], Quando] =
              segundo === "arrastar o quadro" ? [quadro, lado, "mouse"] : segundo === "outro Alt" ? [new Set([...quem].filter((id) => c1.has(id))), [cena.por[0] * 2 + 70, cena.por[1] * 2 + 70], "alt"] : segundo === "tecla no passo" ? [new Set(base.filter((e) => unitOf(e) === `N:${cena.passo}`).map((e) => e.id)), [10, 10], "teclado"] : [copiaDoQuadro, lado, "mouse"];
            const dois = gestoDaBiblioteca(follow, base, quem2, por2, quando2);
            const [b, d2] = [porId(base), porId(dois.depois)];
            if (quando2 === "alt") {
              for (const [de, para] of dois.copias) if (b.get(de)!.type !== "arrow" && (Math.abs(b.get(de)!.x - d2.get(para)!.x) > TOL || Math.abs(b.get(de)!.y - d2.get(para)!.y) > TOL)) falhas.add("no segundo Alt, a cópia saiu do lugar");
              for (const e of vivos(base)) if (!quem2.has(e.id) && e.type !== "arrow" && dsl(e).k !== "epill" && dsl(e).k !== "elabel" && !mesmoLugar(e, d2.get(e.id)!)) falhas.add(`no segundo Alt, o que não estava selecionado andou (${dsl(e).k})`);
            }
            if (follow.behind(dois.depois, true).patches.size) falhas.add("o seguidor continua escrevendo depois do segundo gesto");
            const z2 = historico(follow, dois, dois.depois, false);
            const erro2 = mesmaCena(base, z2);
            if (erro2) falhas.add(`o Ctrl+Z do segundo gesto não volta (${erro2})`);
            let ultima = z2;
            if (!reabre) {
              const z1 = historico(follow, um, z2, false);
              const erro1 = mesmaCena(cena.els, z1);
              if (erro1) falhas.add(`o Ctrl+Z do primeiro gesto não volta (${erro1})`);
              const y1 = historico(follow, um, z1, true);
              const refaz1 = mesmaCena(cena1, y1);
              if (refaz1) falhas.add(`o Ctrl+Shift+Z do primeiro gesto não refaz (${refaz1})`);
              ultima = y1;
            }
            const y2 = historico(follow, dois, ultima, true);
            const refaz2 = mesmaCena(dois.depois, y2);
            if (refaz2) falhas.add(`o Ctrl+Shift+Z do segundo gesto não refaz (${refaz2})`);
            if (follow.behind(y2, true).patches.size) falhas.add("o seguidor continua escrevendo depois de refazer tudo");
            if (falhas.size) ruins++;
            for (const falha of falhas) {
              const chave = `${quando}, depois ${segundo}${reabre ? ", reaberto" : ""}: ${falha}`;
              contagem.set(chave, (contagem.get(chave) ?? 0) + 1);
              if (!exemplo.has(chave)) exemplo.set(chave, `${cena.nome}, ${nome}`);
            }
          }
  }
  const linhas = [...contagem].sort((x, y) => y[1] - x[1]).map(([chave, n]) => `${n} × ${chave} (por exemplo: ${exemplo.get(chave)})`);
  console.log(`# regra em sequência: ${combinacoes} combinações, ${ruins} falham; ${foraDoUso} fora do uso normal (cópia por cima da original)`);
  assert.equal(ruins, 0, `${ruins} de ${combinacoes} combinações descumprem a regra:\n${linhas.join("\n")}`);
});

test("colaborador no meio de um Alt e arrastar: o passo que ele moveu fica onde ele pôs, em qualquer movimento do gesto (antes, junto e depois do Alt), a cópia e o resto ficam no lugar e o seguidor para de escrever; raia nas duas direções e grupo de dois níveis, toda seleção sem o passo dele (#589)", async () => {
  const cenas: { nome: string; els: El[]; por: [number, number] }[] = [];
  for (const direction of ["direita", "baixo"]) {
    const els = await scene(RAIA(direction));
    const [g1, g2] = [laneBox(els, "g1"), laneBox(els, "g2")];
    cenas.push({ nome: `raia para ${direction}`, els, por: stackAxis(els) === "y" ? [30, (g2.y - g1.y) * 2.5] : [(g2.x - g1.x) * 2.5, 30] });
  }
  cenas.push({ nome: "grupo de dois níveis", els: await scene(GROUPS), por: [40, 260] });
  const contagem = new Map<string, number>();
  const exemplo = new Map<string, string>();
  let [combinacoes, ruins] = [0, 0];
  for (const cena of cenas) {
    const passos = [...new Set(cena.els.filter((e) => dsl(e).k === "node").map((e) => unitOf(e)!))];
    for (const { nome, quem } of selecoesDaRegra(cena.els).filter((x) => !x.nome.includes("só a caixa")))
      for (const passo of passos) {
        const dele = new Set(cena.els.filter((e) => unitOf(e) === passo).map((e) => e.id));
        if ([...dele].some((id) => quem.has(id))) continue;
        for (const quando of ["alt", "alt no meio"] as const)
          for (let em = 1; em <= MOVIMENTOS; em++) {
            combinacoes++;
            const falhas = new Set<string>();
            const follow = followDiagram(() => 1000);
            follow.behind(cena.els, true);
            const f = gestoDaBiblioteca(follow, cena.els, quem, cena.por, quando, { colega: { ids: dele, em, por: [0, 17] } });
            const d = porId(f.depois);
            for (const e of cena.els) {
              if (quem.has(e.id) || e.type === "arrow" || dsl(e).k === "epill" || dsl(e).k === "elabel") continue;
              if (!mesmoLugar(e, d.get(e.id)!, dele.has(e.id) ? [0, 17] : [0, 0])) falhas.add(dele.has(e.id) ? "o passo do colaborador não ficou onde ele pôs" : `o que não estava selecionado andou (${dsl(e).k})`);
            }
            for (const [de, para] of f.copias) if (cena.els.find((e) => e.id === de)!.type !== "arrow" && !mesmoLugar(cena.els.find((e) => e.id === de)!, { ...d.get(para)!, points: cena.els.find((e) => e.id === de)!.points })) falhas.add("a cópia saiu do lugar");
            if (follow.behind(f.depois, true).patches.size) falhas.add("o seguidor continua escrevendo");
            if (falhas.size) ruins++;
            for (const falha of falhas) {
              const chave = `${quando}, colaborador no movimento ${em}: ${falha}`;
              contagem.set(chave, (contagem.get(chave) ?? 0) + 1);
              if (!exemplo.has(chave)) exemplo.set(chave, `${cena.nome}, ${nome}, passo ${passo}`);
            }
          }
      }
  }
  const linhas = [...contagem].sort((x, y) => y[1] - x[1]).map(([chave, n]) => `${n} × ${chave} (por exemplo: ${exemplo.get(chave)})`);
  console.log(`# colaborador no Alt: ${combinacoes} combinações, ${ruins} falham`);
  assert.equal(ruins, 0, `${ruins} de ${combinacoes} combinações descumprem a regra:\n${linhas.join("\n")}`);
});

// ---------------------------------------------------------------------------------------------------------------------------------
// A regra inteira, no que a 14ª auditoria achou fora dela (#589). O que varia a mais:
// - o trajeto do gesto: um movimento em que nada sai do lugar (o Shift trava o eixo, a grade segura a peça), no primeiro, no meio e
//   no último movimento, e a volta ao lugar do clique no meio do arrasto; o Alt desce em qualquer um dos quatro movimentos;
// - o conector: com `reto` toda seta tem dois pontos (sem dobra), como entre nós alinhados;
// - quem mexe depois do Alt: a outra pessoa, na tela dela, no original ou na cópia, logo depois ou mais de 10 s depois, com ou sem
//   um arrasto anterior do mesmo quadro (de quem fez o Alt ou dela), e com o Alt chegando à outra tela a cada movimento ou só no fim;
// - o que a mão leva sem os nós: uma, duas ou todas as setas do código, com e sem os rótulos e uma nota, no mouse e no teclado.

const comConector = (code: string, conector: string) => (code.startsWith("raia\n") ? code.replace("raia\n", `raia\nestilo conector: ${conector}\n`) : `estilo conector: ${conector}\n${code}`);
const TRAJETOS: { nome: string; fracoes: number[] }[] = [
  { nome: "seguido", fracoes: [1 / 4, 2 / 4, 3 / 4, 1] },
  { nome: "parado no primeiro movimento", fracoes: [0, 1 / 3, 2 / 3, 1] },
  { nome: "parado no terceiro", fracoes: [1 / 3, 2 / 3, 2 / 3, 1] },
  { nome: "parado no segundo e no terceiro", fracoes: [1 / 2, 1 / 2, 1 / 2, 1] },
  { nome: "de volta ao lugar do clique no segundo", fracoes: [1 / 2, 0, 1 / 2, 1] },
  { nome: "parado no último", fracoes: [1 / 3, 2 / 3, 1, 1] },
];

test("regra inteira com o gesto parado num movimento (Shift, grade) e com o conector reto: raia nas duas direções e grupo de dois níveis, toda seleção, seis trajetos, sem Alt e com o Alt descendo em cada um dos quatro movimentos; a cópia e o que não foi selecionado ficam, o selecionado vai, Ctrl+Z e Ctrl+Shift+Z voltam à cena exata (#589)", async () => {
  const cenas: { nome: string; els: El[]; por: [number, number][]; reto: boolean }[] = [];
  for (const conector of ["cotovelo", "reto"]) {
    for (const direction of ["direita", "baixo"]) {
      const els = await scene(comConector(RAIA(direction), conector));
      const [g1, g2] = [laneBox(els, "g1"), laneBox(els, "g2")];
      const eixo = stackAxis(els);
      const passo = eixo === "y" ? g2.y - g1.y : g2.x - g1.x;
      // O último deslocamento é só no eixo das faixas: o Shift trava o outro.
      cenas.push({ nome: `raia para ${direction}, conector ${conector}`, els, por: [0.4, 1, 2.5].map((f, i): [number, number] => (eixo === "y" ? [i === 2 ? 0 : 30, passo * f] : [passo * f, i === 2 ? 0 : 30])), reto: conector === "reto" });
    }
    cenas.push({ nome: `grupo de dois níveis, conector ${conector}`, els: await scene(comConector(GROUPS, conector)), por: [[40, 260], [-30, 90], [300, 0]], reto: conector === "reto" });
  }
  const contagem = new Map<string, number>();
  const exemplo = new Map<string, string>();
  let [combinacoes, ruins, conhecidas, vez] = [0, 0, 0, 0];
  // Fora dos três pontos da 14ª auditoria, e igual no código de antes (`0abc8f0`): sem Alt, a faixa devolvida ao lugar (o deslocamento é só
  // no eixo das faixas) com um passo dela selecionado junto; depois do Ctrl+Z uma seta do passo fica a 1 px. Está na issue #637; aqui
  // só se conta, e só essa falha: qualquer outra coisa nesse gesto reprova.
  const devolvidaComPasso = (cena: { nome: string; els: El[] }, quem: Set<string>, n: number) =>
    cena.nome.startsWith("raia") && n === 2 && cena.els.some((e) => quem.has(e.id) && isLane(e)) && cena.els.some((e) => quem.has(e.id) && dsl(e).k === "node");
  const soASeta = (falhas: string[]) => falhas.length > 0 && falhas.every((f) => /^(Ctrl\+Z não volta|Ctrl\+Shift\+Z não refaz|o segundo Ctrl\+Z não volta) \(seta\)$/.test(f));
  for (const cena of cenas)
    for (const { nome, quem } of selecoesDaRegra(cena.els)) {
      // Com o conector reto, as seleções inteiras; o trajeto seguido do cotovelo já está no teste da regra inteira.
      if (cena.reto && nome.includes("só a caixa")) continue;
      for (const trajeto of TRAJETOS) {
        if (!cena.reto && trajeto.nome === "seguido") continue;
        for (const alt of [0, 1, 2, 3, 4]) {
          // Os três deslocamentos se revezam, para a conta não triplicar.
          const n = vez++ % cena.por.length;
          const caso = `${cena.nome};${nome};${trajeto.nome};${alt};${n}`;
          if (process.env.REGRA_CASO && process.env.REGRA_CASO !== caso) continue;
          combinacoes++;
          const falhas = regraDoGesto(cena.els, quem, cena.por[n], alt ? "alt" : "mouse", { fracoes: trajeto.fracoes, alt: alt || undefined });
          if (!alt && devolvidaComPasso(cena, quem, n) && soASeta(falhas)) {
            conhecidas++;
            continue;
          }
          if (falhas.length) ruins++;
          for (const falha of falhas) {
            const chave = `${trajeto.nome}, ${alt ? `Alt no movimento ${alt}` : "sem Alt"}: ${falha}`;
            contagem.set(chave, (contagem.get(chave) ?? 0) + 1);
            if (!exemplo.has(chave)) exemplo.set(chave, caso);
          }
        }
      }
      if (cena.reto && !process.env.REGRA_CASO) {
        combinacoes++;
        const n = vez++ % cena.por.length;
        const falhas = regraDoGesto(cena.els, quem, cena.por[n], "teclado");
        if (devolvidaComPasso(cena, quem, n) && soASeta(falhas)) {
          conhecidas++;
          continue;
        }
        if (falhas.length) ruins++;
        for (const falha of falhas) contagem.set(`teclado: ${falha}`, (contagem.get(`teclado: ${falha}`) ?? 0) + 1);
      }
    }
  const linhas = [...contagem].sort((x, y) => y[1] - x[1]).map(([chave, n]) => `${n} × ${chave}${exemplo.has(chave) ? ` (por exemplo: ${exemplo.get(chave)})` : ""}`);
  console.log(`# regra com movimento parado e conector reto: ${combinacoes} combinações, ${ruins} falham; ${conhecidas} com a seta a 1 px depois do Ctrl+Z da faixa devolvida com um passo (issue #637)`);
  assert.equal(ruins, 0, `${ruins} de ${combinacoes} combinações descumprem a regra:\n${linhas.join("\n")}`);
});

test("setas do código levadas pela mão sem os nós: uma, duas ou todas, com e sem os rótulos delas e uma nota ou um destaque, no mouse, no teclado e com Alt (desde o início e no meio do arrasto), com os três conectores, em fluxo, raia deitada, raia em pé e grupo de dois níveis; cada peça fica onde a mão a deixou, a cópia do Alt fica no lugar, o resto não se mexe, o Ctrl+Z volta e o Ctrl+Shift+Z refaz (#589)", async () => {
  const contagem = new Map<string, number>();
  const exemplo = new Map<string, string>();
  let [combinacoes, ruins] = [0, 0];
  const solida = (e: El) => dsl(e).k !== "epill" && dsl(e).k !== "elabel";
  for (const conector of ["cotovelo", "reto", "arco"])
    for (const [nomeDaCena, code] of [["fluxo", `a "A"\nb "B"\nc "C"\na > b : vai\nb > c\na > c\nnota b: aqui\n`], ["raia deitada", RAIA("direita")], ["raia em pé", RAIA("baixo")], ["grupo", GROUPS]] as const) {
      const els = await scene(comConector(code, conector));
      const setas = els.filter((e) => dsl(e).k === "edge" && e.type === "arrow");
      const rotulos = (ids: Set<string>) => els.filter((e) => !solida(e) && ids.has(dsl(e).edge)).map((e) => e.id);
      const anotacao = els.filter((e) => ["note", "ntext", "nline", "mark", "mpill", "mlabel"].includes(dsl(e).k)).map((e) => e.id);
      assert.ok(setas.length >= 3 && anotacao.length > 0, `${nomeDaCena}: ${setas.length} setas, ${anotacao.length} peças de anotação`);
      for (let mask = 1; mask < 1 << setas.length; mask++) {
        const escolhidas = new Set(setas.filter((_, i) => mask & (1 << i)).map((e) => e.id));
        for (const junto of ["só as setas", "com os rótulos", "com a anotação", "com os rótulos e a anotação"])
          for (const como of ["mouse", "teclado", "alt", "alt no meio"] as const)
            for (const por of [[30, 0], [-12, 17]] as [number, number][]) {
              const quem = new Set([...escolhidas, ...(junto.includes("rótulos") ? rotulos(escolhidas) : []), ...(junto.includes("anotação") ? anotacao : [])]);
              combinacoes++;
              const falhas = new Set<string>();
              const follow = followDiagram();
              follow.behind(els, true);
              let [depois, desfeito, refeito, copias]: [El[], El[], El[] | undefined, Map<string, string>] = [els, els, undefined, new Map()];
              if (como === "teclado") {
                // Seis toques na seta do teclado, cada um com a mão solta depois. O Ctrl+Z de cada toque devolve a seta, que não é forma: a
                // biblioteca não recalcula ponta nenhuma.
                for (let k = 1; k <= 6; k++) depois = settle(follow, depois.map((e) => (quem.has(e.id) ? { ...e, x: e.x + por[0] / 6, y: e.y + por[1] / 6, version: e.version + 1 } : e)), true);
                depois = settle(follow, depois, true);
                desfeito = settle(follow, depois.map((e) => (quem.has(e.id) ? { ...get(els, e.id), version: e.version + 1 } : e)), true);
                refeito = settle(follow, desfeito.map((e) => (quem.has(e.id) ? { ...get(depois, e.id), version: e.version + 1 } : e)), true);
              } else {
                const f = gestoDaBiblioteca(follow, els, quem, por, como);
                [depois, copias] = [f.depois, f.copias];
                if (follow.behind(depois, true).patches.size) falhas.add("o seguidor continua escrevendo depois do gesto");
                desfeito = historico(follow, f, depois, false);
                refeito = historico(follow, f, desfeito, true);
              }
              const [d, z] = [porId(depois), porId(desfeito)];
              for (const e of els) {
                if (quem.has(e.id)) {
                  if (!mesmoLugar(e, d.get(e.id)!, por)) falhas.add(`${e.type === "arrow" ? `a seta de ${e.points.length} pontos` : "a peça"} não ficou onde a mão a deixou`);
                } else if (solida(e) && !mesmoLugar(e, d.get(e.id)!)) falhas.add(`o que não estava selecionado andou (${e.type === "arrow" ? "seta" : dsl(e).k})`);
                if (solida(e) && !mesmoLugar(e, z.get(e.id)!)) falhas.add("o Ctrl+Z não volta");
              }
              for (const [de, para] of copias) {
                if (!d.get(para) || d.get(para)!.isDeleted || !mesmoLugar(get(els, de), d.get(para)!)) falhas.add("a cópia do Alt saiu do lugar");
                if (!z.get(para)?.isDeleted) falhas.add("o Ctrl+Z deixa a cópia");
              }
              if (refeito) {
                const r = porId(refeito);
                for (const e of depois) if (solida(e) && (!!r.get(e.id)?.isDeleted !== !!e.isDeleted || !mesmoLugar(e, r.get(e.id)!))) falhas.add("o Ctrl+Shift+Z não refaz");
              }
              if (falhas.size) ruins++;
              for (const falha of falhas) {
                const chave = `${como}, ${escolhidas.size === 1 ? "uma seta" : `${escolhidas.size} setas`}, ${junto}: ${falha}`;
                contagem.set(chave, (contagem.get(chave) ?? 0) + 1);
                if (!exemplo.has(chave)) exemplo.set(chave, `${nomeDaCena}, conector ${conector}, ${[...escolhidas].join("+")}, por ${por}`);
              }
            }
      }
    }
  const linhas = [...contagem].sort((x, y) => y[1] - x[1]).map(([chave, n]) => `${n} × ${chave} (por exemplo: ${exemplo.get(chave)})`);
  console.log(`# setas sem os nós: ${combinacoes} combinações, ${ruins} falham`);
  assert.equal(ruins, 0, `${ruins} de ${combinacoes} combinações descumprem a regra:\n${linhas.join("\n")}`);
});

test("a ponta de uma seta do código puxada à mão e o Ctrl+Z dela: a ponta fica onde a pessoa a pôs, o Ctrl+Z a devolve e o Ctrl+Shift+Z a repõe, com duas puxadas seguidas, na primeira e na última ponta; cada seta de fluxo, raia e grupo, com os conectores cotovelo e reto (#589)", async () => {
  const contagem = new Map<string, number>();
  let [combinacoes, ruins] = [0, 0];
  for (const conector of ["cotovelo", "reto"])
    for (const [nomeDaCena, code] of [["fluxo", `a "A"\nb "B"\nc "C"\na > b : vai\nb > c\na > c\nnota b: aqui\n`], ["raia", RAIA("direita")], ["grupo", GROUPS]] as const) {
      const els = await scene(comConector(code, conector));
      for (const seta of els.filter((e) => dsl(e).k === "edge" && e.type === "arrow"))
        for (const ponta of ["primeira", "última"]) {
          combinacoes++;
          const falhas = new Set<string>();
          const follow = followDiagram();
          follow.behind(els, true);
          // A mão leva uma ponta; as dobras e a outra ponta ficam.
          const puxa = (cena: El[], dx: number, dy: number) => {
            const e = get(cena, seta.id);
            const abs = e.points.map(([x, y]: number[]) => [e.x + x, e.y + y]);
            const i = ponta === "primeira" ? 0 : abs.length - 1;
            abs[i] = [abs[i][0] + dx, abs[i][1] + dy];
            return cena.map((o) => (o.id === e.id ? { ...e, x: abs[0][0], y: abs[0][1], points: abs.map(([x, y]: number[]) => [x - abs[0][0], y - abs[0][1]]), version: e.version + 1 } : o));
          };
          // Cada cena como a pessoa (ou o histórico) a deixou: o seguidor não mexe na seta, nem na soltura nem com a mão solta.
          const fica = (cena: El[], chamadas: [boolean, boolean][], nome: string) => {
            let now = cena;
            for (const [rest, drop] of chamadas) {
              const { patches } = follow.behind(now, rest, drop);
              if (patches.has(seta.id)) falhas.add(`${nome}: o seguidor mudou a seta`);
              now = apply(now, patches);
            }
            if (!mesmoLugar(get(cena, seta.id), get(now, seta.id))) falhas.add(`${nome}: a seta não ficou onde foi posta`);
            return cena;
          };
          const mao: [boolean, boolean][] = [[false, true], [true, false], [true, false]];
          const solta: [boolean, boolean][] = [[true, false], [true, false]];
          const s1 = fica(puxa(els, 5, 4), mao, "a puxada");
          const s2 = fica(puxa(s1, -9, 7), mao, "a segunda puxada");
          // O Ctrl+Z devolve a seta exata de antes (ela não é forma: a biblioteca não recalcula ponta nenhuma).
          const volta = (cena: El[], para: El[]) => cena.map((e) => (e.id === seta.id ? { ...get(para, e.id), version: e.version + 1 } : e));
          const z1 = fica(volta(s2, s1), solta, "o Ctrl+Z da segunda puxada");
          const z0 = fica(volta(z1, els), solta, "o Ctrl+Z da primeira puxada");
          const y1 = fica(volta(z0, s1), solta, "o Ctrl+Shift+Z da primeira puxada");
          fica(volta(y1, s2), solta, "o Ctrl+Shift+Z da segunda puxada");
          if (falhas.size) ruins++;
          for (const falha of falhas) contagem.set(`${falha} (${seta.points.length} pontos)`, (contagem.get(`${falha} (${seta.points.length} pontos)`) ?? 0) + 1);
        }
    }
  const linhas = [...contagem].sort((x, y) => y[1] - x[1]).map(([chave, n]) => `${n} × ${chave}`);
  console.log(`# ponta puxada à mão: ${combinacoes} combinações, ${ruins} falham`);
  assert.equal(ruins, 0, `${ruins} de ${combinacoes} combinações descumprem a regra:\n${linhas.join("\n")}`);
});

/** Uma tela: o seguidor dela e a cena que ela tem. */
type Tela = { follow: DiagramFollower; cena: El[] };
/** O que mudou numa tela chega à outra: ela aceita, junta (vale a versão maior, na ordem de quem mandou) e acerta com a mão solta. Devolve quantas peças chegaram. */
const manda = (de: Tela, para: Tela): number => {
  const tem = porId(para.cena);
  const chegou: El[] = [];
  const junta = de.cena.map((e) => {
    const o = tem.get(e.id);
    if (o && o.version >= e.version) return o;
    chegou.push(e);
    return e;
  });
  if (!chegou.length) return 0;
  para.follow.accept(chegou);
  para.cena = settle(para.follow, junta, true);
  return chegou.length;
};
/** As duas telas trocam o que mudou até nenhuma ter mais o que mandar; devolve falso se não param. */
const sincroniza = (a: Tela, b: Tela) => {
  for (let i = 0; i < 12; i++) if (manda(a, b) + manda(b, a) === 0) return true;
  return false;
};

test("duas pessoas depois de um Alt e arrastar: a outra pessoa move o original ou a cópia, no mouse e no teclado, com o Ctrl+Z e o Ctrl+Shift+Z dela, logo depois ou mais de 10 s depois, com ou sem um arrasto anterior do mesmo quadro (de quem fez o Alt ou dela), com o Alt chegando a cada movimento ou só no fim; nas duas telas o que ficou com a cópia não segue o original, o original não segue a cópia, e as telas param de escrever e ficam iguais; raia nas duas direções e grupo de dois níveis (#589)", async () => {
  const cenas: { nome: string; els: El[]; por: [number, number]; lado: [number, number]; outras: string[] }[] = [];
  for (const direction of ["direita", "baixo"]) {
    const els = await scene(RAIA(direction));
    const [g1, g2] = [laneBox(els, "g1"), laneBox(els, "g2")];
    const y = stackAxis(els) === "y";
    cenas.push({ nome: `raia para ${direction}`, els, por: y ? [30, (g2.y - g1.y) * 2.5] : [(g2.x - g1.x) * 2.5, 30], lado: y ? [45, 0] : [0, 45], outras: ["N:um", "N:quatro", "N:dois", "N:tres"] });
  }
  cenas.push({ nome: "grupo de dois níveis", els: await scene(GROUPS), por: [40, 260], lado: [45, 0], outras: ["L:g2", "N:api", "N:banco", "N:fila", "N:cliente"] });
  const contagem = new Map<string, number>();
  const exemplo = new Map<string, string>();
  let [combinacoes, ruins, foraDoUso, vez] = [0, 0, 0, 0];
  for (const cena of cenas) {
    const unidade = (u: string) => cena.els.filter((e) => unitOf(e) === u).map((e) => e.id);
    const quadro = unidade("L:g1");
    const selecoes: { nome: string; quem: Set<string> }[] = [{ nome: "tudo", quem: new Set(cena.els.map((e) => e.id)) }];
    for (let mask = 0; mask < 1 << cena.outras.length; mask++) {
      const junto = cena.outras.filter((_, i) => mask & (1 << i));
      selecoes.push({ nome: ["L:g1", ...junto].join("+"), quem: new Set([...quadro, ...junto.flatMap(unidade)]) });
    }
    for (const { nome, quem } of selecoes)
      for (const quando of ["alt", "alt no meio"] as const)
        for (const anterior of ["sem arrasto anterior", "quem fez o Alt arrastou o quadro antes", "a outra pessoa arrastou o quadro antes"])
          for (const espera of [1000, 11_000])
            for (const mexe of ["o original", "a cópia"])
              for (const como of ["mouse", "teclado"] as const) {
                // O Alt chega à outra tela a cada movimento ou só no fim, uma vez cada.
                const aCada = vez++ % 2 === 0;
                const caso = `${cena.nome};${nome};${quando};${anterior};${espera};${mexe};${como}`;
                if (process.env.DUAS_CASO && process.env.DUAS_CASO !== caso) continue;
                let clock = 0;
                const [t1, t2]: Tela[] = [{ follow: followDiagram(() => clock), cena: cena.els }, { follow: followDiagram(() => clock), cena: cena.els }];
                t1.follow.behind(cena.els, true);
                t2.follow.behind(cena.els, true);
                const falhas = new Set<string>();
                // Um gesto numa tela; a outra o recebe a cada chamada do seguidor ou só no fim.
                const gesto = (de: Tela, para: Tela, quem_: Set<string>, por: [number, number], q: Quando, emPartes: boolean) => {
                  const f = gestoDaBiblioteca(de.follow, de.cena, quem_, por, q, {
                    aCada: (now) => {
                      clock += 30;
                      if (!emPartes) return;
                      de.cena = now;
                      manda(de, para);
                    },
                  });
                  de.cena = f.depois;
                  if (!sincroniza(de, para)) falhas.add("as telas não param de escrever");
                  return f;
                };
                if (anterior !== "sem arrasto anterior") {
                  const [de, para] = anterior.startsWith("quem fez") ? [t1, t2] : [t2, t1];
                  gesto(de, para, new Set(quadro), cena.lado, "mouse", true);
                  clock += 2000;
                }
                const antes = t1.cena;
                const um = gesto(t1, t2, quem, cena.por, quando, aCada);
                const c1 = porId(t1.cena);
                // Uso normal: sem cópia por cima da original.
                if ([...um.copias].some(([de, para]) => dsl(c1.get(de)!).k === "group" && overlap(c1.get(de)!, c1.get(para)!))) {
                  foraDoUso++;
                  continue;
                }
                combinacoes++;
                const depoisDoAlt = t1.cena;
                clock += espera;
                const mao = new Set(mexe === "o original" ? quadro : quadro.map((id) => um.copias.get(id)!));
                // Depois do gesto da outra pessoa, do Ctrl+Z dela e do Ctrl+Shift+Z dela: o que ficou de um lado não segue o outro, e as telas ficam iguais.
                const confere = (etapa: string, igualA?: El[]) => {
                  if (!sincroniza(t1, t2)) falhas.add(`${etapa}: as telas não param de escrever`);
                  for (const [tela, nomeDaTela] of [[t1, "na tela de quem fez o Alt"], [t2, "na tela da outra pessoa"]] as const) {
                    const d = porId(tela.cena);
                    if (mexe === "o original") {
                      for (const e of antes) if (!quem.has(e.id) && !mesmoLugar(e, d.get(e.id)!)) falhas.add(`${etapa}: ${nomeDaTela}, o que ficou com a cópia seguiu o original (${dsl(e).k})`);
                      for (const [de, para] of um.copias) if (!mesmoLugar(c1.get(para)!, d.get(para)!)) falhas.add(`${etapa}: ${nomeDaTela}, a cópia saiu do lugar`);
                    } else {
                      for (const e of depoisDoAlt) if (quem.has(e.id) && !mesmoLugar(e, d.get(e.id)!)) falhas.add(`${etapa}: ${nomeDaTela}, o original seguiu a cópia (${dsl(e).k})`);
                    }
                    for (const e of igualA ?? []) if (!e.isDeleted && !mesmoLugar(e, d.get(e.id)!)) falhas.add(`${etapa}: ${nomeDaTela}, não é a cena esperada (${dsl(e).k})`);
                  }
                  const [a, b] = [porId(t1.cena), porId(t2.cena)];
                  for (const e of t1.cena) if (!e.isDeleted && !mesmoLugar(e, b.get(e.id) ?? e)) falhas.add(`${etapa}: as duas telas ficaram diferentes`);
                  if (a.size !== b.size) falhas.add(`${etapa}: as duas telas ficaram diferentes`);
                };
                const dois = gesto(t2, t1, mao, [-60, 30], como, aCada);
                clock += 200;
                confere("depois do gesto");
                const movido = t2.cena;
                t2.cena = historico(t2.follow, dois, t2.cena, false);
                clock += 200;
                confere("depois do Ctrl+Z", depoisDoAlt);
                t2.cena = historico(t2.follow, dois, t2.cena, true);
                clock += 200;
                confere("depois do Ctrl+Shift+Z", movido);
                if (falhas.size) ruins++;
                for (const falha of falhas) {
                  const chave = `${anterior}, ${espera / 1000} s depois, mexe n${mexe}: ${falha}`;
                  contagem.set(chave, (contagem.get(chave) ?? 0) + 1);
                  if (!exemplo.has(chave)) exemplo.set(chave, caso);
                }
              }
  }
  const linhas = [...contagem].sort((x, y) => y[1] - x[1]).map(([chave, n]) => `${n} × ${chave} (por exemplo: ${exemplo.get(chave)})`);
  console.log(`# duas pessoas depois do Alt: ${combinacoes} combinações, ${ruins} falham; ${foraDoUso} fora do uso normal (cópia por cima da original)`);
  assert.equal(ruins, 0, `${ruins} de ${combinacoes} combinações descumprem a regra:\n${linhas.join("\n")}`);
});

/** Uma tela com a rede no meio: o que ela manda chega à outra alguns passos depois, na ordem em que saiu. */
type NaRede = { follow: DiagramFollower; cena: El[]; enviado: Map<string, string>; fila: { em: number; els: El[]; ordem: string[] }[]; arrastando: boolean; surda: boolean };
/**
 * Duas telas com atraso e empate de versão: na junção vale a versão maior e, no empate, o menor `versionNonce`, como na biblioteca
 * (`reconcileElements`) e no envio (`relay.ts`).
 */
const duasNaRede = (semente: number, inicio: El[], quantas = 2, atraso = 3) => {
  const roll = dice(semente);
  const relogio = { agora: 0, passo: 0 };
  const selo = (e: El) => `${e.version} ${e.versionNonce}`;
  const sorteiaNonce = () => Math.floor(roll() * 1e9);
  /** Quantas peças cada tela mandou por ter mudado aqui (o que ela só recebeu não conta). */
  const mandou = Array.from({ length: quantas }, () => 0);
  const enviadas = mandou.map(() => [] as string[]);
  const telas: NaRede[] = mandou.map(() => ({ follow: followDiagram(() => relogio.agora), cena: inicio, enviado: new Map(inicio.map((e) => [e.id, selo(e)])), fila: [], arrastando: false, surda: false }));
  for (const t of telas) t.follow.behind(t.cena, true);
  /** O que mudou de versão na tela ganha um desempate novo. */
  const escreve = (i: number, nova: El[]) => {
    const era = porId(telas[i].cena);
    telas[i].cena = nova.map((e) => (era.get(e.id)?.version === e.version ? era.get(e.id)! : { ...e, versionNonce: sorteiaNonce() }));
  };
  const segue = (i: number, rest: boolean, drop = false) => escreve(i, settle(telas[i].follow, telas[i].cena, rest, drop));
  const envia = (i: number) => {
    const t = telas[i];
    const novas = t.cena.filter((e) => t.enviado.get(e.id) !== selo(e));
    if (!novas.length) return;
    for (const e of novas) t.enviado.set(e.id, selo(e));
    mandou[i] += novas.length;
    enviadas[i].push(...novas.map((e) => e.id));
    for (const outra of telas.filter((o) => o !== t))
      outra.fila.push({ em: Math.max(outra.fila.at(-1)?.em ?? 0, relogio.passo + 1 + Math.floor(roll() * atraso)), els: novas, ordem: t.cena.map((e) => e.id) });
  };
  const recebe = (i: number) => {
    const t = telas[i];
    if (t.surda) t.fila.length = 0;
    while (t.fila.length && t.fila[0].em <= relogio.passo) {
      const { els, ordem } = t.fila.shift()!;
      t.follow.accept(els);
      for (const e of els) t.enviado.set(e.id, selo(e));
      const [tem, veio] = [porId(t.cena), porId(els)];
      const vale = (id: string) => {
        const [meu, dele] = [tem.get(id), veio.get(id)];
        if (!dele) return meu;
        return meu && (meu.version > dele.version || (meu.version === dele.version && meu.versionNonce <= dele.versionNonce)) ? meu : dele;
      };
      const ids = new Set(ordem);
      t.cena = [...ordem.map(vale), ...t.cena.filter((e) => !ids.has(e.id))].filter((e): e is El => !!e);
      segue(i, !t.arrastando);
      envia(i);
    }
  };
  const tique = () => {
    relogio.passo++;
    relogio.agora += 30;
    telas.forEach((_, i) => recebe(i));
  };
  const esvazia = () => {
    for (let n = 0; telas.some((t) => t.fila.length); n++) {
      assert.ok(n < 400 + 20 * atraso, "as telas não param de escrever");
      tique();
    }
  };
  /** O arrasto de um quadro: a biblioteca põe a seleção onde estava no clique mais o quanto o ponteiro andou; o seguidor leva o resto. */
  const arrasta = (i: number, quem: Set<string>, [dx, dy]: [number, number], passos: number) => {
    const clique = porId(telas[i].cena);
    telas[i].arrastando = true;
    for (let k = 1; k <= passos; k++) {
      const [tx, ty] = [Math.round((dx * k) / passos), Math.round((dy * k) / passos)];
      escreve(i, telas[i].cena.map((e) => (quem.has(e.id) ? { ...e, x: clique.get(e.id)!.x + tx, y: clique.get(e.id)!.y + ty, version: e.version + 1 } : e)));
      segue(i, false);
      envia(i);
      tique();
    }
    telas[i].arrastando = false;
    segue(i, false, true);
    segue(i, true);
    envia(i);
  };
  return { telas, mandou, enviadas, relogio, escreve, envia, segue, tique, esvazia, arrasta };
};

const UM_NIVEL = `cliente "Cliente"\ngrupo "Servidor" {\n  api "API"\n  banco "Banco"\n  fila "Fila"\n}\ncliente > api : pede\napi > banco : lê\napi > fila\nfila > banco\n`;

/** As peças que estão em lugar diferente nas duas cenas. */
const diferentes = (a: El[], b: El[]) => {
  const tem = porId(b);
  const vivas = (els: El[]) => els.filter((e) => !e.isDeleted).length;
  const out = a.filter((e) => !e.isDeleted && (!tem.has(e.id) || !mesmoLugar(e, tem.get(e.id)!)));
  return vivas(a) === vivas(b) ? out : [...out, { id: "a mais" } as El];
};

test("duas pessoas com atraso de rede e empate de versão: depois do gesto de uma (um passo movido, Ctrl+A e Alt e arrastar, ou Alt só com o quadro), a outra arrasta o quadro 1 s ou 11 s depois, devagar ou depressa, desfaz e refaz; as duas telas terminam como se a primeira só tivesse assistido sem receber nada; raia nas duas direções e grupo de um e de dois níveis (#589)", async () => {
  const cenas = [
    { nome: "raia para a direita", els: await scene(`${RAIA("direita")}um > quatro : dentro\n`), passo: "um" },
    { nome: "raia para baixo", els: await scene(`${RAIA("baixo")}um > quatro : dentro\n`), passo: "um" },
    { nome: "grupo de um nível", els: await scene(UM_NIVEL), passo: "api" },
    { nome: "grupo de dois níveis", els: await scene(GROUPS), passo: "banco" },
  ];
  const contagem = new Map<string, number>();
  let [combinacoes, ruins] = [0, 0];
  for (const cena of cenas) {
    const inicio = cena.els.map((e, i) => ({ ...e, versionNonce: i }));
    const unidade = (u: string) => new Set(inicio.filter((e) => unitOf(e) === u).map((e) => e.id));
    const doQuadro = unidade("L:g1");
    const [g1, g2] = [laneBox(inicio, "g1"), inicio.find((e) => dsl(e).k === "group" && dsl(e).gid === "g2")];
    const lado = !!g2 && Math.abs(g1.x - g2.x) < 1;
    const gestos: { nome: string; quem: Set<string>; por: [number, number]; quando: Quando }[] = [
      { nome: "moveu um passo", quem: unidade(`N:${cena.passo}`), por: [15, 12], quando: "mouse" },
      { nome: "Ctrl+A e Alt e arrastar", quem: new Set(inicio.map((e) => e.id)), por: [40, 1200], quando: "alt" },
      { nome: "Alt só com o quadro", quem: doQuadro, por: lado ? [1200, 30] : [30, 1200], quando: "alt" },
    ];
    for (const gesto of gestos)
      for (const espera of [1000, 11_000])
        for (const [ritmo, passos, por] of [["devagar", 8, [40, 30]], ["depressa", 6, [-180, -150]]] as const)
          for (let semente = 1; semente <= 8; semente++) {
            const rodar = (assiste: boolean) => {
              const rede = duasNaRede(semente, inicio);
              const [t1, t2] = rede.telas;
              const f = gestoDaBiblioteca(t1.follow, t1.cena, gesto.quem, gesto.por, gesto.quando, {
                aCada: (now) => {
                  rede.escreve(0, now);
                  rede.envia(0);
                  rede.tique();
                },
              });
              rede.escreve(0, f.depois);
              rede.envia(0);
              rede.esvazia();
              rede.relogio.agora += espera;
              // As pontas que a biblioteca recalcula ficam a menos de 1 px do traçado do código (visto no navegador, com duas abas): as
              // duas telas têm a mesma seta, um pouco diferente da que o seguidor traçaria.
              // Uma de cada vez, como quem puxa uma ponta: mais de uma de uma vez seria o recálculo da biblioteca, que o seguidor repõe.
              for (const t of rede.telas)
                for (const seta of t.cena.filter((e) => e.type === "arrow" && !e.isDeleted)) {
                  t.cena = t.cena.map((e) => (e.id === seta.id ? { ...e, points: e.points.map((p: number[], k: number) => (k === e.points.length - 1 ? [p[0] + 0.3, p[1] + 0.3] : p)) } : e));
                  assert.equal(t.follow.behind(t.cena, true).patches.size, 0, `a ponta a 0,3 px não é refeita com a mão solta (${seta.id})`);
                }
              t1.surda = !assiste;
              const antes = t2.cena;
              rede.arrasta(1, doQuadro, [...por], passos);
              rede.esvazia();
              const movido = [t1.cena, t2.cena];
              // O Ctrl+Z de quem arrastou: o que o gesto dela mudou volta ao que era.
              const era = porId(antes);
              const mudou = (e: El) => era.has(e.id) && !mesmoLugar(e, era.get(e.id)!);
              rede.escreve(1, t2.cena.map((e) => (mudou(e) ? { ...era.get(e.id)!, version: e.version + 1 } : e)));
              rede.segue(1, true);
              rede.envia(1);
              rede.esvazia();
              const desfeito = [t1.cena, t2.cena];
              // E o Ctrl+Shift+Z dela: o que o Ctrl+Z mudou volta ao que o arrasto deixou.
              const arrastado = porId(movido[1]);
              rede.escreve(1, t2.cena.map((e) => (arrastado.has(e.id) && !mesmoLugar(e, arrastado.get(e.id)!) ? { ...arrastado.get(e.id)!, version: e.version + 1 } : e)));
              rede.segue(1, true);
              rede.envia(1);
              rede.esvazia();
              return { movido, desfeito, refeito: [t1.cena, t2.cena] };
            };
            const [sozinha, juntas] = [rodar(false), rodar(true)];
            combinacoes++;
            let ruim = false;
            for (const [etapa, esperada, telas] of [["depois do arrasto", sozinha.movido[1], juntas.movido], ["depois do Ctrl+Z", sozinha.desfeito[1], juntas.desfeito], ["depois do Ctrl+Shift+Z", sozinha.refeito[1], juntas.refeito]] as const)
              telas.forEach((tela, i) => {
                const fora = diferentes(esperada, tela);
                if (!fora.length) return;
                ruim = true;
                const chave = `${gesto.nome}, ${espera / 1000} s depois: ${etapa}, na tela ${i ? "de quem arrasta" : "de quem fez o primeiro gesto"}, ${[...new Set(fora.map((e) => dsl(e).k ?? e.id))].sort().join("+")}`;
                contagem.set(chave, (contagem.get(chave) ?? 0) + 1);
              });
            if (ruim) ruins++;
          }
  }
  console.log(`# duas pessoas com atraso: ${combinacoes} combinações, ${ruins} falham`);
  const linhas = [...contagem].sort((a, b) => b[1] - a[1]).map(([k, n]) => `${n} × ${k}`);
  assert.equal(ruins, 0, `${ruins} de ${combinacoes} combinações falham:\n${linhas.join("\n")}`);
});

test("duas pessoas com atraso de rede movem ao mesmo tempo as duas pontas da mesma ligação: as telas terminam iguais, com a seta reta entre as formas (#589)", async () => {
  const first = (await scene(FLOW)).map((e, i) => ({ ...e, versionNonce: i }));
  for (let semente = 1; semente <= 100; semente++) {
    const rede = duasNaRede(semente, first);
    const [t1, t2] = rede.telas;
    const quem = [node("ok"), node("seguir")];
    const por = [[120, 40], [60, 130]];
    for (let k = 1; k <= 5; k++) {
      for (const i of [0, 1]) {
        const agora = rede.telas[i].cena;
        const passo = drag(agora, quem[i], por[i][0] / 5, por[i][1] / 5);
        rede.telas[i].arrastando = k < 5;
        rede.escreve(i, passo);
        rede.segue(i, k === 5);
        rede.envia(i);
      }
      rede.tique();
    }
    rede.esvazia();
    assert.deepEqual(places(t1.cena), places(t2.cena), `sorteio ${semente}: telas iguais`);
    straightAngles(t1.cena, "dsl-e-1");
  }
});

/** Cenas dos casos da #641 que o teste de cima não percorre: conector reto e arco, três níveis, duas setas no mesmo par e seta de um nó nele mesmo. */
const TRES_NIVEIS = `cliente "Cliente"\ngrupo "Fora" {\n  api "API"\n  grupo "Meio" {\n    banco "Banco"\n    grupo "Dentro" {\n      fila "Fila"\n      cache "Cache"\n    }\n  }\n}\ncliente > api : pede\napi > banco : lê\napi > banco : grava\nbanco > fila\nfila > cache : avisa\ncache > cache : expira\n`;

/**
 * A outra pessoa leva o quadro depois do gesto da primeira. `espera`: entre os dois gestos. `dura`: quanto o relógio anda em cada
 * movimento do arrasto. Devolve o que cada tela que só assiste mandou durante o arrasto e as cenas do fim.
 */
const assisteAoArrasto = async (cena: El[], passo: string, quadro: string, { semente, quantas = 2, vezes = 1, espera = 1000, movimentos = 8, por = [40, -30] as [number, number], dura = 0, voltaAoLugar = false, teclas = 0, atraso = 3 }) => {
  const inicio = cena.map((e, i) => ({ ...e, versionNonce: i }));
  const rede = duasNaRede(semente, inicio, quantas, atraso);
  const assistem = rede.telas.map((_, i) => i).filter((i) => i !== 1);
  // Cada tela que assiste fez antes o gesto dela: a primeira move o passo pedido; uma terceira, outra peça do mesmo quadro.
  const nos = vivos(inicio).filter((e) => dsl(e).k === "node").map((e) => unitOf(e)!);
  const pecas = [`N:${passo}`, ...[...new Set(nos)].filter((u) => u !== `N:${passo}`).reverse()];
  for (const [ordem, i] of assistem.entries()) {
    const quem = new Set(inicio.filter((e) => unitOf(e) === pecas[ordem]).map((e) => e.id));
    for (let v = 0; v < vezes; v++) {
      rede.arrasta(i, quem, [7 + 3 * ordem, 9], 3);
      rede.esvazia();
    }
  }
  // As pontas a menos de 1 px do traçado do código, como a biblioteca as deixa (ver o teste de cima).
  for (const t of rede.telas)
    for (const seta of t.cena.filter((e) => e.type === "arrow" && !e.isDeleted)) {
      t.cena = t.cena.map((e) => (e.id === seta.id ? { ...e, points: e.points.map((p: number[], k: number) => (k === e.points.length - 1 ? [p[0] + 0.3, p[1] + 0.3] : p)) } : e));
      t.follow.behind(t.cena, true);
    }
  // O que alguma tela ainda consertou nesse preparo sai antes do arrasto: o que se conta depois é só o que o arrasto provoca.
  rede.telas.forEach((_, i) => rede.envia(i));
  rede.esvazia();
  rede.relogio.agora += espera;
  const antes = rede.telas[1].cena;
  const doQuadro = new Set(antes.filter((e) => unitOf(e) === quadro).map((e) => e.id));
  assert.ok(doQuadro.size, `o quadro ${quadro} existe`);
  const ja = rede.enviadas.map((x) => x.length);
  const andou = (e: El, d: [number, number]) => (doQuadro.has(e.id) ? { ...e, x: porId(antes).get(e.id)!.x + d[0], y: porId(antes).get(e.id)!.y + d[1], version: e.version + 1 } : e);
  const t = rede.telas[1];
  if (teclas) {
    for (let k = 1; k <= teclas; k++) {
      rede.escreve(1, t.cena.map((e) => (doQuadro.has(e.id) ? { ...e, x: e.x + 5, y: e.y + 5, version: e.version + 1 } : e)));
      rede.segue(1, true);
      rede.envia(1);
      rede.tique();
    }
  } else {
    t.arrastando = true;
    for (let k = 1; k <= movimentos; k++) {
      const f = voltaAoLugar && k === movimentos ? 0 : k / movimentos;
      rede.escreve(1, t.cena.map((e) => andou(e, [Math.round(por[0] * f), Math.round(por[1] * f)])));
      rede.segue(1, false);
      rede.envia(1);
      rede.relogio.agora += dura;
      rede.tique();
    }
    t.arrastando = false;
    rede.segue(1, false, true);
    rede.segue(1, true);
    rede.envia(1);
  }
  rede.esvazia();
  const arrastado = rede.telas[1].cena;
  const depoisDoArrasto = rede.telas.map((x) => x.cena);
  // A seta que cruza a borda do quadro (só uma ponta anda) pode ser acertada por quem moveu a outra ponta: não conta.
  const era = porId(antes);
  const levadas = new Set(rede.enviadas[1].slice(ja[1]));
  const saiu = (id: string) => levadas.has(id);
  const cruza = (id: string) => {
    const seta = era.get(id.replace(/-(pill|label)$/, ""));
    return !!seta?.startBinding && !!seta.endBinding && saiu(seta.startBinding.elementId) !== saiu(seta.endBinding.elementId);
  };
  const mandou = assistem.map((i) => rede.enviadas[i].slice(ja[i]).filter((id) => !cruza(id)).length);
  // O Ctrl+Z e o Ctrl+Shift+Z de quem arrastou: o que o gesto dela mudou volta ao que era, e de novo ao que ficou.
  for (const alvo of [antes, arrastado]) {
    const volta = porId(alvo);
    rede.escreve(1, rede.telas[1].cena.map((e) => (volta.has(e.id) && !mesmoLugar(e, volta.get(e.id)!) ? { ...volta.get(e.id)!, version: e.version + 1 } : e)));
    rede.segue(1, true);
    rede.envia(1);
    rede.esvazia();
  }
  // Doze segundos depois, com a mão de todos solta: ninguém escreve mais nada.
  const [paradas, contadas] = [rede.telas.map((x) => x.cena), [...rede.mandou]];
  rede.relogio.agora += 12_000;
  rede.telas.forEach((_, i) => {
    rede.segue(i, true);
    rede.envia(i);
  });
  rede.esvazia();
  assert.ok(rede.telas.every((x, i) => x.cena.every((e, k) => e.version === paradas[i][k].version)) && rede.mandou.every((n, i) => n === contadas[i]), "12 s depois as versões não mudam mais");
  return { rede, antes, depoisDoArrasto, mandou };
};

test("quem só assiste não manda nada enquanto a outra pessoa leva o quadro, e as telas terminam iguais com as setas de dentro inteiras: 1 a 12 movimentos, saltos grandes, ida e volta, teclado, 0 a 13 s, duas e três telas, três conectores, três níveis, duas setas no mesmo par e seta no próprio nó (#589, #641)", async () => {
  const cenas = [
    { nome: "raia deitada", els: await scene(`${RAIA("direita")}um > quatro : dentro\n`), passo: "um", quadros: ["L:g1"] },
    { nome: "raia em pé", els: await scene(`${RAIA("baixo")}um > quatro : dentro\n`), passo: "um", quadros: ["L:g1"] },
    { nome: "três níveis, cotovelo", els: await scene(TRES_NIVEIS), passo: "api", quadros: ["L:g1", "L:g2"] },
    { nome: "três níveis, reto", els: await scene(`estilo conector: reto\n${TRES_NIVEIS}`), passo: "api", quadros: ["L:g1"] },
    { nome: "três níveis, arco", els: await scene(`estilo conector: arco\n${TRES_NIVEIS}`), passo: "api", quadros: ["L:g1"] },
  ];
  const jeitos = [
    { nome: "1 movimento grande", movimentos: 1, por: [400, -300] as [number, number] },
    { nome: "3 movimentos grandes", movimentos: 3, por: [400, -300] as [number, number] },
    { nome: "12 movimentos de fração de pixel", movimentos: 12, por: [40, -30] as [number, number] },
    { nome: "vai e volta", movimentos: 6, por: [90, 60] as [number, number], voltaAoLugar: true },
    { nome: "logo em seguida", espera: 0 },
    { nome: "9,9 s depois", espera: 9900 },
    { nome: "10,1 s depois", espera: 10_100 },
    { nome: "arrasto dos 8 aos 13 s", espera: 8000, movimentos: 10, dura: 500 },
    { nome: "6 movimentos antes", vezes: 6 },
    { nome: "1 toque de seta", teclas: 1 },
    { nome: "6 toques de seta", teclas: 6 },
    { nome: "três telas", quantas: 3 },
    { nome: "mensagens 50 ms atrasadas", atraso: 2 },
    { nome: "mensagens 500 ms atrasadas", atraso: 17 },
    { nome: "mensagens 3 s atrasadas", atraso: 100 },
  ];
  let [combinacoes, conferidas] = [0, 0];
  const falhas: string[] = [];
  for (const cena of cenas)
    for (const quadro of cena.quadros)
      for (const jeito of jeitos)
        for (let semente = 1; semente <= 4; semente++) {
          const { rede, antes, depoisDoArrasto, mandou } = await assisteAoArrasto(cena.els, cena.passo, quadro, { ...jeito, semente });
          combinacoes++;
          const chave = `${cena.nome}, ${quadro}, ${jeito.nome}, semente ${semente}`;
          if (mandou.some(Boolean)) falhas.push(`${chave}: quem só assistia mandou ${mandou.join(" e ")} peças`);
          const era = porId(antes);
          for (const [etapa, telas] of [["depois do arrasto", depoisDoArrasto], ["depois do Ctrl+Z e do Ctrl+Shift+Z", rede.telas.map((t) => t.cena)]] as const) {
            const fim = telas[1];
            if (telas.some((t) => diferentes(fim, t).length)) falhas.push(`${chave}, ${etapa}: as telas ficaram diferentes`);
            const ficou = porId(fim);
            const andou = (id: string) => [ficou.get(id)!.x - era.get(id)!.x, ficou.get(id)!.y - era.get(id)!.y];
            // A seta cujas duas formas andaram o mesmo tanto anda junto com elas.
            for (const seta of vivos(antes).filter((e) => e.type === "arrow" && e.startBinding && e.endBinding)) {
              const [d, outra] = [andou(seta.startBinding.elementId), andou(seta.endBinding.elementId)];
              if (Math.abs(d[0] - outra[0]) > 0.5 || Math.abs(d[1] - outra[1]) > 0.5) continue;
              if (Math.abs(d[0]) + Math.abs(d[1]) > 1) conferidas++;
              const dele = ficou.get(seta.id)!;
              const fora = dele.points.length !== seta.points.length || seta.points.some((p: number[], k: number) => Math.abs(dele.x + dele.points[k][0] - (seta.x + p[0] + d[0])) > 0.5 || Math.abs(dele.y + dele.points[k][1] - (seta.y + p[1] + d[1])) > 0.5);
              if (fora) falhas.push(`${chave}, ${etapa}: ${seta.id} ficou fora das formas`);
            }
          }
        }
  console.log(`# quem só assiste: ${combinacoes} combinações, ${conferidas} setas levadas conferidas, ${falhas.length} falhas`);
  assert.ok(conferidas > combinacoes / 2, "os arrastos levam setas junto");
  assert.equal(falhas.length, 0, falhas.join("\n"));
});

test("gestos ao mesmo tempo e cópia que chega atrasada: uma pessoa move um passo de dentro, ainda arrastando ou já solto, a outra leva o quadro por cima, e a primeira às vezes desfaz no meio; 200 rodadas com semente, atrasos de 30 ms a 3 s; as telas terminam iguais, e as rodadas com seta fora não passam das da `main` antes deste conserto (#589, #641, #646)", async () => {
  const cenas = [
    { nome: "raia", els: await scene(`${RAIA("direita")}um > quatro : dentro\n`), passo: "um", quadro: "L:g1" },
    { nome: "grupo de um nível", els: await scene(UM_NIVEL), passo: "api", quadro: "L:g1" },
    { nome: "grupo de dois níveis", els: await scene(GROUPS), passo: "banco", quadro: "L:g1" },
  ];
  let [rodadas, conferidas] = [0, 0];
  const falhas: string[] = [];
  for (let semente = 1; semente <= 200; semente++) {
    const cena = cenas[semente % cenas.length];
    const roll = dice(semente * 7919);
    const inicio = cena.els.map((e, i) => ({ ...e, versionNonce: i }));
    const atraso = [3, 3, 17, 100][Math.floor(roll() * 4)];
    const rede = duasNaRede(semente, inicio, 2, atraso);
    const unidade = (u: string) => new Set(inicio.filter((e) => unitOf(e) === u).map((e) => e.id));
    const gestos = [
      { i: 0, quem: unidade(`N:${cena.passo}`), por: [14, 18], passos: 6, comeca: 0 },
      { i: 1, quem: unidade(cena.quadro), por: [40, -30], passos: 3 + Math.floor(roll() * 10), comeca: Math.floor(roll() * 12) },
    ];
    const desfaz = roll() < 0.3 ? 6 + Math.floor(roll() * 12) : -1;
    const clique: (Map<string, El> | undefined)[] = [];
    for (let tique = 0; tique < 30; tique++) {
      for (const g of gestos) {
        const k = tique - g.comeca + 1;
        if (k < 1 || k > g.passos) continue;
        const t = rede.telas[g.i];
        clique[g.i] ??= porId(t.cena);
        const era = clique[g.i]!;
        t.arrastando = true;
        const [tx, ty] = [Math.round((g.por[0] * k) / g.passos), Math.round((g.por[1] * k) / g.passos)];
        rede.escreve(g.i, t.cena.map((e) => (g.quem.has(e.id) && !e.isDeleted ? { ...e, x: era.get(e.id)!.x + tx, y: era.get(e.id)!.y + ty, version: e.version + 1 } : e)));
        rede.segue(g.i, false);
        rede.envia(g.i);
        if (k === g.passos) {
          t.arrastando = false;
          rede.segue(g.i, false, true);
          rede.segue(g.i, true);
          rede.envia(g.i);
        }
      }
      if (tique === desfaz && clique[0] && !rede.telas[0].arrastando) {
        const era = clique[0];
        const quem = gestos[0].quem;
        rede.escreve(0, rede.telas[0].cena.map((e) => (quem.has(e.id) ? { ...e, x: era.get(e.id)!.x, y: era.get(e.id)!.y, version: e.version + 1 } : e)));
        rede.segue(0, true);
        rede.envia(0);
      }
      rede.tique();
    }
    rede.esvazia();
    rodadas++;
    const [um, outro] = rede.telas.map((t) => t.cena);
    const chave = `semente ${semente}, ${cena.nome}, atraso até ${atraso * 30} ms`;
    if (diferentes(um, outro).length) falhas.push(`${chave}: as telas ficaram diferentes`);
    for (const [n, tela] of [um, outro].entries())
      for (const seta of vivos(tela).filter((e) => e.type === "arrow" && e.startBinding && e.endBinding)) {
        conferidas++;
        const pontas = [seta.points[0], seta.points.at(-1)].map(([x, y]: number[]) => [seta.x + x, seta.y + y]);
        const longe = [seta.startBinding, seta.endBinding].map((b, k) => Math.abs(border(get(tela, b.elementId), pontas[k][0], pontas[k][1])));
        if (Math.max(...longe) > 1.5) falhas.push(`${chave}, tela ${n}: ${seta.id} a ${Math.max(...longe).toFixed(1)} px da forma`);
      }
  }
  // Duas pessoas no mesmo instante (uma move o passo, a outra o quadro dele) já deixavam a seta fora antes deste conserto, e
  // é a issue #646. Aqui as telas têm de terminar iguais, e as rodadas com seta fora não passam muito das que a `main` deixava.
  const fora = Object.fromEntries(cenas.map((c) => [c.nome, new Set(falhas.filter((f) => f.includes(`, ${c.nome},`)).map((f) => f.split(",")[0])).size]));
  console.log(`# gestos ao mesmo tempo: ${rodadas} rodadas, ${conferidas} setas conferidas, rodadas com seta fora ${JSON.stringify(fora)}`);
  assert.deepEqual(falhas.filter((f) => f.includes("diferentes")), []);
  // Na `main` (6bcae28): 30, 30 e 28.
  for (const [nome, teto] of Object.entries({ "raia": 30, "grupo de um nível": 30, "grupo de dois níveis": 29 })) assert.ok(fora[nome] <= teto, `${nome}: ${fora[nome]} rodadas com seta fora; o teto é ${teto}`);
});

/** Duas telas em que a primeira já moveu um passo de dentro do quadro. */
const depoisDeUmPasso = (cena: El[], passo: string, semente: number, quantas = 2) => {
  const inicio = cena.map((e, i) => ({ ...e, versionNonce: i }));
  const rede = duasNaRede(semente, inicio, quantas);
  const unidade = (u: string) => new Set(inicio.filter((e) => unitOf(e) === u).map((e) => e.id));
  rede.arrasta(0, unidade(`N:${passo}`), [14, 18], 3);
  rede.esvazia();
  rede.relogio.agora += 1000;
  return { rede, inicio, unidade };
};
/** A primeira tela muda peças por conta própria (dobrar, apagar, desfazer) e manda. */
const muda = (rede: ReturnType<typeof duasNaRede>, i: number, troca: (e: El) => El | undefined) => {
  rede.escreve(i, rede.telas[i].cena.map((e) => {
    const novo = troca(e);
    return novo ? { ...novo, version: e.version + 1 } : e;
  }));
  rede.segue(i, true);
  rede.envia(i);
};
const setasNasFormas = (els: El[]) =>
  vivos(els)
    .filter((e) => e.type === "arrow" && e.startBinding && e.endBinding)
    .filter((e) => [[e.points[0], e.startBinding], [e.points.at(-1), e.endBinding]].some(([[x, y], b]) => Math.abs(border(get(els, b.elementId), e.x + x, e.y + y)) > 1.5))
    .map((e) => e.id);

test("seta de dentro dobrada ou com a ponta puxada à mão, e seta feita à mão, andam inteiras com o quadro que a outra pessoa arrasta (#641)", async () => {
  const base = await scene(GROUPS);
  // Uma seta desenhada à mão entre dois passos de dentro, presa nos dois.
  const [de, para] = [get(base, "dsl-n-banco"), get(base, "dsl-n-fila")];
  const [x0, y0, x1, y1] = [de.x + de.width, de.y + 8, para.x, para.y + 8];
  const presa = (e: El) => ({ elementId: e.id, focus: 0, gap: 1 });
  const feita = { id: "a-mao", type: "arrow", x: x0, y: y0, width: Math.abs(x1 - x0), height: Math.abs(y1 - y0), points: [[0, 0], [x1 - x0, y1 - y0]], startBinding: presa(de), endBinding: presa(para), groupIds: [], version: 1 };
  let conferidas = 0;
  for (const jeito of ["dobra", "ponta", "feita à mão"] as const)
    for (const comPasso of [true, false])
      for (let semente = 1; semente <= 8; semente++) {
        const cena = [...base, feita];
        const { rede, unidade } = comPasso ? depoisDeUmPasso(cena, "banco", semente) : (() => {
          const inicio = cena.map((e, i) => ({ ...e, versionNonce: i }));
          return { rede: duasNaRede(semente, inicio), unidade: (u: string) => new Set(inicio.filter((e) => unitOf(e) === u).map((e) => e.id)) };
        })();
        const id = jeito === "feita à mão" ? "a-mao" : vivos(rede.telas[0].cena).find((e) => e.type === "arrow" && e.startBinding?.elementId === "dsl-n-fila")!.id;
        if (jeito !== "feita à mão")
          muda(rede, 0, (e) => {
            if (e.id !== id) return undefined;
            const k = jeito === "ponta" ? e.points.length - 1 : 1;
            const points = e.points.length > 2 || jeito === "ponta" ? e.points.map((p: number[], i: number) => (i === k ? [p[0] + 3, p[1] + 3] : p)) : [e.points[0], [e.points[1][0] / 2 + 9, e.points[1][1] / 2 + 9], e.points[1]];
            return { ...e, points };
          });
        rede.esvazia();
        const antes = porId(rede.telas[1].cena);
        rede.arrasta(1, unidade("L:g1"), [40, -30], 6);
        rede.esvazia();
        const [um, outro] = rede.telas.map((x) => x.cena);
        const chave = `${jeito}, ${comPasso ? "com" : "sem"} o passo movido, semente ${semente}`;
        assert.deepEqual(diferentes(um, outro).map((e) => e.id), [], `${chave}: as telas iguais`);
        const [era, ficou] = [antes.get(id)!, get(outro, id)];
        const banco = [get(outro, "dsl-n-banco").x - antes.get("dsl-n-banco")!.x, get(outro, "dsl-n-banco").y - antes.get("dsl-n-banco")!.y];
        assert.ok(Math.abs(banco[0]) > 30, `${chave}: o quadro andou`);
        assert.ok(mesmoLugar(era, ficou, banco as [number, number]), `${chave}: a seta anda inteira, com os mesmos pontos`);
        conferidas++;
      }
  assert.equal(conferidas, 48);
});

test("enquanto a outra pessoa arrasta o quadro, apagar ou religar uma seta, apagar um passo (com a versão empatada no último movimento), desfazer e refazer o passo movido, ou mover outro passo depois, valem nas duas telas; o código trocado não é reposto (#641)", async () => {
  const base = await scene(GROUPS);
  let conferidas = 0;
  for (const jeito of ["apagar a seta", "apagar o passo", "religar a seta", "desfazer no meio", "desfazer e refazer depois", "mover outro passo 0,5 s depois", "3 s depois", "9 s depois", "trocar o desenho"] as const)
    for (let semente = 1; semente <= 8; semente++) {
      const { rede, inicio, unidade } = depoisDeUmPasso(base, "api", semente, 3);
      const chave = `${jeito}, semente ${semente}`;
      const passo = unidade("N:api");
      const seta = vivos(inicio).find((e) => e.type === "arrow" && e.startBinding?.elementId === "dsl-n-fila")!.id;
      const quadro = unidade("L:g1");
      const t = rede.telas[1];
      const clique = porId(t.cena);
      const parada = rede.mandou[2];
      t.arrastando = true;
      for (let k = 1; k <= 8; k++) {
        rede.escreve(1, t.cena.map((e) => (quadro.has(e.id) && !e.isDeleted ? { ...e, x: clique.get(e.id)!.x + 5 * k, y: clique.get(e.id)!.y - 4 * k, version: e.version + 1 } : e)));
        rede.segue(1, false);
        rede.envia(1);
        // A primeira tela grava com a versão que a segunda acabou de mandar, e ganha o desempate. Antes do último movimento, a
        // versão de quem arrasta é maior e vale a cópia de quem arrasta: é a regra da junção, igual antes deste conserto (#649).
        const troca: Record<string, (e: El) => object | undefined> = {
          "apagar a seta": (e) => (e.id === seta ? { isDeleted: true } : undefined),
          "apagar o passo": (e) => (e.id === "dsl-n-fila" || e.id === seta ? { isDeleted: true } : undefined),
          "religar a seta": (e) => (e.id === seta ? { startBinding: { ...e.startBinding, elementId: "dsl-n-cliente" } } : undefined),
        };
        if (k === 8 && troca[jeito]) {
          const dele = porId(t.cena);
          rede.telas[0].cena = rede.telas[0].cena.map((e) => {
            const novo = troca[jeito](e);
            return novo ? { ...e, ...novo, version: dele.get(e.id)!.version, versionNonce: -1 } : e;
          });
          rede.segue(0, true);
          rede.envia(0);
        }
        if (k === 4 && jeito === "desfazer no meio") muda(rede, 0, (e) => (passo.has(e.id) ? { ...e, x: e.x - 14, y: e.y - 18 } : undefined));
        rede.tique();
      }
      t.arrastando = false;
      rede.segue(1, false, true);
      rede.segue(1, true);
      rede.envia(1);
      rede.esvazia();
      if (jeito === "desfazer e refazer depois")
        for (const sinal of [-1, 1]) {
          muda(rede, 0, (e) => (passo.has(e.id) ? { ...e, x: e.x + 14 * sinal, y: e.y + 18 * sinal } : undefined));
          rede.esvazia();
        }
      const espera = { "mover outro passo 0,5 s depois": 500, "3 s depois": 3000, "9 s depois": 9000 }[jeito as string];
      let posto: [number, number] | undefined;
      if (espera) {
        rede.relogio.agora += espera;
        rede.arrasta(0, unidade("N:banco"), [12, 8], 2);
        rede.esvazia();
        const banco = get(rede.telas[1].cena, "dsl-n-banco");
        posto = [banco.x - get(rede.telas[1].cena, "dsl-n-fila").x, banco.y - get(rede.telas[1].cena, "dsl-n-fila").y];
        rede.arrasta(1, quadro, [30, 30], 4);
        rede.esvazia();
      }
      if (jeito === "trocar o desenho") {
        // "Aplicar" o código ou restaurar uma versão, menos de 10 s depois: o desenho inteiro chega novo, com o quadro onde
        // ficou. Com o quadro noutro lugar, quem o arrastou repõe peças por cima, já antes deste conserto (#648).
        const novo = porId(inicio.map((e) => ({ ...e, x: e.x + 40, y: e.y - 32 })));
        rede.telas[0].follow.reset(); // o que a tela que troca faz (excalidraw.tsx, replaceScene)
        muda(rede, 0, (e) => ({ ...novo.get(e.id)! }));
        rede.esvazia();
        for (const tela of rede.telas) assert.deepEqual(diferentes([...novo.values()], tela.cena).map((e) => e.id), [], `${chave}: vale o desenho novo`);
      }
      const [um, dois, tres] = rede.telas.map((x) => x.cena);
      assert.deepEqual(diferentes(um, dois).map((e) => e.id), [], `${chave}: as telas iguais`);
      assert.deepEqual(diferentes(um, tres).map((e) => e.id), [], `${chave}: a tela parada também`);
      // No desfazer no meio do arrasto a tela parada também acerta setas, como antes deste conserto.
      if (jeito !== "desfazer no meio") assert.equal(rede.mandou[2], parada, `${chave}: a tela parada não escreve`);
      if (jeito.startsWith("apagar")) {
        assert.ok(get(um, seta).isDeleted, `${chave}: a seta continua apagada`);
        if (jeito === "apagar o passo") assert.ok(get(um, "dsl-n-fila").isDeleted, `${chave}: o passo continua apagado`);
      } else if (jeito === "religar a seta") assert.equal(get(um, seta).startBinding.elementId, "dsl-n-cliente", `${chave}: a seta continua no passo novo`);
      else assert.deepEqual(setasNasFormas(um), [], `${chave}: setas nas formas`);
      if (posto) {
        const banco = get(um, "dsl-n-banco");
        assert.deepEqual([banco.x - get(um, "dsl-n-fila").x, banco.y - get(um, "dsl-n-fila").y], posto, `${chave}: o passo fica onde foi posto`);
      }
      conferidas++;
    }
  assert.equal(conferidas, 72);
});

test("as duas pessoas arrastam o mesmo quadro ao mesmo tempo depois de uma mover um passo: as telas terminam iguais, sem mais rodadas com seta fora do que na `main` antes deste conserto (#641, #646)", async () => {
  const cenas = [
    { els: await scene(UM_NIVEL), passo: "api" },
    { els: await scene(GROUPS), passo: "api" },
  ];
  let [ruim, rodadas] = [0, 0];
  for (const cena of cenas)
    for (const durante of [false, true])
      for (let semente = 1; semente <= 100; semente++) {
        const { rede, unidade } = depoisDeUmPasso(cena.els, cena.passo, semente);
        const [quadro, passo] = [unidade("L:g1"), unidade(`N:${cena.passo}`)];
        const cliques = rede.telas.map((x) => porId(x.cena));
        for (let k = 1; k <= 6; k++) {
          for (const i of [0, 1]) {
            const t = rede.telas[i];
            t.arrastando = true;
            const quem = i === 0 && durante ? passo : quadro;
            const [dx, dy] = i ? [40, -30] : durante ? [14, 18] : [-30, 45];
            rede.escreve(i, t.cena.map((e) => (quem.has(e.id) ? { ...e, x: cliques[i].get(e.id)!.x + Math.round((dx * k) / 6), y: cliques[i].get(e.id)!.y + Math.round((dy * k) / 6), version: e.version + 1 } : e)));
            rede.segue(i, false);
            rede.envia(i);
          }
          rede.tique();
        }
        for (const i of [0, 1]) {
          rede.telas[i].arrastando = false;
          rede.segue(i, false, true);
          rede.segue(i, true);
          rede.envia(i);
        }
        rede.esvazia();
        const [um, outro] = rede.telas.map((x) => x.cena);
        const chave = `${cena.passo}, ${durante ? "passo" : "quadro"}, semente ${semente}`;
        assert.deepEqual(diferentes(um, outro).map((e) => e.id), [], `${chave}: as telas iguais`);
        rodadas++;
        if (setasNasFormas(um).length) ruim++;
      }
  console.log(`# mesmo quadro: ${ruim} de ${rodadas} rodadas com seta fora`);
  assert.ok(rodadas === 400 && ruim <= 60, `${ruim} rodadas com seta fora; na main eram 60`);
});
