// Tabela (#440): a linguagem, o layout, a ida e volta desenho ↔ código, o erDiagram, a exportação e o teto de tempo.
import assert from "node:assert/strict";
import { test } from "node:test";

import { unzipSync } from "fflate";

import { applyCode, checkCode, codeOf, editCode } from "../agent/apply.ts";
import { toSceneElement } from "../engine/draw.ts";
import { opensNameEditor } from "../engine/flow.ts";
import { focusOf, retargetToTiles } from "../engine/nodeBinding.ts";
import { readForeign } from "../formats/open.ts";
import { writeDrawio } from "../formats/drawio-write.ts";
import { writeVsdx } from "../formats/vsdx.ts";
import { parseXml } from "../formats/xml.ts";
import { compileDiagram } from "./compile.ts";
import type { SceneElement } from "./decompile.ts";
import { SIMPLE_TABLE_BUDGET, TABLE_BUDGET, budgetOf, framesOf, overBudget } from "./frames.ts";
import { drawKeepingHand } from "./keepHand.ts";
import { codeFromScene, decompile, parseCode, printDsl, restyleScene, styleFromScene } from "./index.ts";
import type { Box, Layout } from "./layout.ts";
import { DSL_LIMITS, type Diagram } from "./model.ts";
import { TABLE_NO_OPS } from "./ops.ts";
import { TABLE_MIXED, TABLE_NO_ARROWS, TABLE_NO_FIELD_END, TABLE_NO_GROUP, TABLE_NO_ISOMETRIC, TABLE_ONLY_ROLE, parseFieldText } from "./parser.ts";
import { crosses, overlapping, segments, type Point } from "./route.ts";
import { HEAD_OF, layoutTable } from "./table.ts";

