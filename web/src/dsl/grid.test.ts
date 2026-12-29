// Grade (#441): a linguagem, o layout, a ida e volta desenho ↔ código, "Aplicar" sobre o que a mão pôs, a exportação e o teto de tempo.
import assert from "node:assert/strict";
import { test } from "node:test";

import { unzipSync } from "fflate";

import { applyCode, checkCode, codeOf, editCode } from "../agent/apply.ts";
import { toSceneElement } from "../engine/draw.ts";
import { hasCodeNode, nodeOf, opensNameEditor } from "../engine/flow.ts";
import { writeDrawio } from "../formats/drawio-write.ts";
import { writeVsdx } from "../formats/vsdx.ts";
import { parseXml } from "../formats/xml.ts";
import { previewFromCode } from "../models/preview.ts";
import { compileDiagram } from "./compile.ts";
import type { SceneElement } from "./decompile.ts";
import { GRID_BUDGET, budgetOf, framesOf, overBudget } from "./frames.ts";
import { layoutGrid } from "./grid.ts";
import { codeFromScene, decompile, parseCode, printDsl, restyleScene, styleFromScene } from "./index.ts";
import { drawKeepingHand } from "./keepHand.ts";
import type { Box, Layout } from "./layout.ts";
import { DSL_LIMITS, type Diagram } from "./model.ts";
import { GRID_NO_OPS } from "./ops.ts";
import { GRID_NO_ARROWS, GRID_NO_COLUMNS, GRID_NO_GROUP, GRID_NO_ISOMETRIC } from "./parser.ts";
import { overlapping } from "./route.ts";

const STORY = `grade

titulo: Story map do editor

colunas: "Entrar", "Desenhar", "Compartilhar"
linhas: "Release 1", "Release 2"

h1 "Login com Google" [coluna: "Entrar", linha: "Release 1", icone: cadeado]
h2 "Caixas e setas" [coluna: "Desenhar", linha: "Release 1", largura: 2, papel: servico]
h3 "Link de leitura" [coluna: "Compartilhar", linha: "Release 1", legenda: "sem login"]
h5 "Código do diagrama" [coluna: "Desenhar", linha: "Release 2", icone: codigo, legenda: "nos dois sentidos"]
h6 "Ícones" [coluna: "Desenhar", linha: "Release 2", forma: terminal]
h7 "Tem comentário?" [coluna: "Compartilhar", linha: "Release 2", forma: decisao]

destaque h5: primeiro
nota h7: Decidir com o time
`;
const MATRIX = `grade

titulo: Priorização

colunas: "Pouco esforço", "Muito esforço"
linhas: "Alto impacto", "Baixo impacto"
eixos: "Esforço", "Impacto"

p1 "Atalhos de teclado" [coluna: "Pouco esforço", linha: "Alto impacto", papel: destaque]
p2 "Modo escuro" [coluna: "Pouco esforço", linha: "Alto impacto"]
p3 "Edição ao vivo" [coluna: "Muito esforço", linha: "Alto impacto"]
p4 "Novo ícone" [coluna: "Pouco esforço", linha: "Baixo impacto"]
`;
const BENTO = `grade

colunas: 4
linhas: 2

b1 "Usuários ativos" [coluna: 1, linha: 1, largura: 2, icone: usuarios]
b2 "Erros" [coluna: 3, linha: 1]
b5 "Lançamentos" [coluna: 2, linha: 2, largura: 3]
`;
const RETRO = `grade

colunas: "Foi bem", "Ações"

b1 "Deploy sem susto" [coluna: "Foi bem"]
b2 "Revisão rápida" [coluna: "Foi bem"]
a1 "Modelo de issue" [coluna: "Ações"]
`;
const ALL = { STORY, MATRIX, BENTO, RETRO };

const read = (source: string): Diagram => {
  const r = parseCode(source);
  assert.deepEqual(r.errors, [], source);
  return r.diagram;
};
const errorsOf = (source: string) => parseCode(source).errors.map((e) => [e.line, e.column, e.message]);

type El = SceneElement & Record<string, any>;
const scene = async (source: string) => (await compileDiagram(read(source), source)).elements.map(toSceneElement) as unknown as El[];
const kindOf = (el: El) => el.customData?.dsl?.k as string | undefined;
const change = (els: El[], id: string, patch: Record<string, unknown>) => {
  assert.ok(els.some((e) => e.id === id), id);
  return els.map((e) => (e.id === id ? ({ ...e, ...patch } as El) : e));
};
const typed = (els: El[], id: string, text: string) => change(els, id, { text, originalText: text });
const forge = (els: El[], kind: string, patch: object) => els.map((e) => (kindOf(e) === kind ? ({ ...e, customData: { ...e.customData, dsl: { ...e.customData!.dsl, ...patch } } } as El) : e));
const inside = (a: Box, b: Box, by = 0) => a.x >= b.x + by && a.y >= b.y + by && a.x + a.width <= b.x + b.width - by && a.y + a.height <= b.y + b.height - by;
const lehmer = (seed: number) => {
  let state = seed;
  return (n: number) => (state = (state * 48271) % 2147483647) % n;
};

