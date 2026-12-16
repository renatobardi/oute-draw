// Snapshot do layout dos exemplos de referência e a ida e volta desenho ↔ código.
// Para regravar os snapshots depois de mudar o layout de propósito: UPDATE_SNAPSHOTS=1 npm test
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { test } from "node:test";

import { hub, loops, random, scattered } from "../../test/diagrams.ts";
import { toSceneElement } from "../engine/draw.ts";
import { compileDiagram } from "./compile.ts";
import type { SceneElement } from "./decompile.ts";
import { codeFromScene, decompile, parseCode } from "./index.ts";
import { LONG_SPAN, groupPill, layoutDiagram, longSpan, ordering, returnEdges, type Box } from "./layout.ts";

const url = (name: string) => new URL(`../../test/fixtures/${name}`, import.meta.url);
const fixture = (name: string) => readFileSync(url(name), "utf8");
const read = (source: string) => {
  const r = parseCode(source);
  assert.deepEqual(r.errors, []);
  return r.diagram;
};

const EXAMPLES = ["arquitetura.dsl", "pedido.dsl", "fluxo.mmd"];

for (const name of EXAMPLES) {
  test(`${name}: layout igual ao snapshot`, async () => {
    const layout = await layoutDiagram(read(fixture(name)));
    const file = url(`${name}.layout.json`);
    const found = `${JSON.stringify(layout)}\n`;
    if (process.env.UPDATE_SNAPSHOTS) writeFileSync(file, found);
    assert.deepEqual(JSON.parse(found), JSON.parse(readFileSync(file, "utf8")));
  });
}

const overlap = (a: Box, b: Box) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
const contains = (a: Box, b: Box) => b.x >= a.x && b.y >= a.y && b.x + b.width <= a.x + a.width && b.y + b.height <= a.y + a.height;

test("apresentável sem ajuste: nada se sobrepõe, grupos contêm os seus e linhas são ortogonais", async () => {
  for (const name of EXAMPLES) {
    for (const direction of ["right", "left", "down", "up"] as const) {
      const d = read(fixture(name));
      d.style.direction = direction;
      const l = await layoutDiagram(d);
      const where = `${name} ${direction}`;
      const nodes = d.nodes.map((n) => [n, l.nodes[n.id]] as const);
      for (const [i, [a, box]] of nodes.entries()) {
        for (const [b, other] of nodes.slice(i + 1)) assert.ok(!overlap(box, other), `${where}: ${a.id} × ${b.id}`);
      }
      for (const g of d.groups) {
        const box = l.groups[g.key];
        for (const [n, b] of nodes) {
          let key = n.group;
          while (key && key !== g.key) key = d.groups.find((x) => x.key === key)!.parent;
          if (key === g.key) assert.ok(contains(box, b), `${where}: ${g.name} contém ${n.id}`);
          else assert.ok(!overlap(box, b), `${where}: ${n.id} fora de ${g.name}`);
        }
      }
      for (const e of l.edges) {
        assert.ok(e.points.length >= 2, where);
        for (let i = 1; i < e.points.length; i++) {
          const [[x1, y1], [x2, y2]] = [e.points[i - 1], e.points[i]];
          assert.ok(Math.abs(x1 - x2) < 0.5 || Math.abs(y1 - y2) < 0.5, `${where}: linha inclinada`);
        }
      }
    }
  }
});

test("a direção muda o desenho", async () => {
  const d = read("a\nb\na > b");
  const right = await layoutDiagram(d);
  assert.ok(right.nodes.b.x > right.nodes.a.x);
  const down = await layoutDiagram({ ...d, style: { direction: "down" } });
  assert.ok(down.nodes.b.y > down.nodes.a.y);
  const left = await layoutDiagram({ ...d, style: { direction: "left" } });
  assert.ok(left.nodes.b.x < left.nodes.a.x);
  const up = await layoutDiagram({ ...d, style: { direction: "up" } });
  assert.ok(up.nodes.b.y < up.nodes.a.y);
});

test("conexões de volta e de um nó para ele mesmo passam por fora", async () => {
  const d = read("a\nb\na > b\nb > a : volta\na > a : de novo");
  assert.deepEqual(returnEdges(d), [false, true, true]);
  for (const direction of ["right", "down"] as const) {
    const l = await layoutDiagram({ ...d, style: { direction } });
    for (const e of l.edges.slice(1)) {
      assert.ok(e.points.length >= 4);
      assert.ok(e.label);
      assert.ok(e.points.every(([x, y]) => x >= 0 && y >= 0));
    }
  }
});