/** Cinco entidades, com as cinco cardinalidades, uma relação tracejada e uma da entidade com ela mesma. */
const MODEL = `tabela

estilo direcao: direita

titulo: Modelo de dados

usuario "Usuário" {
  id: uuid chave
  nome: texto
  email
}

desenho "Desenho" [papel: servico] {
  id: uuid chave
  titulo: "texto (120)"
  dono: uuid ref
}

versao "Versão" {
  id: uuid chave
  desenho: uuid ref
}

comentario "Comentário" {
  id: uuid chave
  desenho: uuid ref
  autor: uuid ref
}

perfil "Perfil" {
  usuario: uuid chave ref
}

usuario 1 > * desenho : cria
desenho 1 > 1..* versao : guarda
desenho 1 > 0..* comentario : recebe
usuario 1 > 0..* comentario : escreve
usuario 1 > 0..1 perfil
comentario 0..1 --> * comentario : responde
perfil > desenho
`;
const RACI = `tabela

titulo: RACI

colunas: "Atividade", "Ana", "Bruno"
linha: "Especificar a tela", R, A
linha: Construir, "", R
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
const kindOf = (el: El) => el.customData?.dsl?.k as string | undefined;
const change = (els: El[], id: string, patch: Record<string, unknown>) => {
  assert.ok(els.some((e) => e.id === id), id);
  return els.map((e) => (e.id === id ? ({ ...e, ...patch } as El) : e));
};
const typed = (els: El[], id: string, text: string) => change(els, id, { text, originalText: text });
const boxOf = (el: El): Box => ({ x: el.x, y: el.y, width: el.width, height: el.height });

/** Nenhuma relação passa sobre entidade nem sobre o nome de outra, e duas não correm uma por cima da outra. */
const assertClear = (d: Diagram, l: Layout, where: string) => {
  const nodes = Object.entries(l.nodes);
  for (const [i, [a, box]] of nodes.entries()) for (const [b, other] of nodes.slice(i + 1)) assert.ok(!overlapping(box, other), `${where}: ${a} × ${b}`);
  d.edges.forEach((e, i) => {
    const line = segments(l.edges[i].points);
    const name = `${where}: ${e.from} > ${e.to}`;
    assert.ok(line.length, name);
    for (const s of line) {
      assert.ok(s[0][0] === s[1][0] || s[0][1] === s[1][1], `${name} inclinada`);
      // Nem sobre as duas que ela liga: a relação só encosta na borda.
      for (const [id, box] of nodes) assert.ok(!crosses(s, box), `${name} passa sobre ${id}`);
      l.edges.forEach((other, k) => {
        if (k === i) return;
        assert.ok(!other.label || !crosses(s, other.label), `${name} passa sobre um nome`);
        if (k < i) return;
        for (const o of segments(other.points)) {
          for (const axis of [0, 1]) {
            const flat = s[0][axis] === s[1][axis] && o[0][axis] === o[1][axis] && Math.abs(s[0][axis] - o[0][axis]) < 0.5;
            const [a1, a2, b1, b2] = [s[0], s[1], o[0], o[1]].map((p) => p[1 - axis]);
            assert.ok(!flat || Math.min(Math.max(a1, a2), Math.max(b1, b2)) - Math.max(Math.min(a1, a2), Math.min(b1, b2)) <= 0, `${name} corre por cima da ${k + 1}ª`);
          }
        }
      });
    }
    // O pé de galinha inteiro pede 40 px retos.
    for (const s of [line[0], line[line.length - 1]]) assert.ok(Math.abs(s[1][0] - s[0][0]) >= 40, `${name}: ponta curta`);
    const { label } = l.edges[i];
    assert.equal(!!label, !!e.label, where);
    if (!label) return;
    for (const [id, box] of nodes) assert.ok(!overlapping(label, box), `${name}: nome sobre ${id}`);
    for (const other of l.edges.slice(i + 1)) assert.ok(!other.label || !overlapping(label, other.label), `${name}: nomes sobrepostos`);
  });
};

// ------------------------------------------------------------------ a linguagem

test("tabela liga o modo: entidades com campos, chaves e cardinalidade, e o código canônico é o mesmo", () => {
  const d = read(MODEL);
  assert.equal(d.kind, "table");
  assert.equal(d.table, undefined);
  assert.deepEqual(d.nodes[1].fields, [{ name: "id", type: "uuid", key: true }, { name: "titulo", type: "texto (120)" }, { name: "dono", type: "uuid", ref: true }]);
  assert.deepEqual(d.nodes[0].fields![2], { name: "email" });
  assert.deepEqual(d.edges.map((e) => e.ends), [{ from: "1", to: "*" }, { from: "1", to: "1..*" }, { from: "1", to: "0..*" }, { from: "1", to: "0..*" }, { from: "1", to: "0..1" }, { from: "0..1", to: "*" }, undefined]);
  assert.equal(printDsl(d), MODEL);
  // Os campos numa linha só, com `;`, e uma corrente de relações.
  const short = read('tabela\na "A" { id: uuid chave; b: uuid ref; }\nb\nc\na 1 > * b 1 --> c : x\n');
  assert.equal(short.nodes[0].fields!.length, 2);
  assert.deepEqual(short.edges, [{ from: "a", to: "b", async: false, label: "x", ends: { from: "1", to: "*" } }, { from: "b", to: "c", async: true, label: "x", ends: { from: "1" } }]);
});

test("em inglês, entidades e tabela simples voltam no idioma", () => {
  for (const source of ['table\n\nuser "User" {\n  id: uuid key\n  owner: uuid ref\n}\n\nuser 1 > * user : knows\n', 'table\n\ncolumns: "Activity", "Ana"\nrow: Specify, R\n']) {
    const d = read(source);
    assert.equal(d.lang, "en");
    assert.equal(printDsl(d), source);
  }
});

test("a tabela simples traz colunas e uma célula por coluna, com célula vazia", () => {
  const d = read(RACI);
  assert.deepEqual(d.table, { columns: ["Atividade", "Ana", "Bruno"], rows: [["Especificar a tela", "R", "A"], ["Construir", "", "R"]] });
  assert.equal(d.nodes.length, 0);
  assert.equal(printDsl(d), RACI);
});

test("`tabela` só liga o modo sozinha e antes de tudo, e as palavras dela só valem dentro do modo", () => {
  for (const source of ["a\ntabela\n", 'tabela "tabela"\n', "table [icone: globo]\n"]) {
    const d = read(source);
    assert.equal(d.kind, undefined, source);
    assert.equal(read(printDsl(d)).kind, undefined, source);
  }
  // Fora do modo, tudo continua o erro de antes.
  assert.deepEqual(errorsOf('usuario "Usuário" { id: uuid chave; dono: uuid ref }').map((e) => e[2]), ["Esperado o fim da linha."]);
  assert.deepEqual(errorsOf("a\nb\na > 0..* b"), [[3, 5, "Falta o nó de destino da conexão."]]);
  assert.deepEqual(errorsOf('colunas: "A", "B"').map((e) => e[2]), ["Esperado o fim da linha."]);
  // Uma entidade pode ter o nome de uma delas.
  assert.deepEqual(read('tabela\nlinha "Linha" { coluna: texto }\ncolunas\nlinha > colunas\n').nodes.map((n) => n.id), ["linha", "colunas"]);
});

test("cada erro diz a linha e a coluna, e um campo errado não acusa os outros", () => {
  const cases: [string, [number, number, string][]][] = [
    ['tabela\na { x: uuid }\ncolunas: "A"\n', [[3, 1, TABLE_MIXED]]],
    ['tabela\ncolunas: "A"\na { x: uuid }\n', [[3, 1, TABLE_MIXED]]],
    ['tabela\ncolunas: "A", "B"\nlinha: x\n', [[3, 1, "A linha tem 1 célula e a tabela, 2 colunas."]]],
    ['tabela\nlinha: x\n', [[2, 1, 'Falta "colunas:" antes da primeira linha.']]],
    ['tabela\ncolunas: "A"\ncolunas: "B"\n', [[3, 1, "A tabela já tem as colunas: é uma tabela por código."]]],
    ['tabela\ncolunas: "A"\na 1 > b\n', [[3, 1, TABLE_NO_ARROWS]]],
    ['tabela\ngrupo "G" {\n  a\n}\n', [[2, 1, TABLE_NO_GROUP]]],
    ["tabela\nestilo vista: isometrica\na\n", [[2, 15, TABLE_NO_ISOMETRIC]]],
    ["tabela\na [icone: globo] { x: y }\n", [[2, 1, TABLE_ONLY_ROLE]]],
    ["tabela\na { x: uuid outra; y: z chave }\n", [[2, 13, 'Depois do tipo, só chave ou ref: "outra" não vale. Tipo com espaço vai entre aspas.']]],
    ["tabela\na {\n  x:\n  y: z\n}\nb\na > b\n", [[3, 5, 'Falta o tipo de "x".']]],
    ["tabela\na {\n  x: y\n", [[2, 3, 'Falta "}" para fechar os campos da entidade.']]],
    ["tabela\na\na 1 b\n", [[3, 5, 'Depois de "1" falta ">" ou "-->".']]],
    ["tabela\na\nb\na > b 1\n", [[4, 8, 'Depois de "1" falta ">" ou "-->".']]],
    ["tabela\na { id: x }\na 1 > * nada\n", [[3, 9, 'Nó "nada" não foi declarado.']]],
    ["tabela\na { id: x }\na.id > a\na 1 > * a.nada\n", [[3, 2, TABLE_NO_FIELD_END], [4, 10, TABLE_NO_FIELD_END]]],
  ];
  for (const [source, want] of cases) assert.deepEqual(errorsOf(source).slice(0, want.length), want, source);
  for (const [source, want] of cases) assert.equal(errorsOf(source).length, want.length, source);
});

// ------------------------------------------------------------------ o layout

test("cinco entidades, nas quatro direções: nenhuma relação passa sobre entidade", () => {
  for (const direction of DIRECTIONS) {
    const d = read(turned(MODEL, direction));
    const l = layoutTable(d);
    assertClear(d, l, direction);
    assert.ok([...Object.values(l.nodes), ...l.edges.flatMap((e) => (e.label ? [e.label] : []))].every((b) => b.x >= 0 && b.y >= 0), direction);
    // A ordem das relações segue a direção.
    const [a, b] = [l.nodes.usuario, l.nodes.versao];
    assert.ok({ direita: a.x < b.x, esquerda: a.x > b.x, baixo: a.y < b.y, cima: a.y > b.y }[direction], direction);
  }
});

const lehmer = (seed: number) => (n: number) => (seed = (seed * 48271) % 2147483647) % n;

test("600 modelos sorteados, com ciclos, autorrelação e relações repetidas: nenhuma relação passa sobre entidade", () => {
  const next = lehmer(11);
  const cards = ["", " 1", " 0..1", " 1..*", " *"];
  for (let round = 0; round < 600; round++) {
    const nodes = 1 + next(12);
    const entities = Array.from({ length: nodes }, (_, n) => `n${n} "${"palavra ".repeat(1 + next(3))}" {${Array.from({ length: next(8) }, (_, f) => ` c${f}: tipo${next(2) ? " chave" : ""}`).join(";")} }\n`);
    const edges = Array.from({ length: next(20) }, () => `n${next(nodes)}${cards[next(5)]} >${cards[next(5)]} n${next(nodes)}${next(2) ? ` : ${"rótulo ".repeat(1 + next(3))}` : ""}\n`);
    const source = `tabela\nestilo direcao: ${DIRECTIONS[round % 4]}\n${entities.join("")}${edges.join("")}`;
    const d = read(source);
    assertClear(d, layoutTable(d), source);
  }
});

test("com o conector reto, em cotovelo ou em arco, a relação desenhada também não passa sobre outra entidade", async () => {
  for (const connector of ["cotovelo", "reto", "arco"]) {
    for (const direction of DIRECTIONS) {
      const els = await scene(turned(MODEL, `${direction}, conector: ${connector}`));
      const tiles = els.filter((e) => kindOf(e) === "node");
      // As duas que ela liga: a ponta só encosta na borda.
      const slack = 3;
      for (const a of els.filter((e) => kindOf(e) === "edge")) {
        const { from, to } = a.customData!.dsl as { from: string; to: string };
        for (const t of tiles) {
          const { id } = t.customData!.dsl as { id: string };
          const out = id === from || id === to ? slack : 1;
          const b = boxOf(t);
          for (const [p, q] of segments(a.points.map(([x, y]: Point): Point => [a.x + x, a.y + y]))) {
            for (let k = 0; k <= 40; k++) {
              const [x, y] = [p[0] + ((q[0] - p[0]) * k) / 40, p[1] + ((q[1] - p[1]) * k) / 40];
              assert.ok(!(x > b.x + out && x < b.x + b.width - out && y > b.y + out && y < b.y + b.height - out), `${connector} ${direction}: ${a.id} sobre ${id}`);
            }
          }
        }
      }
    }
  }
});

test("todo texto cabe na entidade ou na célula, em qualquer tipo e tamanho do estilo", async () => {
  for (const source of [MODEL, RACI]) {
    for (const font of ["inter", "mono", "manuscrita"]) {
      const els = await scene(source.replace("titulo:", `estilo tipo: ${font}, texto: G\ntitulo:`));
      const tiles = new Map(els.filter((e) => kindOf(e) === "node").map((e) => [e.customData!.dsl.id, boxOf(e)]));
      const texts = els.filter((e) => ["nlabel", "nfield", "nkey", "cell"].includes(kindOf(e)!));
      for (const t of texts) {
        const [a, b] = [tiles.get(t.customData!.dsl.id)!, boxOf(t)];
        assert.ok(b.x >= a.x && b.x + b.width <= a.x + a.width && b.y >= a.y && b.y + b.height <= a.y + a.height, `${font}: ${t.text}`);
      }
      texts.forEach((t, i) => texts.slice(i + 1).forEach((o) => assert.ok(!overlapping(boxOf(t), boxOf(o)), `${font}: ${t.text} × ${o.text}`)));
    }
  }
});

// ------------------------------------------------------------------ código → desenho → código

test("código, desenho e código de novo: volta o texto escrito, e a forma canônica diz a mesma coisa", async () => {
  for (const body of [...DIRECTIONS.map((x) => turned(MODEL, x)), RACI]) {
    const source = `${body.replace("tabela\n", "tabela // modo\n")}nota: Vale até junho.\n${body === RACI ? "" : "nota perfil: Um por pessoa.\ndestaque usuario, desenho: núcleo\n"}`;
    const els = await scene(source);
    assert.equal(codeFromScene(els), source);
    assert.equal(printDsl(decompile(els)!.diagram), printDsl(read(source)));
    assert.equal(styleFromScene(els)?.kind, "table");
    assert.deepEqual([...decompile(els)!.owned].sort(), els.map((e) => e.id).sort());
  }
});

test("cada cardinalidade tem a ponta dela, e a relação sem cardinalidade é uma linha simples", async () => {
  const els = await scene(MODEL);
  const heads = els.filter((e) => kindOf(e) === "edge").map((e) => [e.startArrowhead, e.endArrowhead]);
  assert.deepEqual(heads, [["crowfoot_one", "crowfoot_many"], ["crowfoot_one", "crowfoot_one_or_many"], ["crowfoot_one", "crowfoot_many"], ["crowfoot_one", "crowfoot_many"], ["crowfoot_one", "circle_outline"], ["circle_outline", "crowfoot_many"], [null, null]]);
  assert.equal(new Set(["1", "0..1", "1..*", "0..*"].map((c) => HEAD_OF[c as "1"])).size, 4);
});

test("trocar a ponta de uma relação no editor muda a cardinalidade, e a que não mudou fica como foi escrita", async () => {
  let els = await scene(MODEL);
  els = change(els, "dsl-e-0", { startArrowhead: "circle_outline" });
  els = change(els, "dsl-e-1", { endArrowhead: null });
  els = change(els, "dsl-e-2", { startArrowhead: "triangle", strokeStyle: "dashed" });
  els = change(els, "dsl-e-6", { startArrowhead: "crowfoot_many" });
  const code = codeFromScene(els)!;
  for (const line of ["usuario 0..1 > * desenho : cria", "desenho 1 > versao : guarda", "desenho --> 0..* comentario : recebe", "perfil 0..* > desenho"]) assert.ok(code.includes(`${line}\n`), `${line}\n${code}`);
  assert.deepEqual(parseCode(code).errors, []);
});

test("editar um campo muda o código; texto que não se lê como campo deixa como estava", async () => {
  let els = await scene(MODEL);
  els = typed(els, "dsl-f-usuario-1", "apelido: texto curto");
  els = typed(els, "dsl-f-usuario-2", "email: texto chave");
  els = typed(els, "dsl-f-desenho-1", "isto não é um campo");
  els = typed(els, "dsl-f-desenho-2", "autor: uuid");
  els = typed(els, "dsl-k-versao-1", "PK FK");
  els = change(els, "dsl-k-versao-0", { isDeleted: true });
  els = change(els, "dsl-f-comentario-2", { isDeleted: true });
  els = typed(els, "dsl-n-perfil-label", "Perfil público");
  const code = codeFromScene(els)!;
  for (const line of ['  apelido: "texto curto"', "  email: texto chave", '  titulo: "texto (120)"', "  autor: uuid ref", "  id: uuid\n  desenho: uuid chave ref", 'perfil "Perfil público" {']) assert.ok(code.includes(`${line}\n`), `${line}\n${code}`);
  assert.deepEqual(read(code).nodes[3].fields!.map((f) => f.name), ["id", "desenho"]);
  assert.deepEqual(parseFieldText("a: ref"), { name: "a", type: "ref" });
  assert.deepEqual(parseFieldText("a chave ref"), { name: "a", key: true, ref: true });
  for (const bad of ["", "a:", "a b", ": x", "(a)"]) assert.equal(parseFieldText(bad), null, bad);
});

test("um tipo que termina com a palavra ref volta igual, sem virar chave", async () => {
  const source = 'tabela\na {\n  x: "tipo ref"\n  chave: ref\n}\n';
  assert.equal(printDsl(decompile(await scene(source))!.diagram), printDsl(read(source)));
});

test("mover e redimensionar não mudam o código; apagar uma entidade tira as relações dela", async () => {
  const els = await scene(MODEL);
  assert.equal(codeFromScene(els.map((e) => (e.groupIds?.[0] === "dsl-ng-versao" ? ({ ...e, x: e.x + 300, y: e.y + 200 } as El) : e))), MODEL);
  const cut = decompile(change(els, "dsl-n-desenho", { isDeleted: true }))!;
  assert.deepEqual(cut.diagram.nodes.map((n) => n.id), ["usuario", "versao", "comentario", "perfil"]);
  assert.deepEqual(cut.diagram.edges.map((e) => `${e.from} ${e.to}`), ["usuario comentario", "usuario perfil", "comentario comentario"]);
  assert.deepEqual(parseCode(printDsl(cut.diagram)).errors, []);
  for (const id of ["dsl-f-desenho-0", "dsl-k-desenho-0", "dsl-r-desenho", "dsl-e-0-pill"]) assert.ok(cut.owned.includes(id), id);
});

test("editar e apagar células muda a tabela simples; apagar o quadro tira o diagrama do código", async () => {
  let els = await scene(RACI);
  els = typed(els, "dsl-c-1-1", 'faz "tudo"');
  els = typed(els, "dsl-c-0-2", "Bia");
  els = change(els, "dsl-c-2-2", { isDeleted: true });
  assert.equal(codeFromScene(els), RACI.replace("R, A", '"faz \\"tudo\\"", A').replace("Bruno", "Bia").replace('"", R', '"", ""'));
  assert.equal(decompile(change(els, "dsl-n-tabela", { isDeleted: true })), null);
});

test("seta feita à mão entre duas entidades vira relação; numa tabela simples fica fora do código", async () => {
  const hand = (from: string, to: string, extra = {}) => ({ id: "mao", type: "arrow", x: 0, y: 0, width: 10, height: 10, points: [[0, 0], [10, 10]], startBinding: { elementId: from }, endBinding: { elementId: to }, startArrowhead: null, endArrowhead: "arrow", ...extra }) as unknown as El;
  const els = await scene(MODEL);
  assert.ok(codeFromScene([...els, hand("dsl-n-versao", "dsl-n-perfil")])!.includes("versao > perfil\n"));
  assert.ok(codeFromScene([...els, hand("dsl-n-versao", "dsl-n-perfil", { startArrowhead: "crowfoot_one", endArrowhead: null })])!.includes("versao 1 > perfil\n"));
  const raci = await scene(RACI);
  assert.equal(codeFromScene([...raci, hand("dsl-n-tabela", "dsl-n-tabela")]), RACI);
  assert.ok(!decompile([...raci, hand("dsl-n-tabela", "x")])!.owned.includes("mao"));
});

test("o que se cola de um modo no outro fica fora do código, e Aplicar não o apaga", async () => {
  const drop = (els: El[]) =>
    els.map((e) => {
      const { doc: _, ...dsl } = (e.customData?.dsl ?? {}) as Record<string, unknown>;
      const bind = (b: any) => (b ? { ...b, elementId: `outro-${b.elementId}` } : b);
      return { ...e, id: `outro-${e.id}`, groupIds: (e.groupIds as string[]).map((g) => `outro-${g}`), startBinding: bind(e.startBinding), endBinding: bind(e.endBinding), customData: { ...e.customData, dsl } } as El;
    });
  const PLAIN = 'x "X"\ngrupo "G" {\n  y\n}\nx > y\n';
  const parts: Record<string, string> = { MODEL, RACI, PLAIN };
  for (const [here, a] of Object.entries(parts)) {
    for (const [there, b] of Object.entries(parts)) {
      if (here === there) continue;
      const pasted = drop(await scene(b)).filter((e) => !["title"].includes(kindOf(e)!));
      const all = [...(await scene(a)), ...pasted];
      const found = decompile(all)!;
      assert.equal(codeFromScene(all), a, `${there} em ${here}`);
      const owned = new Set(found.owned);
      const lost = pasted.filter((e) => owned.has(e.id)).map((e) => e.id);
      assert.deepEqual(lost, [], `${there} em ${here}`);
    }
  }
});

test("a ponta que a biblioteca prende ao texto de um campo volta para a entidade, e o duplo clique edita campo e célula", async () => {
  // A biblioteca já levou a ponta para junto do texto.
  let els = change(await scene(MODEL), "dsl-e-0", { endBinding: { elementId: "dsl-f-desenho-1", focus: 0, gap: 1 } });
  const { points } = els.find((e) => e.id === "dsl-e-0")!;
  els = change(els, "dsl-e-0", { points: [...points.slice(0, -1), [points[points.length - 1][0] + 20, points[points.length - 1][1] + 40]] });
  const fixed = retargetToTiles(els as never)!;
  const bound = (fixed.elements.find((e) => e.id === "dsl-e-0") as unknown as El).endBinding;
  assert.equal(bound.elementId, "dsl-n-desenho");
  // Na mesma altura em que estava, e não no centro.
  assert.ok(Math.abs(bound.focus - (await scene(MODEL)).find((e) => e.id === "dsl-e-0")!.endBinding.focus) < 1e-6);
  // Rota de um arquivo de fora: sem número que valha, vale onde a ponta está.
  for (const route of [null, "x", [[1]], [["a", 1], [2, NaN]], [{}, {}]]) {
    const forged = els.map((e) => (e.id === "dsl-e-0" ? { ...e, customData: { dsl: { ...e.customData!.dsl, route } } } : e));
    assert.ok(Number.isFinite((retargetToTiles(forged as never)!.elements.find((e) => e.id === "dsl-e-0") as unknown as El).endBinding.focus));
  }
  for (const [source, id] of [[MODEL, "dsl-f-usuario-0"], [RACI, "dsl-c-1-1"]]) {
    const el = (await scene(source)).find((e) => e.id === id)!;
    assert.ok(opensNameEditor({ readOnly: false, dialogOpen: false, editingGroupId: "g", editingText: false, selected: [el] as never }), id);
  }
});

test("trocar o estilo repinta sem mover entidade nem célula, e o texto do quadro cheio fica claro", async () => {
  for (const source of [MODEL, RACI]) {
    const els = await scene(source);
    const { patches } = restyleScene(els, { style: { color: "strong", finish: "sketch", connector: "straight", text: "l", font: "mono" } });
    for (const e of els.filter((x) => ["node", "nrule"].includes(kindOf(x)!))) {
      const p = patches.get(e.id) ?? {};
      assert.ok(!("x" in p) && !("y" in p) && !("width" in p), e.id);
      assert.equal(p.roughness, 1, e.id);
    }
    const texts = els.filter((x) => ["nlabel", "nfield", "nkey", "cell"].includes(kindOf(x)!));
    assert.equal(new Set(texts.map((e) => patches.get(e.id)?.strokeColor)).size, 1);
    // O campo cresce para a direita: a borda esquerda não sai do lugar.
    for (const e of texts.filter((x) => kindOf(x) === "nfield")) assert.ok(!("x" in patches.get(e.id)!), e.id);
  }
});

test("cada relação mira a própria altura no lado da entidade", () => {
  const box = { x: 100, y: 100, width: 200, height: 100 };
  // A medida da biblioteca: 0 no centro, 1 no canto, e o sinal muda com o lado de onde a seta vem.
  assert.equal(focusOf(box, [0, 150], [100, 150]), 0);
  assert.ok(Math.abs(focusOf(box, [0, 110], [100, 110]) - 0.8) < 1e-9);
  assert.ok(Math.abs(focusOf(box, [0, 190], [100, 190]) + 0.8) < 1e-9);
  assert.ok(Math.abs(focusOf(box, [400, 110], [300, 110]) + 0.8) < 1e-9);
  for (const bad of [[NaN, 0], [100, 150]] as const) assert.equal(focusOf(box, bad, [100, 150]), 0);
  assert.equal(focusOf({ x: 0, y: 0, width: 0, height: 0 }, [0, 0], [1, 1]), 0);
});

const reapply = async (els: El[], next: string) => {
  let out: El[] = [];
  const target = { elements: () => els, applyDiagram: (drawn: unknown[]) => void (out = drawn.map((m) => toSceneElement(m as never)) as unknown as El[]) };
  assert.ok(await drawKeepingHand(target as never, read(next), next));
  return new Map(out.map((e) => [e.id, e]));
};

test("Aplicar com um campo a mais mantém cor, link e letra postos à mão, cada um no campo dele", async () => {
  const plain = await scene(MODEL);
  let els = plain.map((e) => (e.groupIds?.[0] === "dsl-ng-usuario" && kindOf(e) !== "node" ? ({ ...e, link: "https://exemplo.test/" } as El) : e));
  els = change(els, "dsl-n-usuario", { backgroundColor: "#ffeeaa", strokeColor: "#aa0000", link: "https://exemplo.test/" });
  els = change(els, "dsl-r-usuario", { strokeColor: "#aa0000" });
  els = change(els, "dsl-f-usuario-1", { strokeColor: "#0000aa", fontSize: 18, width: 120 });
  els = change(els, "dsl-e-0", { strokeColor: "#00aa00" });
  // O campo novo entra no começo e empurra os outros; o papel de outra entidade muda.
  const next = MODEL.replace("  id: uuid chave\n  nome", "  codigo: int ref\n  id: uuid chave\n  nome").replace('desenho "Desenho" [papel: servico]', 'desenho "Desenho" [papel: dados]');
  const got = await reapply(els, next);
  assert.deepEqual(["backgroundColor", "strokeColor", "link"].map((k) => got.get("dsl-n-usuario")![k]), ["#ffeeaa", "#aa0000", "https://exemplo.test/"]);
  assert.equal(got.get("dsl-r-usuario")!.strokeColor, "#aa0000");
  const nome = got.get("dsl-f-usuario-2")!;
  assert.deepEqual([nome.text, nome.strokeColor, nome.fontSize, nome.link], ["nome: texto", "#0000aa", 18, "https://exemplo.test/"]);
  assert.equal(nome.x, got.get("dsl-f-usuario-1")!.x, "o campo continua alinhado à esquerda");
  assert.equal(got.get("dsl-e-0")!.strokeColor, "#00aa00");
  // O campo novo nasce sem nada da mão, e o resto sai como o código desenha, com a cor do papel novo nas linhas.
  assert.ok(!got.get("dsl-f-usuario-0")!.link);
  const fresh = new Map((await scene(next)).map((e) => [e.id, e]));
  for (const id of ["dsl-f-usuario-0", "dsl-f-usuario-1", "dsl-n-desenho", "dsl-r-desenho", "dsl-k-desenho-0", "dsl-f-desenho-0"]) assert.equal(got.get(id)!.strokeColor, fresh.get(id)!.strokeColor, id);
});

test("trocada a paleta por fora, Aplicar não gruda a cor velha nas linhas nem nas marcas da tabela", async () => {
  // O desenho foi pintado com outro estilo de cor, sem que o código o diga: o que destoa não foi a mão.
  const old = await scene(MODEL.replace("titulo:", "estilo cor: contorno\ntitulo:"));
  const doc = (await scene(MODEL)).find((e) => e.customData?.dsl?.doc)!.customData!.dsl.doc;
  const els = old.map((e) => (e.customData?.dsl?.doc ? ({ ...e, customData: { ...e.customData, dsl: { ...e.customData.dsl, doc } } } as El) : e));
  const next = MODEL.replace("  email\n", "  email\n  foto: arquivo\n");
  const got = await reapply(els, next);
  for (const e of await scene(next)) if (["node", "nrule", "nkey", "nfield"].includes(kindOf(e)!)) assert.equal(got.get(e.id)!.strokeColor, e.strokeColor, e.id);
});

test("na tabela simples, a cor de uma célula segue a linha e a coluna dela quando entra outra antes", async () => {
  const els = change(await scene(RACI), "dsl-c-2-2", { strokeColor: "#aa0000" });
  const got = await reapply(els, RACI.replace('linha: "Esp', 'linha: Pensar, R, A\nlinha: "Esp').replace('"Atividade", ', '"Atividade", "Zeca", ').replace(/^(linha: (?:"[^"]*"|\w+))/gm, "$1, I"));
  assert.deepEqual([...got.values()].filter((e) => e.strokeColor === "#aa0000").map((e) => e.id), ["dsl-c-3-3"]);
});

// ------------------------------------------------------------------ erDiagram

const ER = `---
title: Loja
---
%% comentário
erDiagram
  direction LR
  CLIENTE ||--o{ PEDIDO : "faz"
  PEDIDO ||--|{ "ITEM DO PEDIDO" : contem
  CLIENTE }o..o| ENDERECO : usa
  CLIENTE["Cliente"] {
    string id PK
    string dono PK, FK "quem criou"
    varchar(20) documento UK
  }
  PEDIDO {
    int numero PK
  }
  SOLTA
  isto não se lê aqui
`;

test("erDiagram do Mermaid entra como tabela: chaves, cardinalidade e apelido, com aviso do que não entra", () => {
  const r = parseCode(ER);
  assert.deepEqual(r.errors, []);
  assert.ok(r.converted);
  assert.equal(printDsl(r.diagram), `tabela

estilo direcao: direita

CLIENTE "Cliente" {
  id: string chave
  dono: string chave ref
  documento: "varchar(20)"
}

PEDIDO {
  numero: int chave
}

ITEM_DO_PEDIDO "ITEM DO PEDIDO"
ENDERECO
SOLTA

CLIENTE 1 > 0..* PEDIDO : faz
PEDIDO 1 > 1..* ITEM_DO_PEDIDO : contem
CLIENTE 0..* --> 0..1 ENDERECO : usa
`);
  assert.deepEqual(r.warnings.map((w) => [w.line, w.message]), [
    [12, 'Do campo "dono" não entra: o comentário.'],
    [13, 'Do campo "documento" não entra: "UK".'],
    [19, 'Linha não lida: "isto não se lê aqui".'],
  ]);
  // O código convertido é o que vale dali em diante.
  assert.deepEqual(parseCode(printDsl(r.diagram)).errors, []);
});

test("erDiagram hostil: nomes que colidem, palavras da linguagem, aspas e chaves sem fechar não quebram a leitura", () => {
  const r = parseCode('erDiagram\n  "a b" ||--|| a_b : ""\n  grupo ||--|| estilo\n  1x { int int; }\n  "" ||--|| "" : x\n  z { string s "} fim" }\n');
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.diagram.nodes.map((n) => n.id), ["a_b", "a_b_2", "n_grupo", "n_estilo", "n_1x", "n_", "z"]);
  assert.deepEqual(parseCode(printDsl(r.diagram)).errors, []);
  assert.deepEqual(parseCode("erDiagram\n  a {\n    int b\n").errors.map((e) => [e.line, e.message]), [[2, 'Falta "}" para fechar os campos da entidade.']]);
  assert.equal(parseCode("erDiagram\n").errors.length, 1);
  assert.equal(parseCode(`erDiagram\na\n${"? ?\n".repeat(4000)}`).warnings.length, 31);
  assert.ok(parseCode(`erDiagram\n${"x".repeat(20_001)}`).errors[0].message.includes("grande demais"));
  // Milhares de blocos na mesma linha não estouram a pilha, e a coluna do que vem depois continua certa.
  const many = `erDiagram\n${"a{}".repeat(6_600)}`;
  assert.deepEqual(parseCode(many).errors, []);
  assert.deepEqual(parseCode(many).diagram.nodes.map((n) => n.id), ["a"]);
  assert.deepEqual(parseCode('erDiagram\n  a{} b {int x PK "}"} c{} ? ?').warnings.map((w) => w.column), [10, 28]);
  assert.equal(parseCode(`erDiagram\n${Array.from({ length: 2_800 }, (_, i) => `e${i}{}`).join("")}`).errors.length, 1);
  for (const bad of [many, "erDiagram\n" + "a{x}".repeat(4_900), "erDiagram\n" + 'a{"}'.repeat(4_900), "erDiagram\n" + "a ||".repeat(4900), "erDiagram\n" + " ".repeat(19_000) + "x", "erDiagram\na[" + '"'.repeat(19_000), "erDiagram\na {" + "}".repeat(19_000)]) {
    const started = Date.now();
    parseCode(bad);
    assert.ok(Date.now() - started < 1000, bad.slice(0, 20));
  }
});

// ------------------------------------------------------------------ orçamento, IA e agente

test("a tabela tem orçamento próprio, num quadro só; a simples conta linhas", () => {
  const d = read(MODEL);
  assert.deepEqual(budgetOf(d), TABLE_BUDGET);
  assert.deepEqual(framesOf(d), [{ name: "(tabela)", nodes: 5, edges: 7 }]);
  assert.deepEqual(overBudget(framesOf(d), budgetOf(d)), []);
  assert.deepEqual(budgetOf(read(RACI)), SIMPLE_TABLE_BUDGET);
  const big = checkCode(`tabela\n${Array.from({ length: 9 }, (_, i) => `n${i}`).join("\n")}\n${"n0 > n1\n".repeat(13)}`);
  assert.ok(big.ok && big.kind === "table");
  assert.deepEqual(big.overBudget, ["A tabela tem 9 entidades (máximo 8) e 13 ligações (máximo 12)."]);
  const rows = checkCode(`tabela\ncolunas: a\n${"linha: x\n".repeat(13)}`);
  assert.ok(rows.ok);
  assert.deepEqual(rows.overBudget, ["A tabela tem 13 linhas (máximo 12)."]);
});

test("a edição por operações recusa a tabela, com o que usar no lugar", () => {
  for (const source of [MODEL, RACI]) for (const budget of [true, false]) assert.deepEqual(editCode(source, '{"ops":[{"op":"remove_node","id":"usuario"}]}', budget), { ok: false, errors: [TABLE_NO_OPS] });
});

test("o Aplicar do servidor desenha a tabela e, de novo, troca o desenho sem deixar sobra", async () => {
  let stored: readonly unknown[] = [];
  for (const source of [MODEL, RACI, MODEL, 'x "X"\n', RACI]) {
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

test("draw.io: entidades, campos e relações presas, com o pé de galinha dele; a volta traz as mesmas pontas", async () => {
  const xml = writeDrawio({ ...(await stored(MODEL)), title: "tabela" });
  assert.doesNotThrow(() => parseXml(xml));
  const cells = [...xml.matchAll(/<mxCell [^>]*>/g)].map((m) => m[0]);
  const edges = cells.filter((c) => c.includes('edge="1"') && c.includes('source="'));
  assert.equal(edges.length, 7);
  const ends = edges.map((c) => [/startArrow=(\w+)/.exec(c)![1], /endArrow=(\w+)/.exec(c)![1]]);
  assert.deepEqual(ends, [["ERone", "ERmany"], ["ERone", "ERoneToMany"], ["ERone", "ERmany"], ["ERone", "ERmany"], ["ERone", "oval"], ["oval", "ERmany"], ["none", "none"]]);
  for (const text of ["Usuário", "id: uuid", "titulo: texto (120)", "PK FK", "cria", "Modelo de dados"]) assert.ok(cells.some((c) => c.includes(`value="${text}"`)), text);
  const raci = writeDrawio({ ...(await stored(RACI)), title: "raci" });
  for (const text of ["Atividade", "Especificar a tela", "Construir", "R", "A"]) assert.ok(raci.includes(`value="${text}"`), text);
  // Reaberto no Draw: as pontas são as mesmas (o draw.io só tem um "um", que aqui já entrava como barra).
  const back = await readForeign(new Blob([xml]));
  assert.ok(back?.kind === "drawio");
  const heads = (back.pages[0].elements as unknown as El[]).filter((e) => e.type === "arrow" && e.startBinding).map((e) => [e.startArrowhead, e.endArrowhead]);
  assert.deepEqual(heads.slice(0, 2), [["bar", "crowfoot_many"], ["bar", "crowfoot_one_or_many"]]);
});

test("Visio: entidades, campos e relações com ponta, com todo texto", async () => {
  const parts = unzipSync(writeVsdx({ ...(await stored(MODEL)), title: "tabela" }));
  const page = new TextDecoder().decode(parts["visio/pages/page1.xml"]);
  assert.doesNotThrow(() => parseXml(page));
  const lines = page.split("<Shape ").slice(1).filter((s) => s.includes('Cell N="BeginX"') && /N="(Begin|End)Arrow" V="[1-9]/.test(s));
  assert.deepEqual(lines.map((s) => [/N="BeginArrow" V="(\d+)"/.exec(s)![1], /N="EndArrow" V="(\d+)"/.exec(s)![1]]), [["24", "27"], ["24", "28"], ["24", "27"], ["24", "27"], ["24", "20"], ["20", "27"]]);
  for (const text of ["Usuário", "id: uuid", "titulo: texto (120)", "PK FK", "cria", "Modelo de dados"]) assert.ok(page.includes(text), text);
});

// ------------------------------------------------------------------ entrada hostil e teto de tempo

/** O limite de uma chamada ao servidor (internal/dsl.DefaultTimeout); o teste não fica no limite exato. */
const SERVER_LIMIT_MS = 20_000;

test("campos e células demais são um erro só, com a linha, e não travam a leitura", () => {
  const wide = `tabela\na {${"b;".repeat(9_900)}}\n`;
  assert.deepEqual(errorsOf(wide).map((e) => e[2]), [`Campos ou células demais (máximo de ${DSL_LIMITS.fields} na tabela).`]);
  assert.equal(errorsOf(`tabela\ncolunas: ${"a,".repeat(9_900)}a\n`).length, 1);
  assert.equal(errorsOf(`tabela\ncolunas: ${Array(500).fill("a").join(",")}\nlinha: ${Array(500).fill("a").join(",")}\nlinha: b\n`).length, 1);
  assert.equal(errorsOf(`tabela\n${Array.from({ length: 301 }, (_, i) => `n${i}`).join("\n")}\n`).length, 1);
});

test("nome hostil vai ao desenho como texto e volta ao código sem virar instrução", async () => {
  const hostile = 'a "b" <img src=x onerror=alert(1)> \\ } // fim';
  const quoted = `"${hostile.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
  const code = `tabela\na ${quoted} {\n  x: ${quoted}\n}\n`;
  let els = await scene(code);
  assert.equal(codeFromScene(els), code);
  els = typed(els, "dsl-n-a-label", `${hostile}\n}\nb "x" {`);
  els = typed(els, "dsl-f-a-0", `x: ${hostile}\n}\nc { y`);
  const back = read(codeFromScene(els)!);
  assert.deepEqual(back.nodes.map((n) => [n.id, n.fields!.length]), [["a", 1]]);
  const cells = read(codeFromScene(typed(await scene(RACI), "dsl-c-1-0", `${hostile}\nlinha: x, y, z`))!);
  assert.equal(cells.table!.rows.length, 2);
});