/** Cada cartão dentro das células dele, e nenhum sobre outro. */
const assertClear = (d: Diagram, l: Layout, where: string) => {
  const { box, outer, xs, ys } = l.board!;
  const side = Array.isArray(d.board!.rows) ? 1 : 0;
  const head = Array.isArray(d.board!.columns) ? 1 : 0;
  assert.ok(inside(box, outer), where);
  for (const [i, n] of d.nodes.entries()) {
    const { column, row, span } = n.cell!;
    const cell = { x: xs[side + column], y: ys[head + row], width: xs[side + column + span] - xs[side + column], height: ys[head + row + 1] - ys[head + row] };
    assert.ok(inside(l.nodes[n.id], cell, 15.9), `${where}: ${n.id} fora da célula`);
    for (const o of d.nodes.slice(i + 1)) assert.ok(!overlapping(l.nodes[n.id], l.nodes[o.id]), `${where}: ${n.id} × ${o.id}`);
  }
};

// ------------------------------------------------------------------ a linguagem

test("grade liga o modo: colunas, linhas, eixos e cartões, e o código canônico é o mesmo", () => {
  for (const source of Object.values(ALL)) assert.equal(printDsl(read(source)), source);
  const d = read(MATRIX);
  assert.equal(d.kind, "grid");
  assert.deepEqual(d.board, { columns: ["Pouco esforço", "Muito esforço"], rows: ["Alto impacto", "Baixo impacto"], axes: ["Esforço", "Impacto"] });
  assert.deepEqual(d.nodes.map((n) => n.cell), [{ column: 0, row: 0, span: 1 }, { column: 0, row: 0, span: 1 }, { column: 1, row: 0, span: 1 }, { column: 0, row: 1, span: 1 }]);
  assert.deepEqual(read(BENTO).board, { columns: 4, rows: 2 });
  assert.deepEqual(read(BENTO).nodes[2].cell, { column: 1, row: 1, span: 3 });
  assert.deepEqual(read(RETRO).board, { columns: ["Foi bem", "Ações"] });
});

test("em inglês, volta no idioma, e acento e caixa das palavras não importam", () => {
  const en = 'grid\n\ncolumns: "Discover", "Build"\nrows: "Now"\naxes: "Stage"\n\nc1 "Sign-in" [column: "Discover", row: "Now", span: 2, role: data]\n';
  const d = read(en);
  assert.equal(d.lang, "en");
  assert.equal(printDsl(d), en);
  assert.equal(read('GRADE\nColunas: A, B\nEIXOS: X\nc [Coluna: B]\n').nodes[0].cell!.column, 1);
});

test("`grade` só liga o modo sozinha e antes de tudo, e as palavras dela só valem dentro do modo", async () => {
  for (const source of ["a\ngrade\n", 'grade "grade"\na\n', "grade > a\ngrade\na\n", "grade [papel: dados]\n"]) {
    const d = read(source);
    assert.equal(d.kind, undefined, source);
    assert.ok(d.nodes.some((n) => n.id === "grade"), source);
    assert.equal(codeFromScene(await scene(source)), source);
  }
  // Um nó com o nome do modo, sozinho no código canônico, leva o rótulo.
  assert.equal(printDsl(read('grade "grade"\n')), 'grade "grade"\n');
  for (const source of ['colunas: "A"', "linhas: 2", 'eixos: "X"', "a [coluna: 1]", "a [largura: 2]", "a [linha: 1]"]) assert.equal(errorsOf(source).length, 1, source);
  // Dentro dele, as mesmas palavras ainda servem de id.
  assert.deepEqual(read("grade\ncolunas: 1\ncoluna [coluna: 1]\nlinhas [coluna: 1]\n").nodes.map((n) => n.id), ["coluna", "linhas"]);
});

