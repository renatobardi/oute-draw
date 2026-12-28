// Raia (#439): a linguagem, o layout, a ida e volta desenho ↔ código, a exportação e o teto de tempo.
import assert from "node:assert/strict";
import { test } from "node:test";

import { unzipSync } from "fflate";

import { applyCode, checkCode, codeOf, editCode } from "../agent/apply.ts";
import { toSceneElement } from "../engine/draw.ts";
import { writeDrawio } from "../formats/drawio-write.ts";
import { writeVsdx } from "../formats/vsdx.ts";
import { parseXml } from "../formats/xml.ts";
import { compileDiagram } from "./compile.ts";
import type { SceneElement } from "./decompile.ts";
import { SWIMLANE_BUDGET, budgetOf, framesOf, overBudget } from "./frames.ts";
import { codeFromScene, decompile, parseCode, printDsl, restyleScene, styleFromScene } from "./index.ts";
import type { Box, Layout } from "./layout.ts";
import type { Diagram } from "./model.ts";
import { SWIMLANE_NO_OPS } from "./ops.ts";
import { SWIMLANE_NO_ISOMETRIC, SWIMLANE_NO_NESTING } from "./parser.ts";
import { crosses, overlapping, segments, type Point } from "./route.ts";
import { layoutSwimlane } from "./swimlane.ts";

/** Três áreas e oito passos, com decisão, ícone, volta e conexão dentro da faixa e entre faixas. */
const EXAMPLE = `raia
estilo direcao: direita
titulo: Do pedido à entrega

grupo "Cliente" {
  pedir "Faz o pedido" [forma: terminal]
  receber "Recebe o produto" [forma: terminal]
}

grupo "Vendas" papel: servico {
  conferir "Confere o pedido"
  estoque "Tem estoque?" [forma: decisao]
  separar "Separa e envia" [icone: pacote]
}

grupo "Financeiro" papel: dados {
  cobrar "Emite a cobrança" [icone: custo]
  pago "Pagamento ok?" [forma: decisao]
  baixa "Dá baixa" [legenda: "no sistema"]
}

pedir > conferir
conferir > estoque
estoque > cobrar : sim
estoque --> pedir : não, avisa o cliente
cobrar > pago
pago > separar : sim
pago > baixa
separar > receber
`;

const DIRECTIONS = ["direita", "esquerda", "baixo", "cima"];
const turned = (source: string, direction: string) => source.replace("direcao: direita", `direcao: ${direction}`);

const read = (source: string): Diagram => {
  const r = parseCode(source);
  assert.deepEqual(r.errors, [], source);
  return r.diagram;
};
const errorsOf = (source: string) => parseCode(source).errors.map((e) => [e.line, e.column, e.message]);

type El = SceneElement & Record<string, any>;
const scene = async (source: string) => (await compileDiagram(read(source), source)).elements.map(toSceneElement) as unknown as El[];
const boxOf = (el: El): Box => ({ x: el.x, y: el.y, width: el.width, height: el.height });
const metaKind = (el: El) => el.customData?.dsl?.k as string | undefined;
const inside = (a: Box, b: Box) => b.x >= a.x && b.y >= a.y && b.x + b.width <= a.x + a.width && b.y + b.height <= a.y + a.height;

/** Tudo o que a issue pede das setas: nenhuma passa sobre um passo, um rótulo ou o nome de uma faixa. */
const assertClear = (d: Diagram, l: Layout, where: string) => {
  const nodes = Object.entries(l.nodes);
  for (const [i, [a, box]] of nodes.entries()) for (const [b, other] of nodes.slice(i + 1)) assert.ok(!overlapping(box, other), `${where}: ${a} × ${b}`);
  for (const n of d.nodes) assert.ok(inside(l.groups[n.group!], l.nodes[n.id]), `${where}: ${n.id} dentro da faixa`);
  d.edges.forEach((e, i) => {
    const line = segments(l.edges[i].points);
    line.forEach((s, k) => {
      assert.ok(s[0][0] === s[1][0] || s[0][1] === s[1][1], `${where}: ${e.from} > ${e.to} inclinada`);
      // O primeiro e o último trecho podem andar dentro da própria caixa, da borda até o quadrado do ícone.
      const own = k === 0 || k === line.length - 1 ? [e.from, e.to] : [];
      for (const [id, box] of nodes) assert.ok(own.includes(id) || !crosses(s, box), `${where}: ${e.from} > ${e.to} passa sobre ${id}`);
      for (const pill of Object.values(l.pills!)) assert.ok(!crosses(s, pill), `${where}: ${e.from} > ${e.to} passa sobre o nome da faixa`);
      for (const other of l.edges) assert.ok(!other.label || !crosses(s, other.label), `${where}: ${e.from} > ${e.to} passa sobre um rótulo`);
    });
    const { label } = l.edges[i];
    assert.equal(!!label, !!e.label, where);
    if (!label) return;
    for (const [id, box] of nodes) assert.ok(!overlapping(label, box), `${where}: rótulo de ${e.from} > ${e.to} sobre ${id}`);
    for (const other of l.edges.slice(i + 1)) assert.ok(!other.label || !overlapping(label, other.label), `${where}: rótulos sobrepostos`);
  });
};

