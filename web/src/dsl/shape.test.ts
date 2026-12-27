// Forma do nó (#383): decisão em losango e terminal em elipse. Linguagem, Mermaid, ida e volta
// código ↔ desenho, seta na borda da forma nos três conectores, os três casos de mover (seta presa,
// texto preso e grupo), e desenho salvo antes da forma, que não pode mudar.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { toSceneElement } from "../engine/draw.ts";
import { compileDiagram } from "./compile.ts";
import type { SceneElement } from "./decompile.ts";
import { codeFromScene, decompile, parseCode, printDsl, restyleScene } from "./index.ts";
import { layoutDiagram, nodeSize } from "./layout.ts";
import { applyOps, parseOps } from "./ops.ts";
import { parseDsl } from "./parser.ts";

type El = SceneElement & Record<string, any>;

const fixture = (name: string) => readFileSync(new URL(`../../test/fixtures/${name}`, import.meta.url), "utf8");

const read = (source: string) => {
  const r = parseCode(source);
  assert.deepEqual(r.errors, [], source);
  return r.diagram;
};
const scene = async (source: string): Promise<El[]> => {
  const { elements } = await compileDiagram(read(source), source);
  return elements.map(toSceneElement) as unknown as El[];
};
const get = (elements: El[], id: string) => elements.find((e) => e.id === id)!;

const FLUXO = `inicio "Início" [forma: terminal]
ok "Aprovado?" [forma: decisao]
seguir "Seguir"
revisar "Revisar"
fim "Fim" [forma: terminal]
inicio > ok
ok > seguir : sim
ok > revisar : não
revisar > ok : de novo
seguir > fim
`;

// ---------------------------------------------------------------- linguagem

test("forma: lida em português e em inglês, e escrita de volta no idioma do código", () => {
  const pt = read('a "A" [forma: decisao]\nb [forma: terminal]\nc [forma: caixa]\nd');
  assert.deepEqual(pt.nodes.map((n) => n.shape), ["decision", "terminal", undefined, undefined]);
  assert.equal(pt.lang, "pt");
  // `caixa` é o padrão: nem a chave existe no nó.
  assert.ok(!("shape" in pt.nodes[2]));
  const en = read('group "G" {\n  a [shape: decision]\n  b [shape: terminal, caption: "x"]\n}');
  assert.deepEqual(en.nodes.map((n) => n.shape), ["decision", "terminal"]);
  assert.equal(en.lang, "en");
  assert.match(printDsl(en), /a \[shape: decision\]/);
  assert.match(printDsl(pt), /a "A" \[forma: decisao\]/);
  assert.match(printDsl(pt), /^b \[forma: terminal\]$/m);
  assert.doesNotMatch(printDsl(pt), /caixa|box/);
  // Acento e caixa alta valem.
  assert.equal(read('a [Forma: Decisão]').nodes[0].shape, "decision");
});

test("forma: escrever, imprimir e ler de novo dá o mesmo diagrama", () => {
  const first = read(FLUXO);
  const second = read(printDsl(first));
  assert.deepEqual(second.nodes, first.nodes);
  assert.deepEqual(second.edges, first.edges);
});

test("forma: nome desconhecido, forma num grupo e forma com ícone dizem o que está errado", () => {
  const bad = parseDsl('a [forma: hexagono]');
  assert.deepEqual(bad.errors.map((e) => [e.line, e.column, e.message.split(".")[0]]), [[1, 11, 'Forma desconhecida "hexagono"']]);
  assert.match(bad.errors[0].message, /caixa, decisao, terminal/);
  assert.match(parseDsl('grupo "G" [forma: decisao] {\n a\n}').errors[0].message, /Atributo desconhecido "forma"/);
  // Com ícone, nas duas ordens; a mensagem diz o que fazer.
  for (const code of ["a [icone: globo, forma: decisao]", "a [forma: terminal, icone: globo]"]) {
    const { errors } = parseDsl(code);
    assert.equal(errors.length, 1, code);
    assert.equal(errors[0].message, "Um nó tem forma ou ícone, não os dois: tire um deles.");
  }
  // `caixa` não é forma de verdade: com ícone, vale.
  assert.deepEqual(parseDsl("a [icone: globo, forma: caixa]").errors, []);
  assert.deepEqual(parseDsl("a [forma: caixa, icone: globo]").errors, []);
  // Texto hostil na mensagem não vira linha nova.
  const hostile = parseDsl('a [forma: "x\\"\u202e\u0007y"]');
  assert.ok(hostile.errors.every((e) => !/[\u0007\u202e\n]/.test(e.message)));
});