test("cada erro diz a linha e a coluna, e um erro nas colunas não acusa cada cartão", () => {
  const cases: [string, [number, number, string][]][] = [
    ['grade\ncolunas: "A"\nc "x" [coluna: "B"]\n', [[3, 16, 'Coluna "B" não foi declarada.']]],
    ['grade\ncolunas: "A"\nlinhas: "L"\nc [coluna: "A", linha: "M"]\n', [[4, 24, 'Linha "M" não foi declarada.']]],
    ['grade\ncolunas: "A"\nc "x"\n', [[3, 1, 'O cartão "c" precisa de uma coluna: [coluna: …].']]],
    ['grade\ncolunas: "A"\nlinhas: "L"\nc [coluna: "A"]\n', [[4, 1, 'O cartão "c" precisa de uma linha: [linha: …].']]],
    ['grade\ncolunas: "A"\nc [coluna: "A", linha: 1]\n', [[3, 24, 'A grade não tem "linhas:": tire a linha do cartão.']]],
    ['grade\ncolunas: "A", "B"\nc [coluna: "B", largura: 2]\n', [[3, 26, 'O cartão "c" começa em "B" e não cabe em 2 colunas.']]],
    ["grade\ncolunas: 3\nc [coluna: 1, largura: 0]\n", [[3, 24, 'Largura inválida "0": use quantas colunas o cartão ocupa.']]],
    ["grade\ncolunas: 3\nc [coluna: 4]\n", [[3, 12, 'Coluna "4" não foi declarada.']]],
    ["grade\na\nb\n", [[2, 1, GRID_NO_COLUMNS]]],
    // Uma palavra errada antes das colunas é um erro só.
    ['grade\nitulo: X\ncolunas: 2\nlinhas: "L"\na [coluna: 1, linha: "L"]\n', [[2, 1, GRID_NO_COLUMNS]]],
    ["grade\nlinhas: 2\n", [[1, 1, 'Falta "colunas:" na grade.']]],
    ['grade\ncolunas: "A", "A"\nc [coluna: "A"]\nd [coluna: "Z"]\n', [[2, 15, 'Coluna "A" já foi declarada.']]],
    ['grade\ncolunas: "A", ""\n', [[2, 15, "Falta o nome da coluna."]]],
    ["grade\ncolunas: 0\n", [[2, 10, "A grade precisa de ao menos uma coluna."]]],
    ["grade\ncolunas: 2027\n", [[2, 10, "Colunas demais (máximo de 60). Um nome só de números vai entre aspas."]]],
    ["grade\ncolunas: 2\ncolunas: 3\n", [[3, 1, 'A grade já tem "colunas:".']]],
    ["grade\ncolunas: 2\na [coluna: 1]\nlinhas: 2\n", [[4, 1, '"linhas:" vem antes do primeiro cartão.']]],
    ["grade\ncolunas: 2\neixos: a, b, c\n", [[3, 14, "Eixos demais (máximo de 2)."]]],
    ["grade\ncolunas: 2\na [coluna: 1]\nb [coluna: 2]\na > b\n", [[5, 1, GRID_NO_ARROWS]]],
    ['grade\ncolunas: 2\ngrupo "G" {\n  a [coluna: 1]\n}\n', [[3, 1, GRID_NO_GROUP]]],
    ["grade\nestilo vista: isometrica\ncolunas: 2\n", [[2, 15, GRID_NO_ISOMETRIC]]],
    [`grade\ncolunas: 1\n${Array.from({ length: 21 }, (_, i) => `c${i} [coluna: 1]\n`).join("")}`, [[23, 1, "Cartões demais na mesma célula (máximo de 20)."]]],
  ];
  for (const [source, want] of cases) assert.deepEqual(errorsOf(source), want, source);
  assert.deepEqual(read('grade\ncolunas: "2027", "2028"\nc [coluna: 2027]\n').board!.columns, ["2027", "2028"]);
});

// ------------------------------------------------------------------ o layout

test("story map, matriz, painel e quadro: cada cartão na célula dele, e nenhum sobre outro", () => {
  for (const [name, source] of Object.entries(ALL)) assertClear(read(source), layoutGrid(read(source)), name);
  // O largo empilha embaixo do que já houver em qualquer coluna dele.
  const l = layoutGrid(read("grade\ncolunas: 3\na [coluna: 2]\nb [coluna: 1, largura: 3]\nc [coluna: 1]\n"));
  assert.ok(l.nodes.b.y >= l.nodes.a.y + l.nodes.a.height && l.nodes.c.y >= l.nodes.b.y + l.nodes.b.height);
  // Os eixos: o horizontal embaixo do quadro, o vertical à esquerda.
  const { box, names } = layoutGrid(read(MATRIX)).board!;
  const [x, y] = names.filter((n) => n.of === "axis");
  assert.ok(x.cy > box.y + box.height && y.cx < box.x);
});

test("400 grades sorteadas, com larguras, ícones, formas e legendas: nenhum cartão sai da célula nem cobre outro", () => {
  const next = lehmer(11);
  for (let i = 0; i < 400; i++) {
    const [wide, tall] = [1 + next(6), 1 + next(4)];
    const cards = Array.from({ length: 1 + next(16) }, (_, k) => {
      const column = 1 + next(wide);
      const extra = ["", ", icone: banco", ", forma: decisao", ", forma: terminal", ', legenda: "uma legenda um pouco longa"', ', icone: ia, legenda: "x"'][next(6)];
      return `c${k} "${"Nome ".repeat(1 + next(6))}" [coluna: ${column}, linha: ${1 + next(tall)}, largura: ${1 + next(wide - column + 1)}${extra}]`;
    });
    const d = read(`grade\ncolunas: ${wide}\nlinhas: ${tall}\n${cards.join("\n")}\n`);
    assertClear(d, layoutGrid(d), String(i));
  }
});