const DIRECTIONS = ["right", "left", "down", "up"] as const;

/** O trecho (ortogonal) passa por dentro da caixa. */
const through = (p: [number, number], q: [number, number], b: Box) =>
  Math.min(p[0], q[0]) < b.x + b.width && Math.max(p[0], q[0]) > b.x && Math.min(p[1], q[1]) < b.y + b.height && Math.max(p[1], q[1]) > b.y;

/** O que cada ligação de volta cruza e não devia: nós e nomes que não são os das duas pontas. */
const crossings = async (source: string, direction: (typeof DIRECTIONS)[number]) => {
  const d = read(source);
  d.style.direction = direction;
  const l = await layoutDiagram(d);
  const back = returnEdges(d);
  const found: string[] = [];
  d.edges.forEach((e, i) => {
    if (!back[i]) return;
    const { points, label } = l.edges[i];
    const others: [string, Box][] = [
      ...d.nodes.filter((n) => n.id !== e.from && n.id !== e.to).map((n) => [n.id, l.nodes[n.id]] as [string, Box]),
      ...d.groups.map((g) => [`grupo ${g.name}`, groupPill(l.groups[g.key], g.name)] as [string, Box]),
      ...l.edges.flatMap((o, j) => (j !== i && o.label ? [[`nome da ligação ${j}`, o.label] as [string, Box]] : [])),
    ];
    const where = `${direction}: ${e.from} > ${e.to}`;
    for (let k = 1; k < points.length; k++) {
      const [p, q] = [points[k - 1], points[k]];
      assert.ok(p[0] === q[0] || p[1] === q[1], `${where}: linha inclinada`);
      for (const [name, box] of others) if (through(p, q, box)) found.push(`${where} cruza ${name}`);
    }
    assert.equal(!!label, !!e.label, `${where}: nome`);
    if (label) {
      const all = [...others, ...[e.from, e.to].map((id) => [id, l.nodes[id]] as [string, Box])];
      for (const [name, box] of all) if (overlap(label, box)) found.push(`${where}: nome em cima de ${name}`);
    }
  });
  return found;
};

const ISSUE_67 = `p "Proxy" [icone: escudo]
grupo "G" {
  a "Auth" [icone: cubo]
  c "Caixa C"
  d "Caixa D"
}
p > a
p > c
p > d
a > p : volta`;

const BACK_CASES: Record<string, string> = {
  "issue #67": ISSUE_67,
  "volta do nó do meio": "p\na\nb\nc\np > a\np > b\np > c\nb > p : volta",
  "volta do último da camada": "p\na\nb\nc\np > a\np > b\np > c\nc > p",
  "laço no meio da camada": "p\na\nb\nc\np > a\np > b\np > c\nb > b : de novo\na > a",
  "várias voltas no mesmo alvo": "p\na\nb\nc\np > a\np > b\np > c\na > p : um\nb > p : dois\nc > p : três",
  "entre nós da mesma camada": 'p\na "Um nome bem comprido de serviço"\nb [icone: cubo]\nc\np > a\np > b\np > c\nc > a\na > c : volta',
  "nome de outra ligação encostado na borda do nó": `n0 "Um nome bem comprido de serviço de autenticação0"
n1 "Um nome bem comprido de serviço de autenticação1"
n2 "serviço2" [icone: cubo]
grupo "Um grupo de nome bem comprido 3" {
n3 "x3" [icone: cubo]
n4 "x4"
}
grupo "Um grupo de nome bem comprido 5" {
n5 "Um nome bem comprido de serviço de autenticação5"
}
n3 > n0
n0 > n1 : um nome de ligação muito comprido mesmo
n2 > n3
n2 > n1
n3 > n3 : um nome de ligação muito comprido mesmo
n0 > n5 : um nome de ligação muito comprido mesmo
n5 > n4
n4 > n3`,
  "fluxo.mmd": fixture("fluxo.mmd"),
  "arquitetura.dsl com voltas": `${fixture("arquitetura.dsl")}\ndb > navegador : volta\napp > app : laço\n`,
};