test("forma: nó chamado forma continua sendo um nó", () => {
  assert.deepEqual(parseDsl("forma\nforma > forma").errors, []);
});

// ---------------------------------------------------------------- Mermaid

test("Mermaid: {} vira decisão e (()) vira terminal; o cilindro segue com o ícone de banco", () => {
  const { diagram, errors } = parseCode(`flowchart TD
  A((Início)) --> B{Aprovado?}
  B -->|sim| C[Seguir]
  B -->|não| D{{Hexágono}}
  C --> E[(Postgres)]
  E --> F(Fim)
  D --> G((Fim))`);
  assert.deepEqual(errors, []);
  const of = (id: string) => diagram.nodes.find((n) => n.id === id)!;
  assert.equal(of("A").shape, "terminal");
  assert.equal(of("B").shape, "decision");
  assert.equal(of("B").label, "Aprovado?");
  assert.equal(of("G").shape, "terminal");
  for (const id of ["C", "D", "F"]) assert.equal(of(id).shape, undefined, `${id} fica caixa`);
  assert.equal(of("E").icon, "database");
  assert.equal(of("E").shape, undefined);
  // O mesmo nó escrito de novo vale pela última forma; sem forma nova, continua como estava.
  const again = parseCode("flowchart LR\nA{x} --> B\nA --> B\nB[(db)]\nB{depois}\nC((c))\nC[c]").diagram;
  const at = (id: string) => again.nodes.find((n) => n.id === id)!;
  assert.equal(at("A").shape, "decision");
  assert.equal(at("B").shape, "decision");
  assert.equal(at("B").icon, undefined, "nó tem forma ou ícone");
  assert.equal(at("C").shape, undefined);
  // E o que sai impresso lê de volta sem erro.
  assert.deepEqual(parseDsl(printDsl(diagram)).errors, []);
  assert.deepEqual(parseDsl(printDsl(again)).errors, []);
});

test("Mermaid: fluxo.mmd sai com o losango no lugar certo", () => {
  const { diagram } = parseCode(fixture("fluxo.mmd"));
  assert.deepEqual(diagram.nodes.map((n) => [n.id, n.shape ?? null]), [["A", null], ["B", "decision"], ["C", null], ["D", null], ["E", null]]);
  assert.match(printDsl(diagram), /^B "Aprovado\?" \[forma: decisao\]$/m);
});

// ---------------------------------------------------------------- layout

test("layout: o texto cabe dentro do losango e da elipse, não só da caixa em volta", () => {
  // Retângulo do texto (nome e legenda) contra o contorno da forma, do rótulo curto ao mais comprido (80).
  const text = (label: string) => ({ w: label.length * 17 * 0.58, h: Math.ceil(17 * 1.3) });
  for (const label of ["Ok", "Aprovado?", "x".repeat(40), "m".repeat(80)]) {
    for (const caption of [undefined, "legenda do nó"]) {
      for (const shape of ["decision", "terminal"] as const) {
        const { width, height } = nodeSize({ id: "n", label, caption, shape, group: null, order: 0 });
        const { w, h: lineHeight } = text(label);
        const h = lineHeight + (caption ? 15 : 0);
        // Canto do retângulo do texto, em unidades de meia largura e meia altura.
        const [u, v] = [w / 2 / (width / 2), h / 2 / (height / 2)];
        const inside = shape === "decision" ? u + v <= 1 : u * u + v * v <= 1;
        assert.ok(inside, `${shape} ${label.slice(0, 12)} ${caption ?? ""}: ${width}×${height}`);
      }
    }
  }
  // Mais espaço que a caixa de sempre, e a caixa de sempre não mudou.
  const box = nodeSize({ id: "n", label: "Ok", group: null, order: 0 });
  assert.deepEqual(box, { width: 120, height: 44 });
  assert.ok(nodeSize({ id: "n", label: "Ok", shape: "decision", group: null, order: 0 }).height > box.height);
  // Forma não vale com ícone: o nó continua do tamanho do ícone.
  assert.deepEqual(nodeSize({ id: "n", label: "x", icon: "globe", shape: "decision", group: null, order: 0 }), nodeSize({ id: "n", label: "x", icon: "globe", group: null, order: 0 }));
});