test("todo texto cabe no cartão, na faixa dos nomes ou ao lado do quadro, em qualquer tipo e tamanho do estilo", async () => {
  for (const source of [STORY, MATRIX, 'grade\ncolunas: a\nlinhas: b\neixos: "Um eixo horizontal bem mais comprido que a grade", "Um eixo vertical bem mais alto que a grade"\nc [coluna: a, linha: b]\n']) {
    for (const font of ["inter", "mono", "handwritten"] as const) {
      const plain = await scene(source);
      const { patches } = restyleScene(plain, { style: { font, text: "l" } });
      const els = plain.map((e) => ({ ...e, ...patches.get(e.id) }) as El);
      const by = new Map(els.map((e) => [e.id, e]));
      const frame = by.get("dsl-b")!;
      const names = els.filter((e) => kindOf(e) === "bname");
      for (const e of els.filter((e) => ["nlabel", "ncaption"].includes(kindOf(e)!))) {
        assert.ok(inside(e as never, by.get(`dsl-n-${e.customData!.dsl.id}`) as never, 1), `${font} ${e.id}`);
        const icon = by.get(`dsl-n-${e.customData!.dsl.id}-icon`);
        assert.ok(!icon || !overlapping(icon as never, e as never), `${e.id} sobre o ícone`);
      }
      for (const [i, a] of names.entries()) {
        const turned = (e: El): Box => (e.angle ? { x: e.x + e.width / 2 - e.height / 2, y: e.y + e.height / 2 - e.width / 2, width: e.height, height: e.width } : (e as never));
        if (a.customData!.dsl.of !== "axis") assert.ok(inside(a as never, frame as never), `${font} ${a.id}`);
        else assert.ok(!overlapping(turned(a), frame as never) && turned(a).y >= frame.y - 1, `${font} ${a.id}`);
        for (const b of names.slice(i + 1)) assert.ok(!overlapping(turned(a), turned(b)), `${font} ${a.id} × ${b.id}`);
      }
    }
  }
});

// ------------------------------------------------------------------ desenho ↔ código

test("código, desenho e código de novo: volta o texto escrito, e a forma canônica diz a mesma coisa", async () => {
  for (const source of [...Object.values(ALL), "grade\ncolunas: 3\n", `// comentário\n${MATRIX.replace(/\n\n/g, "\n")}`]) {
    const els = await scene(source);
    assert.equal(codeFromScene(els), source);
    assert.equal(printDsl(decompile(els)!.diagram), printDsl(read(source)));
    assert.equal(styleFromScene(els)?.kind, "grid");
  }
});

test("renomear cartão, coluna, linha e eixo muda o código, e os cartões acompanham o nome novo", async () => {
  let els = await scene(MATRIX);
  els = typed(els, "dsl-b-column-0", "Barato");
  els = typed(els, "dsl-b-row-1", "Tanto \n faz");
  els = typed(els, "dsl-b-axis-1", "Valor");
  els = typed(els, "dsl-n-p1-label", "Atalhos");
  const want = MATRIX.replaceAll("Pouco esforço", "Barato").replaceAll("Baixo impacto", "Tanto faz").replace('"Impacto"', '"Valor"').replace("Atalhos de teclado", "Atalhos");
  assert.equal(codeFromScene(els), want);
  // Trocar os nomes de duas colunas entre si vale; repetir um nome que já existe, ou apagar o texto, deixa como estava.
  const swapped = typed(typed(await scene(RETRO), "dsl-b-column-0", "Ações"), "dsl-b-column-1", "Foi bem");
  assert.match(codeFromScene(swapped)!, /colunas: "Ações", "Foi bem"/);
  assert.equal(codeFromScene(typed(await scene(RETRO), "dsl-b-column-0", "Ações")), RETRO);
  assert.equal(codeFromScene((await scene(RETRO)).filter((e) => e.id !== "dsl-b-column-0")), RETRO);
});

test("mover não muda o código; o papel e apagar mudam; a seta à mão fica no desenho, fora do código", async () => {
  const plain = await scene(MATRIX);
  assert.equal(codeFromScene(plain.map((e) => (e.groupIds?.[0] === "dsl-ng-p1" ? ({ ...e, x: e.x + 500, y: e.y + 90 } as El) : e))), MATRIX);
  const { patches } = restyleScene(plain, { role: { ids: ["dsl-n-p2"], role: "dados" } });
  assert.match(codeFromScene(plain.map((e) => ({ ...e, ...patches.get(e.id) }) as El))!, /^p2 .*papel: dados\]$/m);
  assert.equal(codeFromScene(plain.filter((e) => e.groupIds?.[0] !== "dsl-ng-p3")), MATRIX.replace(/^p3.*\n/m, ""));
  const arrow = { id: "mao", type: "arrow", x: 0, y: 0, width: 9, height: 9, startBinding: { elementId: "dsl-n-p1" }, endBinding: { elementId: "dsl-n-p3" }, endArrowhead: "arrow" } as unknown as El;
  assert.equal(codeFromScene([...plain, arrow]), MATRIX);
  assert.ok(!decompile([...plain, arrow])!.owned.includes("mao"));
  const again = await applyCode(MATRIX, [...plain, arrow]);
  assert.ok(again.ok && !again.elements.some((e) => (e as El).id === "mao"));
});