// ------------------------------------------------------------------ a linguagem

test("raia liga o modo sozinha na primeira linha: cada grupo é uma faixa, com os passos dentro", () => {
  const d = read(EXAMPLE);
  assert.equal(d.kind, "swimlane");
  assert.deepEqual(d.groups.map((g) => g.name), ["Cliente", "Vendas", "Financeiro"]);
  assert.equal(d.nodes.length, 8);
  assert.equal(d.title, "Do pedido à entrega");
  assert.equal(printDsl(d), EXAMPLE.replace("raia\n", "raia\n\n").replace("direita\ntitulo", "direita\n\ntitulo"));
});

test("em inglês: swimlane, e o código impresso volta no idioma", () => {
  const source = 'swimlane\n\nstyle direction: down\n\ngroup "Sales" {\n  a\n  b "Check"\n}\n\na > b : go\n';
  const d = read(source);
  assert.equal(d.kind, "swimlane");
  assert.equal(d.lang, "en");
  assert.equal(printDsl(d), source);
});

test("`raia` só liga o modo sozinha e antes de tudo: noutro lugar, ou com mais coisa na linha, é um nó como sempre foi", () => {
  assert.equal(read("// c\nestilo cor: forte\nraia // modo\ngrupo \"A\" {\n a\n}\n").kind, "swimlane");
  for (const source of ["a\nraia\n", 'raia "raia"\n', "raia [icone: globo]\n", "a\nswimlane\na > swimlane\n"]) {
    const d = read(source);
    assert.equal(d.kind, undefined, source);
    assert.ok(d.nodes.some((n) => n.id === "raia" || n.id === "swimlane"));
    // A volta também não liga o modo.
    assert.equal(read(printDsl(d)).kind, undefined, source);
    assert.equal(printDsl(read(printDsl(d))), printDsl(d));
  }
  assert.equal(read("sequencia\nraia\nb\nraia > b\n").kind, "sequence");
});

test("os erros da raia dizem a linha e a coluna: faixa dentro de faixa, passo fora de faixa e vista isométrica", () => {
  assert.deepEqual(errorsOf('raia\ngrupo "A" {\n  a\n  grupo "B" {\n    b\n  }\n}\na > b\n'), [[4, 3, SWIMLANE_NO_NESTING]]);
  assert.deepEqual(errorsOf('raia\ngrupo "A" {\n  a\n}\nsolto "Solto"\na > solto\n'), [[5, 1, 'Na raia, todo passo fica numa faixa: ponha "solto" dentro de um grupo.']]);
  assert.deepEqual(errorsOf('raia\nestilo vista: isometrica\ngrupo "A" {\n  a\n}\n'), [[2, 15, SWIMLANE_NO_ISOMETRIC]]);
  // Só na raia: um diagrama comum continua com grupo dentro de grupo e nó solto.
  assert.deepEqual(errorsOf('x\ngrupo "A" {\n  grupo "B" {\n    b\n  }\n}\n'), []);
});

// ------------------------------------------------------------------ o layout

/** O começo de cada passo na direção do processo, e o meio dele na direção das faixas. */
const axes = (l: Layout, direction: string) => {
  const across = direction === "direita" || direction === "esquerda";
  const sign = direction === "direita" || direction === "baixo" ? 1 : -1;
  return {
    main: (id: string) => sign * (across ? l.nodes[id].x + l.nodes[id].width / 2 : l.nodes[id].y + l.nodes[id].height / 2),
    lane: (key: string) => (across ? l.groups[key].y : l.groups[key].x),
  };
};