for (const [name, source] of Object.entries(BACK_CASES)) {
  test(`ligação de volta não cruza nó nem nome alheio: ${name}`, async () => {
    for (const direction of DIRECTIONS) assert.deepEqual(await crossings(source, direction), []);
  });
}

test("ligação de volta não cruza nó nem nome alheio: diagramas sorteados", async () => {
  // A 1149 punha o nome de uma ligação em cima da linha de outra.
  for (const seed of [...Array.from({ length: 150 }, (_, i) => i + 1), 1149]) {
    for (const direction of DIRECTIONS) assert.deepEqual(await crossings(random(seed), direction), [], `semente ${seed}`);
  }
});

test("sem lugar perto, o nome vai para longe e nenhuma linha passa por cima", async () => {
  // Nas sementes 767 e 2222, um nome comprido não cabe junto da própria linha.
  for (const seed of [767, 2222]) {
    for (const direction of DIRECTIONS) assert.deepEqual(await crossings(random(seed, 24), direction), [], `semente ${seed}`);
  }
});

// Os três casos em que sobrava cruzamento (#109) e os tetos de laços e de voltas num nó.
const BIG_CASES: Record<string, string> = {
  "30 laços num nó": loops(30),
  "hub com 100 voltas": hub(100),
  "sorteio de 300 nós e 600 ligações": scattered(300, 600),
  "599 laços num nó": loops(599),
  "hub com 150 voltas": hub(150),
};

for (const [name, source] of Object.entries(BIG_CASES)) {
  test(`ligação de volta não cruza nó nem nome alheio: ${name}`, async () => {
    for (const direction of DIRECTIONS) assert.deepEqual(await crossings(source, direction), []);
  });
}

test("a ordem do código vale até o limiar de ligações compridas, e acima dele o ELK não ordena", () => {
  const options = (source: string) => {
    const d = read(source);
    return ordering(d, returnEdges(d));
  };
  const span = (source: string) => {
    const d = read(source);
    return longSpan(d, returnEdges(d));
  };
  // Uma cadeia de 4 nós com um atalho da ponta à ponta: o atalho passa por 2 camadas a mais.
  assert.equal(span("a\nb\nc\ne\na > b\nb > c\nc > e\na > e\ne > a"), 2);
  assert.ok(span(scattered(150, 300)) <= LONG_SPAN);
  assert.deepEqual(options(scattered(150, 300)), { "elk.layered.considerModelOrder.strategy": "NODES_AND_EDGES" });
  assert.ok(span(scattered(300, 600)) > LONG_SPAN);
  assert.deepEqual(options(scattered(300, 600)), { "elk.layered.considerModelOrder.strategy": "NONE", "elk.layered.thoroughness": "3" });
});

test("o limiar mede ligações compridas, não o tempo: a cadeia com atalhos perde a ordem do código (#121)", () => {
  const nodes = Array.from({ length: 80 }, (_, i) => `n${i}`);
  const chain = (shortcuts: number) => read([...nodes, ...nodes.slice(1).map((id, i) => `n${i} > ${id}`), ...Array<string>(shortcuts).fill("n0 > n79")].join("\n"));
  // Cada atalho passa por 78 camadas a mais: com 25 ainda cabe no limiar, com 26 já não.
  for (const [shortcuts, strategy] of [[25, "NODES_AND_EDGES"], [26, "NONE"], [30, "NONE"]] as const) {
    const d = chain(shortcuts);
    assert.equal(longSpan(d, returnEdges(d)), shortcuts * 78);
    assert.equal(ordering(d, returnEdges(d))["elk.layered.considerModelOrder.strategy"], strategy, `${shortcuts} atalhos`);
  }
});

test("muitas voltas no mesmo nó: o mesmo código dá o mesmo desenho e nenhuma ligação se perde", async () => {
  for (const source of [loops(300), hub(150)]) {
    const d = read(source);
    const l = await layoutDiagram(d);
    assert.equal(l.edges.length, d.edges.length);
    assert.ok(l.edges.every((e, i) => e.points.length >= 2 && !!e.label === !!d.edges[i].label));
    assert.deepEqual(await layoutDiagram(d), l);
  }
});

test("ligação de volta com o caminho livre continua como era", async () => {
  const d = read("a\nb\na > b\nb > a");
  const right = await layoutDiagram(d);
  assert.equal(right.edges[1].points.length, 4);
  assert.equal(right.edges[1].points[0][1], right.nodes.b.y);
  const down = await layoutDiagram({ ...d, style: { direction: "down" } });
  assert.equal(down.edges[1].points[0][0], down.nodes.b.x + down.nodes.b.width);
});