test("copiar um cartão põe outro na mesma célula; sem o quadro, o que sobra é um diagrama comum", async () => {
  const plain = await scene(RETRO);
  const copy = plain.filter((e) => e.groupIds?.[0] === "dsl-ng-a1").map((e) => ({ ...e, id: `${e.id}-x`, groupIds: ["novo"] }) as El);
  assert.match(codeFromScene([...plain, ...copy])!, /^a1_2 "Modelo de issue" \[coluna: "Ações"\]$/m);
  const cards = plain.filter((e) => e.groupIds?.[0] !== "dsl-bg");
  for (const els of [cards, [...cards, ...plain.filter((e) => e.groupIds?.[0] === "dsl-bg").map((e) => ({ ...e, isDeleted: true }) as El)]]) {
    const back = read(codeFromScene(els)!);
    assert.equal(back.kind, undefined);
    assert.deepEqual(back.nodes.map((n) => n.id), ["b1", "b2", "a1"]);
  }
});

test("o que se cola de um modo no outro fica fora do código, e Aplicar não o apaga", async () => {
  const retag = (els: El[]) => els.map((e) => ({ ...e, id: `c-${e.id}`, groupIds: (e.groupIds ?? []).map((g: string) => `c-${g}`), updated: 1 }) as El);
  const others = ['x "X"\n', 'grupo "G" {\n  x "X"\n}\n', "tabela\na { b }\n", "tabela\ncolunas: a, b\n", 'raia\ngrupo "F" {\n  p "P"\n}\n'];
  // Sem título: ele não diz de que diagrama é, e o colado passa a valer, como sempre.
  const plain = MATRIX.replace(/^titulo.*\n\n/m, "");
  for (const other of others) {
    const [grid, guest] = [await scene(plain), retag(await scene(other))];
    const here = [...grid.map((e) => ({ ...e, updated: 2 }) as El), ...guest];
    assert.equal(codeFromScene(here), plain, other);
    assert.ok(!decompile(here)!.owned.some((id) => id.startsWith("c-")), other);
    // Ao contrário: a grade colada num desenho de outro modo.
    const there = [...(await scene(other)).map((e) => ({ ...e, updated: 2 }) as El), ...retag(grid)];
    assert.equal(codeFromScene(there), other);
    assert.ok(!decompile(there)!.owned.some((id) => id.startsWith("c-")), other);
  }
  // Mensagem de uma sequência colada não transforma a grade em sequência.
  const seq = retag(await scene("sequencia\na\nb\na > b : oi\n"));
  assert.equal(codeFromScene([...(await scene(RETRO)).map((e) => ({ ...e, updated: 2 }) as El), ...seq]), RETRO);
});

test("no editor: o duplo clique edita o nome da coluna, e o cartão não tem próximo nó", async () => {
  const els = (await scene(MATRIX)) as never[] as Parameters<typeof nodeOf>[0][number][];
  const get = (id: string) => els.find((e) => e.id === id)!;
  const state = { readOnly: false, dialogOpen: false, editingGroupId: "g", editingText: false };
  for (const id of ["dsl-b-column-0", "dsl-b-axis-1", "dsl-n-p1-label"]) assert.ok(opensNameEditor({ ...state, selected: [get(id)] }), id);
  assert.ok(!opensNameEditor({ ...state, selected: [get("dsl-b")] }));
  assert.ok(hasCodeNode([get("dsl-b-column-0")]));
  assert.equal(nodeOf([get("dsl-n-p1"), get("dsl-n-p1-label")]), null);
});