for (const direction of DIRECTIONS) {
  test(`três áreas e oito passos, para ${direction}: faixas na ordem do código, passo na coluna da ordem, setas livres`, () => {
    const d = read(turned(EXAMPLE, direction));
    const l = layoutSwimlane(d);
    const { main, lane } = axes(l, direction);
    assert.ok(lane("g1") < lane("g2") && lane("g2") < lane("g3"));
    // pedir 1, conferir 2, estoque 3, cobrar 4, pago 5, separar e baixa 6, receber 7; a volta não empurra `pedir`.
    const order = ["pedir", "conferir", "estoque", "cobrar", "pago", "separar", "receber"].map(main);
    for (let i = 1; i < order.length; i++) assert.ok(order[i] > order[i - 1], `coluna ${i + 1}`);
    assert.equal(main("separar"), main("baixa"));
    assertClear(d, l, direction);
    // Os quatro lados têm o mesmo comprimento de faixa, e nada sai do canto (0, 0).
    assert.equal(new Set(d.groups.map((g) => (direction === "direita" || direction === "esquerda" ? l.groups[g.key].width : l.groups[g.key].height))).size, 1);
    assert.ok([...Object.values(l.nodes), ...Object.values(l.groups)].every((b) => b.x >= 0 && b.y >= 0));
  });
}

test("sem direcao vale direita; passos sem conexão ficam na coluna 1, empilhados na ordem do código", () => {
  const d = read('raia\ngrupo "A" {\n a\n b\n c\n}\ngrupo "Vazia" {\n}\n');
  const l = layoutSwimlane(d);
  assert.equal(new Set(["a", "b", "c"].map((id) => l.nodes[id].x + l.nodes[id].width / 2)).size, 1);
  assert.ok(l.nodes.a.y < l.nodes.b.y && l.nodes.b.y < l.nodes.c.y);
  assert.ok(l.groups.g2.y > l.groups.g1.y + l.groups.g1.height && l.groups.g2.height > 40, "faixa vazia aparece");
  assert.deepEqual(l, layoutSwimlane({ ...d, style: { direction: "right" } }));
});

test("ida e volta, laço, conexões iguais e troca de linhas entre vizinhos: cada seta tem o próprio caminho", () => {
  for (const direction of DIRECTIONS) {
    const d = read(`raia\nestilo direcao: ${direction}\ngrupo "A" {\n a [icone: globo]\n c\n}\ngrupo "B" {\n b\n d\n}\na > c : um\na > c : dois\na > d\nb > c\nb > d\nc > a : volta\na > a : de novo\nd --> d\n`);
    const l = layoutSwimlane(d);
    assertClear(d, l, direction);
    assert.equal(new Set(l.edges.map((e) => JSON.stringify(e.points))).size, d.edges.length, direction);
  }
});

const lehmer = (seed: number) => (n: number) => (seed = (seed * 48271) % 2147483647) % n;

test("600 raias sorteadas, nas quatro direções: nenhuma seta passa sobre passo, rótulo ou nome de faixa", () => {
  const next = lehmer(11);
  for (let round = 0; round < 600; round++) {
    const lanes: string[] = Array.from({ length: 1 + next(4) }, () => "");
    const nodes = 2 + next(10);
    for (let n = 0; n < nodes; n++) lanes[next(lanes.length)] += `  n${n} "${"palavra ".repeat(1 + next(4))}"${["", "", " [icone: globo]", " [forma: decisao]", ' [forma: terminal, legenda: "abc"]'][next(5)]}\n`;
    const edges = Array.from({ length: next(16) }, () => `n${next(nodes)} > n${next(nodes)}${next(2) ? ` : ${"rótulo ".repeat(1 + next(3))}` : ""}\n`);
    const source = `raia\nestilo direcao: ${DIRECTIONS[round % 4]}\n${lanes.map((l, i) => `grupo "Faixa ${i}" {\n${l}}\n`).join("")}${edges.join("")}`;
    const d = read(source);
    assertClear(d, layoutSwimlane(d), source);
  }
});