test("arquivo hostil: tamanho de quadro, campo e ponta forjados não quebram a leitura nem geram código com erro", async () => {
  const forge = (els: El[], kind: string, patch: object) => els.map((e) => (kindOf(e) === kind ? ({ ...e, customData: { ...e.customData, dsl: { ...e.customData!.dsl, ...patch } } } as El) : e));
  const raci = await scene(RACI);
  for (const grid of [[1e9, 1e9], [-1, 2], [1.5, 1], "x", [3], [0, 0], { length: 2 }]) assert.equal(decompile(forge(raci, "node", { grid })), null, JSON.stringify(grid));
  assert.equal(codeFromScene(forge(raci, "cell", { r: 1e9 }))!.includes("Especificar"), false);
  const model = await scene(MODEL);
  for (const patch of [{ name: { a: 1 } }, { name: "a b } c" }, { name: "x", type: 7 }]) {
    assert.deepEqual(parseCode(codeFromScene(forge(model, "nfield", patch))!).errors, [], JSON.stringify(patch));
  }
  for (const ends of [{ from: "constructor", to: "__proto__" }, "x", null, { from: "1\nb" }]) assert.deepEqual(parseCode(codeFromScene(forge(model, "edge", { ends }))!).errors, []);
  assert.deepEqual(parseCode(codeFromScene(change(model, "dsl-e-0", { endArrowhead: "constructor" }))!).errors, []);
});