test("trocar o estilo repinta sem mover cartão, e o texto do cartão cheio fica claro", async () => {
  const plain = await scene(STORY);
  const { patches } = restyleScene(plain, { style: { color: "strong", text: "l" } });
  const els = new Map(plain.map((e) => [e.id, { ...e, ...patches.get(e.id) } as El]));
  for (const e of plain) if (["node", "board", "brule", "icon"].includes(kindOf(e)!)) assert.deepEqual([els.get(e.id)!.x, els.get(e.id)!.y, els.get(e.id)!.width], [e.x, e.y, e.width], e.id);
  assert.equal(els.get("dsl-b")!.backgroundColor, "transparent");
  for (const id of ["dsl-n-h1-label", "dsl-n-h2-label", "dsl-n-h5-caption"]) assert.equal(els.get(id)!.strokeColor, "#fbfaf8", id);
  assert.equal(els.get("dsl-b-column-0")!.strokeColor, plain.find((e) => e.id === "dsl-b-column-0")!.strokeColor);
  // O estilo escrito no código desenha o mesmo que o painel.
  const written = new Map((await scene(STORY.replace("titulo:", "estilo cor: forte, texto: g\n\ntitulo:"))).map((e) => [e.id, e]));
  for (const [id, e] of els) for (const k of ["x", "y", "width", "height", "strokeColor", "backgroundColor", "fontSize"]) assert.equal(written.get(id)![k], e[k], `${id} ${k}`);
});

// ------------------------------------------------------------------ "Aplicar" sobre o que a mão pôs

const reapply = async (els: El[], next: string) => {
  let out: El[] = [];
  const target = { elements: () => els, applyDiagram: (drawn: unknown[]) => void (out = drawn.map((m) => toSceneElement(m as never)) as unknown as El[]) };
  assert.ok(await drawKeepingHand(target as never, read(next), next));
  return new Map(out.map((e) => [e.id, e]));
};

test("Aplicar com um cartão novo antes mantém cor, link e letra postos à mão, cada um no lugar dele", async () => {
  let els = await scene(MATRIX);
  els = change(els, "dsl-n-p2", { backgroundColor: "#ffeeaa", strokeColor: "#aa0000", strokeWidth: 4, link: "https://exemplo.test/" });
  els = change(els, "dsl-n-p2-label", { strokeColor: "#0000aa", fontSize: 18 });
  els = change(els, "dsl-b-column-1", { strokeColor: "#00aa00" });
  els = change(els, "dsl-b-axis-0", { strokeColor: "#00aaaa" });
  els = change(els, "dsl-b", { strokeColor: "#aa00aa" });
  const next = MATRIX.replace("p1 ", 'novo "Entrou antes" [coluna: "Pouco esforço", linha: "Alto impacto"]\np1 ').replace('colunas: "Pouco', 'colunas: "Nenhum", "Pouco');
  const got = await reapply(els, next);
  assert.deepEqual(["backgroundColor", "strokeColor", "strokeWidth", "link"].map((k) => got.get("dsl-n-p2")![k]), ["#ffeeaa", "#aa0000", 4, "https://exemplo.test/"]);
  assert.deepEqual(["strokeColor", "fontSize"].map((k) => got.get("dsl-n-p2-label")![k]), ["#0000aa", 18]);
  // A coluna pintada agora é a terceira.
  assert.deepEqual([...got.values()].filter((e) => e.strokeColor === "#00aa00").map((e) => e.id), ["dsl-b-column-2"]);
  assert.equal(got.get("dsl-b-axis-0")!.strokeColor, "#00aaaa");
  assert.equal(got.get("dsl-b")!.strokeColor, "#aa00aa");
  // O resto sai como o código desenha.
  const fresh = new Map((await scene(next)).map((e) => [e.id, e]));
  for (const id of ["dsl-n-novo", "dsl-n-p1", "dsl-n-p3", "dsl-b-c-0", "dsl-b-column-1"]) assert.deepEqual([got.get(id)!.strokeColor, got.get(id)!.link], [fresh.get(id)!.strokeColor, fresh.get(id)!.link], id);
  // Sem nada da mão, sai o mesmo que o código desenha.
  const clean = await reapply(await scene(MATRIX), next);
  for (const [id, e] of fresh) assert.deepEqual(clean.get(id), e, id);
});

// ------------------------------------------------------------------ orçamento, IA e agente

test("a grade tem orçamento próprio, num quadro só, e a miniatura traz os cartões e os traços", async () => {
  const d = read(MATRIX);
  assert.deepEqual(budgetOf(d), GRID_BUDGET);
  assert.deepEqual(framesOf(d), [{ name: "(grade)", nodes: 4, edges: 0 }]);
  assert.deepEqual(overBudget(framesOf(d), budgetOf(d)), []);
  const big = checkCode(`grade\ncolunas: 1\n${Array.from({ length: 17 }, (_, i) => `n${i} [coluna: 1]`).join("\n")}\n`);
  assert.ok(big.ok && big.kind === "grid");
  assert.deepEqual(big.overBudget, ["A grade tem 17 cartões (máximo 16)."]);
  // O quadro, dois traços em cada sentido e quatro cartões.
  assert.equal((await previewFromCode(MATRIX)).length, 9);
});

test("a edição por operações recusa a grade, com o que usar no lugar", () => {
  for (const budget of [true, false]) assert.deepEqual(editCode(MATRIX, '{"ops":[{"op":"remove_node","id":"p1"}]}', budget), { ok: false, errors: [GRID_NO_OPS] });
});