test("com o conector reto, em cotovelo ou em arco, a seta desenhada também não passa sobre passo", async () => {
  for (const connector of ["cotovelo", "reto", "arco"]) {
    for (const direction of DIRECTIONS) {
      const els = await scene(turned(EXAMPLE, `${direction}, conector: ${connector}`));
      const tiles = els.filter((e) => metaKind(e) === "node");
      const arrows = els.filter((e) => metaKind(e) === "edge");
      assert.equal(arrows.length, 8);
      for (const a of arrows) {
        const points = a.points.map(([x, y]: Point): Point => [a.x + x, a.y + y]);
        for (const t of tiles) {
          const { id } = t.customData!.dsl as { id: string };
          if (id === (a.customData!.dsl as { from: string }).from || id === (a.customData!.dsl as { to: string }).to) continue;
          for (const [p, q] of segments(points)) {
            // Trecho inclinado: conferido por amostras ao longo dele.
            for (let k = 0; k <= 40; k++) {
              const [x, y] = [p[0] + ((q[0] - p[0]) * k) / 40, p[1] + ((q[1] - p[1]) * k) / 40];
              const b = boxOf(t);
              assert.ok(!(x > b.x + 1 && x < b.x + b.width - 1 && y > b.y + 1 && y < b.y + b.height - 1), `${connector} ${direction}: ${a.id} sobre ${id}`);
            }
          }
        }
      }
    }
  }
});

// ------------------------------------------------------------------ código → desenho → código

test("código, desenho e código de novo: volta o texto escrito, e a forma canônica diz a mesma coisa", async () => {
  for (const direction of DIRECTIONS) {
    const source = `// comentário\n${turned(EXAMPLE, direction)}nota pago: Aprova em um dia.\ndestaque cobrar, pago: crítico\n`.replace("// comentário\nraia", "raia // comentário");
    const els = await scene(source);
    assert.equal(codeFromScene(els), source);
    assert.equal(printDsl(decompile(els)!.diagram), printDsl(read(source)));
  }
  assert.equal(styleFromScene(await scene(EXAMPLE))?.kind, "swimlane");
});

const change = (els: El[], id: string, patch: Record<string, unknown>) => els.map((e) => (e.id === id ? ({ ...e, ...patch } as El) : e));

test("renomear passo, faixa e seta, e tracejar uma seta, mudam o código; mover não muda", async () => {
  let els = await scene(EXAMPLE);
  assert.equal(codeFromScene(els.map((e) => (metaKind(e) === "node" ? ({ ...e, x: e.x + 300, y: e.y + 200 } as El) : e))), EXAMPLE);
  els = change(els, "dsl-n-pedir-label", { text: "Compra", originalText: "Compra" });
  els = change(els, "dsl-g-g2-name", { text: "Comercial", originalText: "Comercial" });
  els = change(els, "dsl-e-2-label", { text: "tem", originalText: "tem" });
  els = change(els, "dsl-e-0", { strokeStyle: "dashed" });
  const code = codeFromScene(els)!;
  for (const line of ["raia\n", 'pedir "Compra" [forma: terminal]', 'grupo "Comercial" papel: servico {', "estoque > cobrar : tem", "pedir --> conferir"]) assert.ok(code.includes(line), `${line}\n${code}`);
  assert.deepEqual(parseCode(code).errors, []);
});

test("apagar uma faixa tira os passos dela e as setas deles, e o próximo Aplicar tira tudo do desenho", async () => {
  const els = await scene(EXAMPLE);
  const cut = els.map((e) => (e.id === "dsl-g-g3" ? ({ ...e, isDeleted: true } as El) : e));
  const found = decompile(cut)!;
  assert.equal(found.diagram.kind, "swimlane");
  assert.deepEqual(found.diagram.nodes.map((n) => n.id), ["pedir", "receber", "conferir", "estoque", "separar"]);
  assert.deepEqual(found.diagram.edges.map((e) => `${e.from} ${e.to}`), ["pedir conferir", "conferir estoque", "estoque pedir", "separar receber"]);
  assert.deepEqual(parseCode(codeFromScene(cut)!).errors, []);
  for (const id of ["dsl-n-cobrar", "dsl-n-pago-label", "dsl-n-cobrar-icon", "dsl-g-g3-pill", "dsl-e-4"]) assert.ok(found.owned.includes(id), id);
  // Apagar um passo tira só ele e as setas dele.
  const gone = decompile(els.map((e) => (e.id === "dsl-n-pago" ? ({ ...e, isDeleted: true } as El) : e)))!;
  assert.equal(gone.diagram.nodes.length, 7);
  assert.equal(gone.diagram.edges.length, 5);
  assert.deepEqual(parseCode(printDsl(gone.diagram)).errors, []);
});