test("layout: nós com forma não se sobrepõem em nenhuma direção", async () => {
  for (const direction of ["right", "left", "down", "up"] as const) {
    const d = read(FLUXO);
    d.style.direction = direction;
    const l = await layoutDiagram(d);
    const boxes = d.nodes.map((n) => [n.id, l.nodes[n.id]] as const);
    boxes.forEach(([a, p], i) => {
      for (const [b, q] of boxes.slice(i + 1)) {
        assert.ok(!(p.x < q.x + q.width && q.x < p.x + p.width && p.y < q.y + q.height && q.y < p.y + p.height), `${direction}: ${a} × ${b}`);
      }
    });
  }
});

// ---------------------------------------------------------------- desenho: forma, texto e seta na borda

/** Quão fundo do contorno da forma está o ponto: 1 é na borda, menos que 1 por dentro, mais que 1 por fora. */
const depth = (el: El, [x, y]: [number, number]) => {
  const [rx, ry] = [el.width / 2, el.height / 2];
  const [u, v] = [(x - el.x - rx) / rx, (y - el.y - ry) / ry];
  if (el.type === "diamond") return Math.abs(u) + Math.abs(v);
  if (el.type === "ellipse") return Math.hypot(u, v);
  return Math.max(Math.abs(u), Math.abs(v));
};

const ends = (arrow: El): [[number, number], [number, number]] => {
  const pts = arrow.points as [number, number][];
  return [[arrow.x + pts[0][0], arrow.y + pts[0][1]], [arrow.x + pts[pts.length - 1][0], arrow.y + pts[pts.length - 1][1]]];
};

/** Cada ponta de seta que chega num nó com forma encosta no contorno dela, a menos de 3 px. */
const touches = (elements: El[], where: string) => {
  let checked = 0;
  for (const arrow of elements.filter((e) => e.type === "arrow" && !e.isDeleted)) {
    const [from, to] = [arrow.startBinding, arrow.endBinding].map((b) => get(elements, b.elementId));
    for (const [tile, point] of [[from, ends(arrow)[0]], [to, ends(arrow)[1]]] as const) {
      if (tile.type === "rectangle") continue;
      const gap = (depth(tile, point) - 1) * Math.min(tile.width, tile.height) / 2;
      assert.ok(Math.abs(gap) <= 3, `${where}: ${arrow.id} a ${tile.id} fica a ${gap.toFixed(1)} px do contorno`);
      checked++;
    }
  }
  return checked;
};

test("desenho: losango e elipse com o texto dentro, e as setas na borda delas nos três conectores", async () => {
  for (const direction of ["right", "left", "down", "up"]) {
    const base = await scene(`estilo direcao: ${direction}\n${FLUXO}`);
    assert.equal(get(base, "dsl-n-ok").type, "diamond");
    assert.equal(get(base, "dsl-n-inicio").type, "ellipse");
    assert.equal(get(base, "dsl-n-seguir").type, "rectangle");
    // O texto fica no meio da forma, que é onde cabe.
    for (const id of ["ok", "inicio", "fim"]) {
      const [tile, label] = [get(base, `dsl-n-${id}`), get(base, `dsl-n-${id}-label`)];
      assert.ok(Math.abs(tile.x + tile.width / 2 - (label.x + label.width / 2)) < 0.5, `${direction} ${id}: centro x`);
      assert.ok(Math.abs(tile.y + tile.height / 2 - (label.y + label.height / 2)) < 0.5, `${direction} ${id}: centro y`);
      const corner = [label.x, label.y] as [number, number];
      assert.ok(depth(tile, corner) < 1 && depth(tile, [label.x + label.width, label.y + label.height]) < 1, `${direction} ${id}: o texto passa do contorno`);
    }
    let checked = 0;
    for (const connector of ["elbow", "straight", "arc"] as const) {
      const style = connector === "elbow" ? base : (() => {
        const { patches } = restyleScene(base, { style: { connector } });
        return base.map((e) => ({ ...e, ...patches.get(e.id) })) as El[];
      })();
      checked += touches(style, `${direction} ${connector}`);
    }
    // 3 conectores × 6 pontas em nó com forma: início > ok, ok > seguir, ok > revisar, revisar > ok (volta) e seguir > fim.
    assert.equal(checked, 3 * 6, direction);
  }
});