test("diagrama vazio", async () => {
  assert.deepEqual(await layoutDiagram(read("")), { nodes: {}, groups: {}, edges: [] });
});

/** O que o canvas guardaria depois de "Aplicar". */
const scene = async (source: string) => {
  const d = read(source);
  const { elements, files } = await compileDiagram(d, source);
  return { elements: elements.map(toSceneElement) as unknown as SceneElement[], files, model: elements };
};

const meta = (el: SceneElement) => el.customData!.dsl as { k: string; id?: string; name?: string };
const byId = (elements: SceneElement[], id: string) => elements.find((e) => e.id === id)!;

test("compila para o modelo .draw: papéis, ícones, ligações e tracejado", async () => {
  const { model, files } = await scene(fixture("arquitetura.dsl"));
  const get = (id: string) => model.find((e) => e.id === id) as Record<string, any>;
  assert.equal(new Set(model.map((e) => e.id)).size, model.length);
  assert.equal(get("dsl-n-db").role, "dados");
  assert.equal(get("dsl-n-db-label").text.value, "Postgres");
  assert.equal(get("dsl-g-g2-name").text.value, "LXC DRAW-PRD");
  assert.equal(get("dsl-e-4").style.strokeStyle, "dashed");
  assert.deepEqual(get("dsl-e-0").connection.from.elementId, "dsl-n-navegador");
  assert.ok(get("dsl-n-navegador").bound.some((b: { id: string }) => b.id === "dsl-e-0"));
  // nginx não declara papel: vale o do grupo.
  assert.equal(get("dsl-n-nginx").role, "externo");
  assert.deepEqual(get("dsl-n-db").groups, ["dsl-ng-db"]);
  assert.deepEqual(get("dsl-g-g2-pill").groups, get("dsl-g-g2").groups);
  assert.equal(get("dsl-n-db-icon").image.file, "dsl-icon-database-267b4c");
  const icon = files.find((f) => f.id === "dsl-icon-database-267b4c")!;
  assert.match(atob(icon.dataURL.split(",")[1]), /^<svg .*stroke="#267b4c".*<\/svg>$/);
});

test("desenho → código: sem mudança no canvas volta o texto escrito, com os comentários", async () => {
  for (const name of ["arquitetura.dsl", "pedido.dsl"]) {
    const { elements } = await scene(fixture(name));
    assert.equal(codeFromScene(elements), fixture(name), name);
    assert.equal(decompile(elements)!.owned.length, elements.length, name);
  }
  assert.equal(codeFromScene([]), null);
  assert.equal(codeFromScene([{ id: "x", type: "rectangle" }]), null);
});

test("desenho → código: mover não muda o código", async () => {
  const { elements } = await scene(fixture("arquitetura.dsl"));
  const moved = elements.map((e) => ({ ...e, x: 999 }));
  assert.equal(codeFromScene(moved), fixture("arquitetura.dsl"));
});