test("passo colado de outro desenho, sem faixa aqui, fica fora do código e não é apagado pelo Aplicar", async () => {
  const els = await scene(EXAMPLE);
  const pasted = (await scene('x "Colado"\n')).map((e) => ({ ...e, id: `outro-${e.id}`, groupIds: ["outro"] }) as El);
  const found = decompile([...els, ...pasted])!;
  assert.equal(codeFromScene([...els, ...pasted]), EXAMPLE);
  assert.ok(pasted.every((e) => !found.owned.includes(e.id)));
});

test("arquivo hostil: modo forjado com faixa dentro de faixa ou sem faixa não quebra a leitura nem gera código com erro", async () => {
  const forge = (els: El[], kind: unknown) =>
    els.map((e) => {
      const m = e.customData?.dsl as { doc?: object } | undefined;
      return m?.doc ? ({ ...e, customData: { ...e.customData, dsl: { ...m, doc: { ...m.doc, kind } } } } as El) : e;
    });
  for (const source of ['grupo "A" {\n  grupo "B" {\n    b\n  }\n}\n', "a\nb\na > b\n"]) {
    const found = forge(await scene(source), "swimlane");
    assert.equal(decompile(found)!.diagram.kind, undefined);
    assert.deepEqual(parseCode(codeFromScene(found)!).errors, []);
  }
  assert.equal(decompile(forge(await scene(EXAMPLE), ["swimlane"]))!.diagram.kind, undefined);
});

test("trocar o estilo repinta sem mover faixa nem passo", async () => {
  const els = await scene(EXAMPLE);
  const { patches } = restyleScene(els, { style: { color: "strong", finish: "sketch", connector: "straight" } });
  for (const e of els.filter((x) => ["node", "group", "gpill"].includes(metaKind(x)!))) {
    const p = patches.get(e.id) ?? {};
    assert.ok(!("x" in p) && !("y" in p) && !("width" in p), e.id);
  }
  assert.ok([...patches.values()].some((p) => "points" in p));
});

// ------------------------------------------------------------------ orçamento, IA e agente

test("a raia tem orçamento próprio, num quadro só, e diz passos e ligações", () => {
  const d = read(EXAMPLE);
  assert.deepEqual(budgetOf(d), SWIMLANE_BUDGET);
  assert.deepEqual(framesOf(d), [{ name: "(raia)", nodes: 8, edges: 8 }]);
  assert.deepEqual(overBudget(framesOf(d), budgetOf(d)), []);
  const big = `raia\ngrupo "A" {\n${Array.from({ length: 13 }, (_, i) => `n${i}`).join("\n")}\n}\n${"n0 > n1\n".repeat(17)}`;
  const checked = checkCode(big);
  assert.ok(checked.ok && checked.kind === "swimlane");
  assert.deepEqual(checked.overBudget, ["A raia tem 13 passos (máximo 12) e 17 ligações (máximo 16)."]);
});

test("a edição por operações recusa a raia, com o que usar no lugar", () => {
  for (const budget of [true, false]) {
    assert.deepEqual(editCode(EXAMPLE, '{"ops":[{"op":"update_node","id":"pedir","label":"x"}]}', budget), { ok: false, errors: [SWIMLANE_NO_OPS] });
  }
});

test("o Aplicar do servidor desenha a raia e, de novo, troca o desenho sem deixar sobra", async () => {
  const first = await applyCode(EXAMPLE, []);
  assert.ok(first.ok);
  assert.equal(codeOf(first.elements), EXAMPLE);
  const second = await applyCode('raia\ngrupo "Só" {\n  x\n}\n', first.elements);
  assert.ok(second.ok);
  assert.equal(second.elements.filter((e) => !e.isDeleted).length, 5);
});

// ------------------------------------------------------------------ exportação

/** O que o editor guarda (índice e versão completos), para os exportadores. */
const stored = async (source: string) => {
  const { elements, files } = await compileDiagram(read(source), source);
  const list = elements.map(toSceneElement).map((e, i) => ({ isDeleted: false, version: 1, versionNonce: 1, index: `a${i}`, boundElements: null, groupIds: [], frameId: null, ...e }));
  return { elements: list as never[], files: Object.fromEntries(files.map((f) => [f.id, f])) };
};
const NAMES = ["CLIENTE", "VENDAS", "FINANCEIRO", "Faz o pedido", "Recebe o produto", "Tem estoque?", "Separa e envia", "Emite a cobrança", "não, avisa o cliente", "Do pedido à entrega"];

