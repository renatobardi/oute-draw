// Memória da grade de roteamento (#115). Para medir: node --test src/dsl/route.test.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { scattered } from "../../test/diagrams.ts";
import { parseCode } from "./index.ts";
import { layoutDiagram } from "./layout.ts";
import { returnEdges } from "./layout.ts";
import type { Box } from "./layout.ts";
import { MAX_GRID_BYTES, crosses, routeGrid, segments, type Port } from "./route.ts";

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
  const lines = ["r"];
  const node = (k: number, i: number) => `c${k}_${i} "Um nome bem comprido de serviço de autenticação c${k}_${i}"`;
  for (let k = 0; k < 3; k++) {
    lines.push(node(k, 0), `r > c${k}_0`);
    for (let i = 1; i < chain; i++) lines.push(node(k, i), `c${k}_${i - 1} > c${k}_${i}`);
    lines.push(`c${k}_${chain - 1} > c${k}_0`);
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

for (const [chain, fan, nodes] of [[30, 150, 241], [50, 145, 296]]) {
  test(`diagrama largo e alto de ${nodes} nós: a grade acima do teto não é alocada e o desenho sai inteiro`, async (t) => {
    const d = read(wideAndTall(chain, fan));
    assert.equal(d.nodes.length, nodes);
    const { bytes, result } = await gridBytes(() => layoutDiagram(d));
    t.diagnostic(`grade: ${mib(bytes)}; teto: ${mib(MAX_GRID_BYTES)}`);
    assert.equal(bytes, 0);
    assert.equal(result.edges.length, d.edges.length);
    assert.ok(result.edges.every((e) => e.points.length >= 2));
  });
}

test("acima do teto a ligação de volta fica na raia, mesmo passando por cima de nó alheio", async () => {
  const d = read(wideAndTall(30, 150));
  const { bytes, result } = await gridBytes(() => layoutDiagram(d));
  assert.equal(bytes, 0);
  const back = returnEdges(d);
  let returning = 0;
  let crossing = 0;
  d.edges.forEach((e, i) => {
    if (!back[i]) return;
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
    if (segments(points).some((segment) => others.some(([, b]) => crosses(segment, b)))) crossing++;
  });
  assert.equal(returning, 3);
  // Sem isto o teste passaria com uma raia livre, que não pede grade.
  assert.ok(crossing > 0);
});

// Os nomes das ligações entram na grade: o mesmo sorteio passa do teto e perde o desvio. Custo
// conhecido, a melhorar na #125; se o número mudar, atualize a issue junto.
for (const [nodes, edges, over] of [[150, 300, 38], [300, 600, 46]]) {
  test(`sorteio de ${nodes} nós e ${edges} ligações com nome nas ligações: passa do teto e fica sem desvio`, async (t) => {
    const d = read(scattered(nodes, edges).replace(/^(n\d+ > n\d+)$/gm, "$1 : chama o serviço"));
    assert.ok(d.edges.every((e) => e.label));
    const { bytes, result } = await gridBytes(() => layoutDiagram(d));
    const found = result.edges.filter((e, i) =>
      segments(e.points).some((s) => Object.entries(result.nodes).some(([id, b]) => id !== d.edges[i].from && id !== d.edges[i].to && crosses(s, b))),
    ).length;
    t.diagnostic(`grade: ${mib(bytes)}; ligações por cima de nó alheio: ${found}`);
    assert.equal(bytes, 0);
    assert.equal(found, over);
  });
}

test("routeGrid: monta até o teto e recusa acima dele", async () => {
  // Dois pontos em diagonal: a grade tem uma linha a cada 16 px, mais a faixa de fora (3 de cada lado).
  const square = (lines: number) => routeGrid([], [[0, 0], [(lines - 7) * 16, (lines - 7) * 16]]);
  const side = Math.floor(Math.sqrt(MAX_GRID_BYTES / 82));
  const under = await gridBytes(() => square(side));
  assert.ok(under.result);
  assert.equal(under.bytes, side * side * 82);
  const over = await gridBytes(() => square(side + 1));
  assert.equal(over.result, null);
  assert.equal(over.bytes, 0);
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
