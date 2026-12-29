// Memória da grade de roteamento (#115). Para medir: node --test src/dsl/route.test.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { scattered } from "../../test/diagrams.ts";
import { parseCode } from "./index.ts";
import { layoutDiagram } from "./layout.ts";
import { returnEdges } from "./layout.ts";
import type { Box, Layout } from "./layout.ts";
import type { Diagram } from "./model.ts";
import { MAX_GRID_BYTES, crosses, overlapping, routeGrid, segments, spatial, type Port } from "./route.ts";

const MIB = 2 ** 20;
const mib = (bytes: number) => `${(bytes / MIB).toFixed(1)} MiB`;

/** Bytes dos arrays tipados que `route.ts` aloca enquanto `run` roda; os de outros arquivos não contam. */
const gridBytes = async <T>(run: () => T | Promise<T>) => {
  const names = ["Uint8Array", "Int32Array", "Float64Array"] as const;
  const globals = globalThis as unknown as Record<string, new (...args: any[]) => ArrayBufferView>;
  const real = names.map((name) => globals[name]);
  let bytes = 0;
  names.forEach((name, k) => {
    globals[name] = new Proxy(real[k], {
      construct(target, args, newTarget) {
        const made = Reflect.construct(target, args, newTarget) as ArrayBufferView;
        if (/[\\/]route\.ts:/.test(new Error().stack?.split("\n")[2] ?? "")) bytes += made.byteLength;
        return made;
      },
    });
  });
  try {
    const result = await run();
    return { bytes, result };
  } finally {
    names.forEach((name, k) => (globals[name] = real[k]));
  }
};

const read = (source: string) => {
  const r = parseCode(source);
  assert.deepEqual(r.errors, []);
  return r.diagram;
};

/**
 * Três cadeias compridas, cada uma com uma volta da ponta ao começo, e um leque de nós soltos:
 * o desenho fica largo e alto ao mesmo tempo, que é o que faz a grade crescer.
 */
const wideAndTall = (chain: number, fan: number) => {
  const named = (edge: string) => `${edge} : chama o serviço`;
  const lines = ["r"];
  const node = (k: number, i: number) => `c${k}_${i} "Um nome bem comprido de serviço de autenticação c${k}_${i}"`;
  for (let k = 0; k < 3; k++) {
    lines.push(node(k, 0), `r > c${k}_0`);
    for (let i = 1; i < chain; i++) lines.push(node(k, i), `c${k}_${i - 1} > c${k}_${i}`);
    lines.push(named(`c${k}_${chain - 1} > c${k}_0`));
  }
  for (let i = 0; i < fan; i++) lines.push(`f${i}`, `r > f${i}`);
  return lines.join("\n");
};

for (const direction of ["right", "left", "down", "up"] as const) {
  test(`sorteio de 300 nós e 600 ligações: a grade é montada e cabe no teto (${direction})`, async (t) => {
    const d = read(scattered(300, 600));
    d.style.direction = direction;
    const { bytes } = await gridBytes(() => layoutDiagram(d));
    t.diagnostic(`grade: ${mib(bytes)}; teto: ${mib(MAX_GRID_BYTES)}`);
    assert.ok(bytes > 10 * MIB, "a medida não viu a grade");
    assert.ok(bytes <= MAX_GRID_BYTES);
  });
}

/** Liga o desenho a si mesmo, em cópias: passa dos limites do parser (300 nós) e da grade, até no passo mais grosso. */
const copies = (d: Diagram, k: number): Diagram => {
  const out: Diagram = { ...structuredClone(d), nodes: [], edges: [] };
  for (let c = 0; c < k; c++) {
    for (const n of d.nodes) out.nodes.push({ ...structuredClone(n), id: `${n.id}_${c}` });
    for (const e of d.edges) out.edges.push({ ...structuredClone(e), from: `${e.from}_${c}`, to: `${e.to}_${c}` });
  }
  return out;
};