test("desenho → código: renomear, trocar papel, tracejar e apagar atualizam o código", async () => {
  const { elements } = await scene(fixture("arquitetura.dsl"));
  const edited = elements.map((e) => {
    if (e.id === "dsl-n-app-label") return { ...e, text: "Draw API", originalText: "Draw API" };
    if (e.id === "dsl-g-g2-name") return { ...e, text: "Produção", originalText: "Produção" };
    if (e.id === "dsl-n-proxy") return { ...e, customData: { ...e.customData, role: "destaque" } };
    if (e.id === "dsl-e-1") return { ...e, strokeStyle: "dotted" };
    if (e.id.startsWith("dsl-e-3")) return { ...e, isDeleted: true };
    return e;
  });
  const code = codeFromScene(edited)!;
  assert.match(code, /app "Draw API" \[icone: cubo\]/);
  assert.match(code, /grupo "Produção" papel: servico \{/);
  assert.match(code, /proxy "oauth2-proxy" \[icone: escudo, papel: destaque\]/);
  assert.match(code, /nginx --> proxy/);
  assert.doesNotMatch(code, /app > db/);
  assert.deepEqual(parseCode(code).errors, []);
});

test("desenho → código: apagar nó, grupo e ícone; rótulo vazio vira o id", async () => {
  const { elements } = await scene(fixture("arquitetura.dsl"));
  const gone = new Set(["dsl-n-db", "dsl-g-g2", "dsl-g-g2-pill", "dsl-g-g2-name", "dsl-n-app-icon", "dsl-n-nginx-label"]);
  const edited = elements.map((e) => (gone.has(e.id) ? { ...e, isDeleted: true } : e));
  const found = decompile(edited)!;
  const code = codeFromScene(edited)!;
  assert.doesNotMatch(code, /^\s*db |> db|LXC draw-prd/m);
  assert.match(code, /app "oute-draw"$/m);
  assert.match(code, /nginx \[icone: servidor\]/);
  // O que era do grupo apagado sobe para o grupo de fora.
  assert.equal(found.diagram.nodes.find((n) => n.id === "app")!.group, "g1");
  // As sobras do nó apagado, com a seta que ia até ele, saem no próximo "Aplicar".
  assert.ok(found.owned.includes("dsl-n-db-label"));
  assert.ok(found.owned.includes("dsl-e-3"));
  assert.ok(found.owned.includes("dsl-e-3-label"));
  assert.deepEqual(parseCode(code).errors, []);
});

test("desenho → código: cópia de um nó e seta feita à mão entram; o resto do desenho não", async () => {
  const { elements } = await scene("a\nb\na > b");
  const copy = elements
    .filter((e) => (meta(e).id ?? "") === "a")
    .map((e) => ({ ...e, id: `copy-${e.id}`, groupIds: ["outro"] }));
  const hand: SceneElement = { id: "hand", type: "arrow", strokeStyle: "solid", endArrowhead: null, startArrowhead: "arrow", startBinding: { elementId: copy[0].id }, endBinding: { elementId: "dsl-n-b" } };
  const loose: SceneElement = { id: "solta", type: "arrow", startBinding: { elementId: "dsl-n-a" }, endBinding: null };
  const box: SceneElement = { id: "mao", type: "rectangle" };
  const all = [...elements, ...copy, hand, loose, box];
  const found = decompile(all)!;
  assert.deepEqual(found.diagram.nodes.map((n) => [n.id, n.label]), [["a", "a"], ["a_2", "a"], ["b", "b"]]);
  assert.deepEqual(found.diagram.edges.map((e) => [e.from, e.to]), [["a", "b"], ["b", "a_2"]]);
  assert.ok(found.owned.includes("hand"));
  assert.ok(!found.owned.includes("solta") && !found.owned.includes("mao"));
  assert.deepEqual(parseCode(codeFromScene(all)!).errors, []);
});

test("desenho → código: texto preso ao quadrado e à seta valem como rótulo", async () => {
  const { elements } = await scene("a\nb\na > b");
  const bound: SceneElement[] = [
    { id: "t1", type: "text", text: "Caixa A", containerId: "dsl-n-a" },
    { id: "t2", type: "text", text: "chama", containerId: "dsl-e-0" },
  ];
  const code = codeFromScene([...elements.filter((e) => e.id !== "dsl-n-a-label"), ...bound])!;
  assert.match(code, /a "Caixa A"/);
  assert.match(code, /a > b : chama/);
});

test("metadados malformados de um arquivo de fora são ignorados", () => {
  const junk = [{ k: "node" }, { k: "group", gid: 3 }, { k: "elabel" }, { k: "x" }, "texto", null].map((dsl, i) => ({
    id: `j${i}`,
    type: "rectangle",
    customData: { dsl },
  }));
  assert.equal(codeFromScene(junk), null);
  const meta = { k: "node", id: "a", order: 0, declared: "rei", eff: "externo", doc: { lang: "pt", style: null, source: "x" } };
  assert.equal(codeFromScene([{ id: "n", type: "rectangle", customData: { dsl: meta } }]), "a\n");
});

test("desenho → código: seta solta à mão fica no desenho, com o rótulo, fora do código", async () => {
  const { elements } = await scene("a\nb\na > b : x");
  const edited = elements.map((e) => (e.id === "dsl-e-0" ? { ...e, endBinding: null } : e));
  const found = decompile(edited)!;
  assert.equal(found.diagram.edges.length, 0);
  assert.ok(!found.owned.includes("dsl-e-0"));
  assert.ok(!found.owned.includes("dsl-e-0-label") && !found.owned.includes("dsl-e-0-pill"));
});