test("o Aplicar do servidor desenha a grade e, de novo, troca o desenho sem deixar sobra", async () => {
  let stored: readonly unknown[] = [];
  for (const source of [STORY, MATRIX, 'x "X"\n', BENTO, "tabela\ncolunas: a, b\n", RETRO]) {
    const r = await applyCode(source, stored);
    assert.ok(r.ok);
    stored = r.elements;
    assert.equal(codeOf(r.elements), source);
    assert.equal(r.elements.filter((e) => !(e as El).isDeleted).length, (await scene(source)).length);
  }
});

// ------------------------------------------------------------------ exportação

const stored = async (source: string) => {
  const { elements, files } = await compileDiagram(read(source), source);
  const list = elements.map(toSceneElement).map((e, i) => ({ isDeleted: false, version: 1, versionNonce: 1, index: `a${i}`, boundElements: null, groupIds: [], frameId: null, ...e }));
  return { elements: list as never[], files: Object.fromEntries(files.map((f) => [f.id, f])) };
};

test("draw.io e Visio levam os cartões, os nomes das colunas e das linhas e os eixos, com o vertical girado", async () => {
  const texts = ["Pouco esforço", "Baixo impacto", "Esforço", "Impacto", "Atalhos de teclado", "Priorização"];
  const xml = writeDrawio({ ...(await stored(MATRIX)), title: "grade" });
  assert.doesNotThrow(() => parseXml(xml));
  const cells = [...xml.matchAll(/<mxCell [^>]*>/g)].map((m) => m[0]);
  for (const text of texts) assert.ok(cells.some((c) => c.includes(`value="${text}"`)), text);
  assert.match(cells.find((c) => c.includes('value="Impacto"'))!, /rotation=270;/);
  const page = new TextDecoder().decode(unzipSync(writeVsdx({ ...(await stored(MATRIX)), title: "grade" }))["visio/pages/page1.xml"]);
  assert.doesNotThrow(() => parseXml(page));
  for (const text of texts) assert.ok(page.includes(text), text);
});

// ------------------------------------------------------------------ entrada hostil e teto de tempo

/** O limite de uma chamada ao servidor (internal/dsl.DefaultTimeout); o teste não fica no limite exato. */
const SERVER_LIMIT_MS = 20_000;