/** Quantas ligações passam por cima de um nó que não é das pontas, ou do nome de outra ligação. */
const crossing = (d: Diagram, result: Layout, only?: boolean[]) => {
  const names = result.edges.map((e) => e.label);
  return result.edges.filter((e, i) => {
    if (only && !only[i]) return false;
    const foreign = [
      ...Object.entries(result.nodes).filter(([id]) => id !== d.edges[i].from && id !== d.edges[i].to).map(([, b]) => b),
      ...names.filter((b, k): b is Box => k !== i && !!b),
    ];
    return segments(e.points).some((s) => foreign.some((b) => crosses(s, b)));
  }).length;
};

// Acima do teto a grade engrossa (#125): a que passava de 32 MiB agora cabe, e as voltas desviam.
for (const [chain, fan, nodes] of [[30, 150, 241], [50, 145, 296]]) {
  test(`diagrama largo e alto de ${nodes} nós: a grade engrossa, cabe no teto e as voltas desviam`, async (t) => {
    const d = read(wideAndTall(chain, fan));
    assert.equal(d.nodes.length, nodes);
    const { bytes, result } = await gridBytes(() => layoutDiagram(d));
    t.diagnostic(`grade: ${mib(bytes)}; teto: ${mib(MAX_GRID_BYTES)}`);
    assert.ok(bytes > 0 && bytes <= MAX_GRID_BYTES);
    assert.equal(result.edges.length, d.edges.length);
    assert.ok(result.edges.every((e) => e.points.length >= 2));
    assert.ok(result.edges.some((e) => e.label), "o teste não viu os nomes");
    // Nó e nome de outra ligação: as voltas desviam dos dois.
    assert.equal(crossing(d, result, returnEdges(d)), 0);
  });
}

test("passando até do passo mais grosso a ligação de volta fica na raia, mesmo passando por cima de nó alheio", async () => {
  const d = copies(read(scattered(300, 600).replace(/^(n\d+ > n\d+)$/gm, "$1 : chama o serviço")), 2);
  const { bytes, result } = await gridBytes(() => layoutDiagram(d));
  assert.equal(bytes, 0);
  const back = returnEdges(d);
  let returning = 0;
  let over = 0;
  d.edges.forEach((e, i) => {
    // O laço de um nó em si mesmo tem outro desenho.
    if (!back[i] || e.from === e.to) return;
    returning++;
    const { points } = result.edges[i];
    const [a, z] = [result.nodes[e.from], result.nodes[e.to]];
    // Sobe do meio de cima da origem, corre acima das duas pontas e desce no meio de cima do destino.
    assert.equal(points.length, 4);
    const [p, q, r, s] = points;
    const near = (found: number, wanted: number) => assert.ok(Math.abs(found - wanted) < 0.2, `${found} != ${wanted}`);
    near(p[0], a.x + a.width / 2);
    near(p[1], a.y);
    assert.equal(q[0], p[0]);
    assert.equal(r[1], q[1]);
    assert.equal(s[0], r[0]);
    near(s[0], z.x + z.width / 2);
    near(s[1], z.y);
    assert.ok(q[1] < Math.min(a.y, z.y));
    const others = Object.entries(result.nodes).filter(([id]) => id !== e.from && id !== e.to);
    if (segments(points).some((segment) => others.some(([, b]) => crosses(segment, b)))) over++;
  });
  assert.ok(returning > 0);
  // Sem isto o teste passaria com uma raia livre, que não pede grade.
  assert.ok(over > 0);
});