test("draw.io: faixas, passos e setas presas entre passos, com todo texto", async () => {
  const xml = writeDrawio({ ...(await stored(EXAMPLE)), title: "raia" });
  assert.doesNotThrow(() => parseXml(xml));
  const cells = [...xml.matchAll(/<mxCell [^>]*>/g)].map((m) => m[0]);
  const edges = cells.filter((c) => c.includes('edge="1"'));
  assert.equal(edges.length, 8);
  assert.ok(edges.every((c) => /source="[^"]+"/.test(c) && /target="[^"]+"/.test(c) && c.includes("endArrow=block")));
  assert.equal(edges.filter((c) => c.includes("dashed=1")).length, 1);
  for (const text of NAMES) assert.ok(cells.some((c) => c.includes(`value="${text}"`)), text);
});

test("Visio: faixas, passos e setas com ponta, com todo texto", async () => {
  const parts = unzipSync(writeVsdx({ ...(await stored(EXAMPLE)), title: "raia" }));
  const page = new TextDecoder().decode(parts["visio/pages/page1.xml"]);
  assert.doesNotThrow(() => parseXml(page));
  const lines = page.split("<Shape ").slice(1).filter((s) => s.includes('Cell N="BeginX"'));
  assert.equal(lines.length, 8);
  assert.ok(lines.every((s) => /N="EndArrow" V="[1-9]/.test(s)));
  for (const text of NAMES) assert.ok(page.includes(text), text);
});

// ------------------------------------------------------------------ entrada hostil e teto de tempo

/** O limite de uma chamada ao servidor (internal/dsl.DefaultTimeout); o teste não fica no limite exato. */
const SERVER_LIMIT_MS = 20_000;

test("nome de faixa e de passo hostil vai ao desenho como texto e volta ao código sem virar instrução", async () => {
  const hostile = 'a "b" <img src=x onerror=alert(1)> \\ } // fim';
  const quoted = `"${hostile.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
  const els = await scene(`raia\ngrupo ${quoted} {\n  a ${quoted}\n}\n`);
  const code = codeFromScene(change(els, "dsl-n-a-label", { text: `${hostile}\n}\ngrupo "x" {`, originalText: `${hostile}\n}\ngrupo "x" {` }))!;
  const back = read(code);
  assert.equal(back.groups.length, 1);
  assert.equal(back.nodes.length, 1);
  assert.equal(back.groups[0].name, hostile);
});

test("as maiores raias que o servidor aceita (300 passos, 600 setas) desenham bem abaixo do limite", async () => {
  const next = lehmer(7);
  const lanes = (count: number) => Array.from({ length: count }, (_, g) => `grupo "F${g}" {\n${Array.from({ length: 300 / count }, (_, i) => `n${g + i * count}`).join("\n")}\n}`).join("\n");
  const inputs = {
    sorteio: `raia\n${lanes(10)}\n${Array.from({ length: 600 }, () => `n${next(300)} > n${next(300)}`).join("\n")}\n`,
    "uma faixa por passo, com rótulos": `raia\n${lanes(300)}\n${Array.from({ length: 600 }, () => `n${next(300)} > n${next(300)}:x`).join("\n")}\n`,
    "todas entre dois passos, com rótulos": `raia\n${lanes(2)}\n${Array.from({ length: 600 }, (_, i) => (i % 2 ? "n0 > n1:rótulo" : "n1 > n0:rótulo")).join("\n")}\n`,
    "300 laços e 300 iguais": `raia\n${lanes(1)}\n${Array.from({ length: 600 }, (_, i) => (i % 2 ? "n0 > n0:x" : "n0 > n1:x")).join("\n")}\n`,
  };
  for (const [name, source] of Object.entries(inputs)) {
    assert.ok(source.length <= 20_000, `${name}: ${source.length}`);
    const d = read(source);
    assert.equal(d.edges.length, 600, name);
    const started = Date.now();
    await compileDiagram(d, source);
    const spent = Date.now() - started;
    if (process.env.SHOW_TIMES) console.log(`${name}: ${spent} ms`);
    assert.ok(spent < SERVER_LIMIT_MS / 4, `${name}: ${spent} ms`);
  }
});