test("nome hostil vai ao desenho como texto e volta ao código sem virar instrução", async () => {
  const hostile = 'a "b" <img src=x onerror=alert(1)> \\ ] } // fim';
  const quoted = `"${hostile.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
  const code = `grade\ncolunas: ${quoted}, "__proto__", "constructor"\nlinhas: "toString"\neixos: ${quoted}\nc ${quoted} [coluna: ${quoted}, linha: "toString"]\nd [coluna: "__proto__", linha: "toString"]\n`;
  let els = await scene(code);
  assert.equal(codeFromScene(els), code);
  assert.deepEqual(errorsOf('grade\ncolunas: a\nc [coluna: "__proto__"]\n'), [[3, 12, 'Coluna "__proto__" não foi declarada.']]);
  els = typed(els, "dsl-b-column-0", `${hostile}\n]\nb "x" [coluna: "z"`);
  els = typed(els, "dsl-n-c-label", `${hostile}\n}\nlinhas: 7`);
  const back = read(codeFromScene(els)!);
  assert.deepEqual([back.nodes.length, (back.board!.columns as string[]).length, (back.board!.rows as string[]).length], [2, 3, 1]);
});

test("arquivo hostil: quadro, nome e célula forjados não quebram a leitura nem geram código com erro", async () => {
  const plain = await scene(MATRIX);
  for (const columns of [[], "x", 0, -1, 1e9, 1.5, null, Array(61).fill("a"), [1, 2], { length: 2 }]) assert.equal(decompile(forge(plain, "board", { columns })), null, JSON.stringify(columns));
  for (const patch of [{ columns: ["a", "a"] }, { columns: ["", " "] }, { columns: 2 }, { rows: 2 }, { rows: undefined }, { axes: ["", "", ""] }, { axes: [7] }, { axes: "x" }, { columns: ["a", "a 2", "a", "a"] }]) {
    const code = codeFromScene(forge(plain, "board", patch));
    assert.deepEqual(parseCode(code!).errors, [], `${JSON.stringify(patch)}\n${code}`);
  }
  for (const at of ["x", [0], [0, 0], [-1, 0, 1], [0, 9, 1], [1e9, 0, 1], [0, 0, 1e9], [0, 0, 0], [0.5, 0, 1], { 0: 0 }, null]) assert.deepEqual(parseCode(codeFromScene(forge(plain, "node", { at }))!).errors, [], JSON.stringify(at));
  for (const patch of [{ i: 1e9 }, { i: "0" }, { of: "__proto__" }]) assert.equal(codeFromScene(forge(plain, "bname", patch)), MATRIX, JSON.stringify(patch));
  // Todos os nomes dizendo ser da mesma coluna.
  assert.deepEqual(parseCode(codeFromScene(forge(plain, "bname", { of: "column", i: 0 }))!).errors, []);
});

test("a leitura de uma entrada hostil cresce em linha reta, sem recursão", () => {
  const head = "grade\ncolunas: 60\n";
  // O maior código que o leitor aceita, de cada tipo; cada tamanho é um pedaço dele.
  const fill = (start: string, unit: string) => start + unit.repeat(Math.ceil(DSL_LIMITS.source / unit.length));
  const inputs: Record<string, string> = {
    "cartões demais": fill(head, "c[coluna:1]\n"),
    "cartões sem coluna": fill(head, "c\n"),
    "nomes demais": fill("grade\ncolunas: ", "a,"),
    "um nome enorme": fill('grade\ncolunas: "', "W"),
    "aspas sem par": fill(head, 'c "\n'),
    "colchetes sem par": fill(head, "c [[\n"),
    "chaves sem par": fill(head, "{\n}\n"),
    "grupos abertos": fill(head, 'grupo "g" {\n'),
    "espaços em massa": fill("grade\ncolunas: 3", " "),
    "espaços depois de cada número": fill("grade\n", `colunas: 1${" ".repeat(90)}x\n`),
    "algarismos em massa": fill("grade\ncolunas: ", "9"),
    "atributos em massa": fill(`${head}c [`, "coluna:1,"),
    "setas em massa": fill(head, "c>c\n"),
    "uma seta encadeada": fill(head, "c>"),
  };
  const time = (source: string) => {
    let best = Infinity;
    for (let i = 0; i < 3; i++) {
      const started = performance.now();
      parseCode(source);
      best = Math.min(best, performance.now() - started);
    }
    return best;
  };
  for (const [name, source] of Object.entries(inputs)) {
    const spent = [5_000, 10_000, 20_000].map((n) => time(source.slice(0, n)));
    if (process.env.SHOW_TIMES) console.log(`${name}: ${spent.map((t) => t.toFixed(2)).join(" / ")} ms`);
    assert.ok(spent[2] < 500, `${name}: ${spent[2]} ms`);
  }
});

test("as maiores grades que o servidor aceita desenham bem abaixo do limite", async () => {
  const cards = (n: number, card: (i: number) => string) => Array.from({ length: n }, (_, i) => card(i)).join("\n");
  const next = lehmer(5);
  const inputs = {
    "300 cartões da largura toda": `grade\ncolunas: 60\nlinhas: 60\n${cards(300, (i) => `c${i}[coluna:1,linha:${1 + (i % 60)},largura:60,icone:ia,legenda:a]`)}\n`,
    "300 cartões sorteados": `grade\ncolunas: 60\nlinhas: 60\n${cards(300, (i) => { const c = 1 + next(60); return `c${i}[coluna:${c},linha:${1 + next(60)},largura:${1 + next(61 - c)}]`; })}\n`,
    "300 formas": `grade\ncolunas: 60\nlinhas: 5\n${cards(300, (i) => `c${i}[coluna:${1 + (i % 60)},linha:${1 + (i % 5)},forma:decisao,legenda:a]`)}\n`,
    "todos os nomes": `grade\ncolunas: ${Array.from({ length: 60 }, (_, i) => `coluna_${i}`).join(",")}\nlinhas: ${Array.from({ length: 60 }, (_, i) => `linha_${i}`).join(",")}\n${cards(300, (i) => `c${i}[coluna:coluna_${i % 60},linha:linha_${i % 60}]`)}\n`,
    "nomes enormes": `grade\ncolunas: "${"W".repeat(4_000)}"\nlinhas: "${"W".repeat(4_000)}"\neixos: "${"W".repeat(4_000)}", "${"W".repeat(4_000)}"\n`,
    "30 notas e 30 destaques": `grade\ncolunas: 60\n${cards(300, (i) => `c${i}[coluna:${1 + (i % 60)}]`)}\n${cards(30, (i) => `nota c${i}: ${"palavra ".repeat(12)}`)}\n${cards(30, (i) => `destaque c${i}, c${299 - i}: x`)}\n`,
  };
  for (const [name, source] of Object.entries(inputs)) {
    assert.ok(source.length <= DSL_LIMITS.source, `${name}: ${source.length}`);
    const d = read(source);
    const started = Date.now();
    const els = (await compileDiagram(d, source)).elements.map(toSceneElement) as unknown as El[];
    assert.equal(codeFromScene(els), source, name);
    const spent = Date.now() - started;
    if (process.env.SHOW_TIMES) console.log(`${name}: ${spent} ms, ${els.length} elementos`);
    assert.ok(spent < SERVER_LIMIT_MS / 4, `${name}: ${spent} ms`);
  }
});