// Os nomes das ligações entram na grade e o mesmo sorteio passava do teto, sem desvio (38 e 46
// ligações por cima de nó alheio, medido na issue #125): com a grade grossa, nenhuma. Vale para o
// sorteio de 150 nós; o de 300 nós mudou na #139 (abaixo).
// Impressão digital do sorteio de 300 nós (#139): acima do limiar o ELK roda com `thoroughness` 1 e
// o desenho novo tem tantas linhas de nó e de ponto que a grade passa do teto até no passo mais
// grosso (`routeGrid` devolve `null`, nada é alocado). As 47 voltas ficam na raia, por cima de nó
// alheio. Troca aceita pelo Bardi (#139) para o sorteio caber nos 20 s do servidor; subir o teto
// de memória é outra decisão (#115).
const FALLBACK = { "300x600": 47 } as Record<string, number>;
for (const [nodes, edges] of [[150, 300], [300, 600]]) {
  const name = FALLBACK[`${nodes}x${edges}`] === undefined
    ? "a grade cabe no teto e nenhuma ligação passa por cima de nó nem de nome"
    : "a grade não cabe no teto (desenho de thoroughness 1, #139) e as voltas ficam na raia: 47 por cima de nó";
  test(`sorteio de ${nodes} nós e ${edges} ligações com nome nas ligações: ${name}`, async (t) => {
    const d = read(scattered(nodes, edges).replace(/^(n\d+ > n\d+)$/gm, "$1 : chama o serviço"));
    assert.ok(d.edges.every((e) => e.label));
    const { bytes, result } = await gridBytes(() => layoutDiagram(d));
    const found = crossing(d, result);
    assert.ok(result.edges.every((e) => e.label), "o teste não viu os nomes");
    t.diagnostic(`grade: ${mib(bytes)}; ligações por cima de nó ou de nome alheio: ${found}`);
    const fallback = FALLBACK[`${nodes}x${edges}`];
    if (fallback === undefined) {
      assert.ok(bytes > 0 && bytes <= MAX_GRID_BYTES);
      assert.equal(found, 0);
    } else {
      assert.equal(bytes, 0, "a grade deixou de passar do teto: volte a exigir nenhuma ligação por cima de nó");
      assert.equal(found, fallback);
    }
  });
}

test("routeGrid: monta até o teto no passo fino, engrossa acima dele e só recusa quando nem o mais grosso cabe", async () => {
  // Dois pontos em diagonal: a grade tem uma linha a cada 16 px, mais a faixa de fora (3 de cada lado).
  const square = (lines: number) => routeGrid([], [[0, 0], [(lines - 7) * 16, (lines - 7) * 16]]);
  const side = Math.floor(Math.sqrt(MAX_GRID_BYTES / 82));
  const under = await gridBytes(() => square(side));
  assert.ok(under.result);
  assert.equal(under.bytes, side * side * 82);
  const over = await gridBytes(() => square(side + 1));
  assert.ok(over.result);
  assert.ok(over.bytes > 0 && over.bytes < under.bytes);
  // Pontos a 7 px um do outro: o enchimento não os reduz, então nenhum passo faz caber.
  const dense = await gridBytes(() => routeGrid([], Array.from({ length: 3000 }, (_, i): [number, number] => [i * 7, i * 7])));
  assert.equal(dense.result, null);
  assert.equal(dense.bytes, 0);
});

test("routeGrid: na grade grossa a busca ainda acha caminho e desvia da caixa", () => {
  const wall: Box = { x: 100, y: -2000, width: 20, height: 4000 };
  const from: Port = { side: "right", at: [0, 0], out: [10, 0] };
  const to: Port = { side: "left", at: [220, 0], out: [210, 0] };
  const coarse = Array.from({ length: 400 }, (_, i): [number, number] => [-30000 + i * 150, 5000 + i * 3]);
  const grid = routeGrid([wall], [from.out, to.out, ...coarse])!;
  assert.ok(grid);
  const path = grid.route([from], [to], "right", { left: 1_000_000 })!;
  assert.ok(path);
  assert.ok(!segments(path).some((s) => crosses(s, wall)));
});

/** Quantos px das duas linhas (ortogonais) correm uma por cima da outra. */
const shared = (a: [number, number][], b: [number, number][]) => {
  let px = 0;
  for (const [p, q] of segments(a)) {
    for (const [r, s] of segments(b)) {
      for (const axis of [0, 1]) {
        const across = 1 - axis;
        if (![q, r, s].every((point) => Math.abs(point[across] - p[across]) < 0.5)) continue;
        px += Math.max(0, Math.min(Math.max(p[axis], q[axis]), Math.max(r[axis], s[axis])) - Math.max(Math.min(p[axis], q[axis]), Math.min(r[axis], s[axis])));
      }
    }
  }
  return px;
};