test("desenho: a seta reta não para na caixa em volta do losango", async () => {
  // Dois nós em diagonal: a reta centro a centro cruza o losango bem longe dos cantos da caixa.
  const base = await scene("estilo conector: reto\nestilo direcao: baixo\na [forma: decisao]\nb [forma: decisao]\nx\ny\na > x\na > y\nx > b\ny > b");
  const { patches } = restyleScene(base, { style: { connector: "straight" } });
  const out = base.map((e) => ({ ...e, ...patches.get(e.id) })) as El[];
  const diagonal = out.filter((e) => e.type === "arrow").filter((e) => {
    const [[x1, y1], [x2, y2]] = ends(e);
    return Math.abs(x1 - x2) > 5 && Math.abs(y1 - y2) > 5;
  });
  assert.ok(diagonal.length > 0, "nenhuma reta inclinada para conferir");
  assert.ok(touches(out, "reto") >= 4);
});

// ---------------------------------------------------------------- ida e volta

test("código → desenho → código: a forma volta do jeito que foi escrita", async () => {
  const source = `// um fluxo\n${FLUXO}`;
  const elements = await scene(source);
  // Sem mudança no desenho, volta o texto escrito, comentário e tudo.
  assert.equal(codeFromScene(elements), source);
  const found = decompile(elements)!;
  assert.deepEqual(found.diagram.nodes.map((n) => [n.id, n.shape ?? null]), [["inicio", "terminal"], ["ok", "decision"], ["seguir", null], ["revisar", null], ["fim", "terminal"]]);
  // O desenho muda (renomear um nó): o código sai na forma canônica e ainda leva as formas.
  const edited = elements.map((e) => (e.id === "dsl-n-seguir-label" ? { ...e, text: "Seguir já", originalText: "Seguir já" } : e));
  const canonical = codeFromScene(edited)!;
  assert.match(canonical, /^ok "Aprovado\?" \[forma: decisao\]$/m);
  assert.match(canonical, /^inicio "Início" \[forma: terminal\]$/m);
  assert.doesNotMatch(canonical, /^\/\//m);
  // E aplicar esse código dá o mesmo desenho, elemento por elemento.
  const again = await scene(canonical);
  const tiles = (list: El[]) => list.filter((e) => /^dsl-n-[a-z]+$/.test(e.id)).map((e) => [e.id, e.type, e.x, e.y, e.width, e.height]);
  assert.deepEqual(tiles(again), tiles(edited));
  assert.equal(codeFromScene(again), canonical);
});

test("código → desenho → código: forma e papel, legenda e grupo juntos, em inglês também", async () => {
  const source = 'group "G" role: service {\n  d "Pick?" [shape: decision, caption: "uma legenda", role: security]\n  e [shape: terminal]\n}\nd > e : go\n';
  const elements = await scene(source);
  assert.equal(codeFromScene(elements), source);
  assert.equal(get(elements, "dsl-n-d").type, "diamond");
  // Troca de papel no desenho: o losango segue losango e o código diz a forma e o papel novo.
  const out = restyleScene(elements, { role: { ids: ["dsl-n-d"], role: "dados" } });
  const recolored = elements.map((e) => ({ ...e, ...out.patches.get(e.id) })) as El[];
  assert.equal(get(recolored, "dsl-n-d").type, "diamond");
  assert.match(codeFromScene(recolored)!, /d "Pick\?" \[shape: decision, caption: "uma legenda", role: data\]/);
});

test("desenho → código: trocar a figura do nó no editor muda a forma no código", async () => {
  const elements = await scene("a\nb\na > b");
  const edited = elements.map((e) => (e.id === "dsl-n-a" ? { ...e, type: "diamond" } : e.id === "dsl-n-b" ? { ...e, type: "ellipse" } : e));
  assert.match(codeFromScene(edited)!, /^a \[forma: decisao\]$/m);
  assert.match(codeFromScene(edited)!, /^b \[forma: terminal\]$/m);
  // Losango de volta a retângulo: a forma sai do código.
  const back = edited.map((e) => (e.id === "dsl-n-a" ? { ...e, type: "rectangle" } : e));
  assert.doesNotMatch(codeFromScene(back)!, /^a \[/m);
  // Um nó com ícone nunca ganha forma, seja qual for a figura do quadrado.
  const iconic = await scene("a [icone: globo]\nb\na > b");
  const odd = iconic.map((e) => (e.id === "dsl-n-a" ? { ...e, type: "diamond" } : e));
  assert.equal(codeFromScene(odd), "a [icone: globo]\nb\na > b");
  // Tipo de elemento vindo de um arquivo de fora, com nome de propriedade do objeto.
  const hostile = elements.map((e) => (e.id === "dsl-n-a" ? { ...e, type: "constructor" } : e.id === "dsl-n-b" ? { ...e, type: "__proto__" } : e));
  assert.doesNotMatch(codeFromScene(hostile)!, /forma/);
});

test("forma e ícone: o desenho de um nó com ícone não troca de figura", async () => {
  const elements = await scene("a [icone: globo]\nb [forma: decisao]\na > b");
  assert.equal(get(elements, "dsl-n-a").type, "rectangle");
  assert.equal(get(elements, "dsl-n-b").type, "diamond");
});

// ---------------------------------------------------------------- os três casos de mover

/** Move o nó e as partes dele (nome, legenda), como o editor move uma seleção. */
const moved = (elements: El[], id: string, dx: number, dy: number): El[] =>
  elements.map((el) => (el.id === id || el.id.startsWith(`${id}-`) ? { ...el, x: el.x + dx, y: el.y + dy } : el));

test("mover: a seta presa continua presa ao losango e ao lugar de onde ele saiu para onde foi", async () => {
  const elements = await scene("estilo direcao: baixo\na\nok [forma: decisao]\nb\na > ok\nok > b");
  const arrow = get(elements, "dsl-e-0");
  assert.equal(arrow.endBinding.elementId, "dsl-n-ok");
  assert.ok(get(elements, "dsl-n-ok").boundElements.some((b: { id: string }) => b.id === "dsl-e-0" || b.id === "dsl-e-1"));
  // Move o losango: o código não muda (posição não conta), e as setas continuam ligando os mesmos nós.
  const after = moved(elements, "dsl-n-ok", 160, 0);
  assert.equal(codeFromScene(after), "estilo direcao: baixo\na\nok [forma: decisao]\nb\na > ok\nok > b");
  assert.deepEqual(
    decompile(after)!.diagram.edges.map((e) => [e.from, e.to]),
    [["a", "ok"], ["ok", "b"]],
  );
  // O conector recalculado leva a ponta da seta ao contorno do losango no lugar novo.
  const { patches } = restyleScene(after, { style: { connector: "straight" } });
  const redrawn = after.map((e) => ({ ...e, ...patches.get(e.id) })) as El[];
  assert.ok(touches(redrawn, "losango movido") >= 2);
  // Nó movido para o lado dos outros: a rota guardada não vale mais e o cotovelo novo sai no meio do lado do losango.
  const elbow = restyleScene(after, { style: { connector: "arc" } });
  const curved = after.map((e) => ({ ...e, ...elbow.patches.get(e.id) })) as El[];
  assert.ok(touches(curved, "losango movido, arco") >= 2);
});

test("mover: o texto preso ao losango e à elipse acompanha o contêiner, e o rótulo da seta fica no lugar", async () => {
  const elements = await scene("a [forma: terminal]\nok [forma: decisao]\na > ok : sim");
  // Texto preso: o nome que a pessoa escreve dentro da forma, no editor, vale como rótulo do nó.
  const at = get(elements, "dsl-n-ok");
  const bound: El = { id: "t-ok", type: "text", text: "Pode?", originalText: "Pode?", containerId: "dsl-n-ok", x: at.x + at.width / 2 - 20, y: at.y + at.height / 2 - 8, width: 40, height: 16 };
  const withBound = [...elements.filter((e) => e.id !== "dsl-n-ok-label"), bound];
  const code = codeFromScene(withBound)!;
  assert.match(code, /^ok "Pode\?" \[forma: decisao\]$/m);
  // A forma do contêiner cresce e muda de lugar: o texto continua sendo o rótulo, a seta continua ligada.
  const grown = withBound.map((e) => (e.id === "dsl-n-ok" ? { ...e, x: e.x + 40, width: e.width + 60, height: e.height + 30 } : e));
  assert.match(codeFromScene(grown)!, /^ok "Pode\?" \[forma: decisao\]$/m);
  assert.deepEqual(decompile(grown)!.diagram.edges.map((e) => [e.from, e.to, e.label]), [["a", "ok", "sim"]]);
  // O restyle (fonte e tamanho) recentra o nome do nó dentro do losango, preso ou não.
  const out = restyleScene(withBound, { style: { text: "l", font: "mono" } });
  const styled = withBound.map((e) => ({ ...e, ...out.patches.get(e.id) })) as El[];
  const [tile, text] = [get(styled, "dsl-n-ok"), get(styled, "t-ok")];
  assert.ok(Math.abs(text.x + text.width / 2 - (tile.x + tile.width / 2)) < 1 && Math.abs(text.y + text.height / 2 - (tile.y + tile.height / 2)) < 1, "nome fora do centro");
  // O rótulo da seta (a etiqueta "sim") não sai do desenho nem muda de dono.
  assert.ok(get(styled, "dsl-e-0-label"));
  assert.equal(decompile(styled)!.diagram.edges[0].label, "sim");
});

test("mover: o grupo com formas dentro mexe com tudo o que tem, e a forma fica", async () => {
  const source = 'grupo "Revisão" {\n  ok "Aprovado?" [forma: decisao]\n  fim [forma: terminal]\n}\nok > fim : sim\n';
  const elements = await scene(source);
  const inside = new Set(elements.filter((e) => e.id.startsWith("dsl-n-ok") || e.id.startsWith("dsl-n-fim") || e.id.startsWith("dsl-g-g1") || e.id.startsWith("dsl-e-0")).map((e) => e.id));
  const after = elements.map((e) => (inside.has(e.id) ? { ...e, x: e.x + 300, y: e.y + 120 } : e));
  // Mover o grupo inteiro não muda o código; o grupo, o losango e a elipse seguem do mesmo jeito.
  assert.equal(codeFromScene(after), source);
  const found = decompile(after)!;
  assert.deepEqual(found.diagram.nodes.map((n) => [n.id, n.shape, n.group]), [["ok", "decision", "g1"], ["fim", "terminal", "g1"]]);
  assert.equal(found.owned.length, elements.length);
  // Tirar o grupo (apagar a caixa dele) sobe os nós, sem tirar a forma.
  const ungrouped = elements.map((e) => (e.id.startsWith("dsl-g-g1") ? { ...e, isDeleted: true } : e));
  const code = codeFromScene(ungrouped)!;
  assert.match(code, /^ok "Aprovado\?" \[forma: decisao\]$/m);
  assert.match(code, /^fim \[forma: terminal\]$/m);
  assert.doesNotMatch(code, /grupo/);
});

// ---------------------------------------------------------------- desenho salvo antes da forma

test("desenho salvo antes da forma: abre igual e aplicar o código de novo não muda um elemento", async () => {
  const saved = JSON.parse(fixture("antes-da-forma.json")) as Record<string, { source: string; elements: El[] }>;
  assert.deepEqual(Object.keys(saved), ["arquitetura.dsl", "pedido.dsl", "fluxo.mmd"]);
  for (const [name, { source, elements }] of Object.entries(saved)) {
    assert.ok(elements.every((e) => e.type !== "diamond" && e.type !== "ellipse"), `${name}: só há retângulos`);
    // Abrir: o código que o painel mostra é o que estava guardado.
    assert.equal(codeFromScene(elements), source, name);
    const found = decompile(elements)!;
    assert.ok(found.diagram.nodes.every((n) => n.shape === undefined), `${name}: nenhum nó ganhou forma`);
    assert.equal(found.owned.length, elements.length, name);
    // Aplicar de novo: o mesmo código sai nos mesmos elementos.
    const { diagram, errors } = parseCode(source);
    assert.deepEqual(errors, [], name);
    const { elements: now } = await compileDiagram(diagram, source);
    // Pelo JSON, que é o que o arquivo guarda: sem as chaves `undefined` do objeto.
    assert.deepEqual(JSON.parse(JSON.stringify(now.map(toSceneElement))), elements, name);
  }
});

// ---------------------------------------------------------------- IA: operações

const apply = (source: string, ops: unknown) => {
  const parsed = parseOps(ops);
  assert.ok(parsed.ok, JSON.stringify(parsed));
  return applyOps(read(source), parsed.ops);
};

test("IA: add_node e update_node aceitam forma, e a conferência recusa forma com ícone e nome desconhecido", () => {
  const added = apply("a\nb\na > b", { ops: [{ op: "add_node", id: "ok", label: "Pode?", shape: "decisao" }, { op: "add_node", id: "fim", shape: "terminal" }, { op: "add_edge", from: "b", to: "ok" }] });
  assert.ok(added.ok);
  assert.deepEqual(added.diagram.nodes.map((n) => n.shape ?? null), [null, null, "decision", "terminal"]);
  assert.match(printDsl(added.diagram), /ok "Pode\?" \[forma: decisao\]/);
  // O inglês também vale, e `caixa` é não ter forma.
  assert.equal(apply("a", { ops: [{ op: "add_node", id: "x", shape: "decision" }] }).ok && true, true);

  const changed = apply("a\nok [forma: decisao]\na > ok", { ops: [{ op: "update_node", id: "a", shape: "terminal" }, { op: "update_node", id: "ok", shape: "box" }] });
  assert.ok(changed.ok);
  assert.deepEqual(changed.diagram.nodes.map((n) => n.shape ?? null), ["terminal", null]);
  assert.deepEqual(changed.preview.changed.map((c) => [c.id, c.what]), [["a", ["forma: terminal (elipse)"]], ["ok", ["forma: caixa"]]]);
  const cleared = apply("ok [forma: decisao]", { ops: [{ op: "update_node", id: "ok", shape: null }] });
  assert.ok(cleared.ok && cleared.diagram.nodes[0].shape === undefined);

  // Forma com ícone: recusa, e o que a mensagem manda fazer funciona.
  const both = apply("a [icone: globo]", { ops: [{ op: "update_node", id: "a", shape: "decisao" }] });
  assert.ok(!both.ok);
  assert.match(both.errors[0], /forma ou ícone, não os dois/);
  assert.ok(!apply("a", { ops: [{ op: "add_node", id: "b", icon: "globo", shape: "decisao" }] }).ok);
  const swapped = apply("a [icone: globo]", { ops: [{ op: "update_node", id: "a", icon: null, shape: "decisao" }] });
  assert.ok(swapped.ok && swapped.diagram.nodes[0].shape === "decision" && swapped.diagram.nodes[0].icon === undefined);
  const other = apply("a [forma: decisao]", { ops: [{ op: "update_node", id: "a", icon: "globo" }] });
  assert.ok(!other.ok);

  for (const bad of [{ shape: "hexagono" }, { shape: 3 }, { shape: ["decisao"] }]) {
    const r = parseOps({ ops: [{ op: "add_node", id: "x", ...bad }] });
    assert.ok(!r.ok, JSON.stringify(bad));
  }
  assert.ok(!parseOps({ ops: [{ op: "add_node", id: "x", shape: null }] }).ok);
  assert.ok(!parseOps({ ops: [{ op: "add_edge", from: "a", to: "b", shape: "decisao" }] }).ok);
});

// ---------------------------------------------------------------- renomear o nó com ícone (#485)

test("renomear o nome de um nó com ícone muda só a linha dele, sem nó nem ligação novos, no diagrama comum e na sequência", async () => {
  const lines = (code: string) => code.split("\n").filter((l) => l.trim());
  for (const [source, rename] of [
    ['a "API" [icone: servidor]\nb "Banco" [icone: banco]\na > b : sql\n', 'a "Servidor" [icone: servidor]'],
    ['sequencia\na "API" [icone: servidor]\nb "Banco" [icone: banco]\na > b : sql\nb > a : ok\n', 'a "Servidor" [icone: servidor]'],
  ] as const) {
    const elements = await scene(source);
    const before = lines(codeFromScene(elements)!);
    const edited = elements.map((e) => (e.id === "dsl-n-a-label" ? { ...e, text: "Servidor", originalText: "Servidor" } : e));
    const after = lines(codeFromScene(edited)!);
    assert.equal(after.length, before.length, "nó ou ligação novos no código");
    assert.deepEqual(after.filter((l) => !before.includes(l)), [rename]);
    assert.deepEqual(before.filter((l) => !after.includes(l)), [before.find((l) => l.startsWith('a "API"'))]);
    assert.equal(decompile(edited)!.diagram.nodes.length, 2);
  }
});
