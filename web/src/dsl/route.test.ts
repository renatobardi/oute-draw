// Memória da grade de roteamento (#115). Para medir: node --test src/dsl/route.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";

import { scattered } from "../../test/diagrams.ts";
import { parseCode } from "./index.ts";
import { layoutDiagram } from "./layout.ts";
import { MAX_GRID_BYTES, routeGrid } from "./route.ts";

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