for (const direction of ["right", "left", "down", "up"] as const) {
  test(`fluxo.mmd (${direction}): a volta de D para B não se sobrepõe à ligação "não" (#108)`, async () => {
    const d = read(readFileSync(new URL("../../test/fixtures/fluxo.mmd", import.meta.url), "utf8"));
    d.style.direction = direction;
    const no = d.edges.findIndex((e) => e.from === "B" && e.to === "D");
    const back = d.edges.findIndex((e) => e.from === "D" && e.to === "B");
    assert.equal(d.edges[no].label, "não");
    assert.ok(returnEdges(d)[back]);
    const l = await layoutDiagram(d);
    assert.equal(shared(l.edges[back].points, l.edges[no].points), 0, JSON.stringify([l.edges[no].points, l.edges[back].points]));
  });
}

// Uma linha entre os dois nós já chega pela esquerda do de baixo, que é por onde a volta sairia.
const twinCase = (far: Box[]) => {
  const from: Box = { x: 300, y: 200, width: 120, height: 44 };
  const to: Box = { x: 0, y: 0, width: 120, height: 44 };
  const left: Port = { side: "left", at: [300, 222], out: [290, 222] };
  const top: Port = { side: "top", at: [360, 200], out: [360, 190] };
  const goal: Port = { side: "right", at: [120, 22], out: [130, 22] };
  const other: Port = { side: "bottom", at: [60, 44], out: [60, 54] };
  const grid = routeGrid([from, to, ...far], [left, top, goal, other].map((p) => p.out))!;
  const route = (open: Port[]) => grid.route(open, [goal, other], "left", { left: 100_000 })!;
  const before = route([left, top]);
  grid.use([goal.at, [200, 22], [200, 222], left.at]);
  return { before, after: route([left, top]), only: route([left]), left, top };
};

test("routeGrid: a volta não usa a ponta de uma linha entre os mesmos dois nós", () => {
  const { before, after, left, top } = twinCase([]);
  assert.deepEqual(before[0], left.at);
  assert.deepEqual(after[0], top.at);
});

test("routeGrid: sem outra saída, a volta usa a ponta ocupada", () => {
  const { only, left } = twinCase([]);
  assert.deepEqual(only[0], left.at);
});

test("routeGrid: em grade acima de TWIN_MAX_POINTS não há segunda busca", () => {
  const far = Array.from({ length: 60 }, (_, i): Box => ({ x: 1000 + i * 61, y: 1000 + i * 61, width: 20, height: 20 }));
  const { after, left } = twinCase(far);
  assert.deepEqual(after[0], left.at);
});

test("índice por ladrilhos: caixa e pergunta enormes respondem o mesmo que olhar tudo, sem visitar milhões de ladrilhos", () => {
  const boxes = Array.from({ length: 200 }, (_, i) => ({ x: (i * 977) % 9000, y: (i * 613) % 7000, width: 40 + (i % 90), height: 40 }));
  boxes.push({ x: -5e8, y: 100, width: 1e9, height: 1e9 }, { x: 1e12, y: 1e12, width: 1e7, height: 10 });
  const index = spatial<(typeof boxes)[0]>();
  const start = performance.now();
  for (const b of boxes) index.add(b, b.x, b.y, b.x + b.width, b.y + b.height);
  for (const q of [...boxes, { x: 0, y: 0, width: 1e9, height: 1e9 }, { x: 300, y: 50, width: 60, height: 20 }, { x: 0, y: -90, width: 5, height: 5 }]) {
    for (const skip of boxes.slice(-2)) {
      const test = (o: (typeof boxes)[0]) => o !== q && o !== skip && overlapping(q, o);
      assert.equal(index.some(q.x, q.y, q.x + q.width, q.y + q.height, test), boxes.some(test));
    }
  }
  assert.ok(performance.now() - start < 1000);
});