test("as maiores tabelas que o servidor aceita desenham bem abaixo do limite", async () => {
  const next = lehmer(7);
  const entities = Array.from({ length: 300 }, (_, i) => `n${i}{a;b;c}`).join("\n");
  const edges = (edge: (i: number) => string) => Array.from({ length: 600 }, (_, i) => edge(i)).join("\n");
  const inputs = {
    sorteio: `tabela\n${entities}\n${edges(() => `n${next(300)} 1>* n${next(300)}:x`)}\n`,
    "todas entre duas": `tabela\n${entities}\n${edges((i) => (i % 2 ? "n0>n1:rótulo" : "n1>n0:rótulo"))}\n`,
    "todas da entidade com ela mesma": `tabela\n${entities}\n${edges(() => "n0 1>* n0:x")}\n`,
    "uma cadeia que fecha": `tabela\n${entities}\n${edges((i) => `n${i % 300}>n${(i + 1) % 300}:x`)}\n`,
    "mil campos numa": `tabela\na {${Array.from({ length: 1000 }, (_, i) => `c${i}:t chave`).join(";")}}\n`,
    "mil células": `tabela\ncolunas: ${Array(20).fill("a").join(",")}\n${`linha: ${Array(20).fill("celula").join(",")}\n`.repeat(49)}`,
    "um nome enorme": `tabela\na "${"W".repeat(9_000)}" { b: "${"W".repeat(9_000)}" }\na > a : x\n`,
  };
  for (const [name, source] of Object.entries(inputs)) {
    assert.ok(source.length <= 20_000, `${name}: ${source.length}`);
    const d = read(source);
    const started = Date.now();
    const els = (await compileDiagram(d, source)).elements.map(toSceneElement) as unknown as El[];
    assert.equal(codeFromScene(els), source, name);
    const spent = Date.now() - started;
    if (process.env.SHOW_TIMES) console.log(`${name}: ${spent} ms, ${els.length} elementos`);
    assert.ok(spent < SERVER_LIMIT_MS / 4, `${name}: ${spent} ms`);
  }
});
