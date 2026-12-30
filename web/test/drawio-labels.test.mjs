// Onde o texto do rótulo cai na caixa, no `.drawio` e no `.vsdx` (#554). `npm test`.
import assert from "node:assert/strict";
import { test } from "node:test";

import { unzipSync } from "fflate";

import { compileDiagram } from "../src/dsl/compile.ts";
import { parseCode } from "../src/dsl/index.ts";
import { toSceneElement } from "../src/engine/draw.ts";
import { importPage } from "../src/formats/drawio-import.ts";
import { readDrawio } from "../src/formats/drawio-read.ts";
import { htmlLabel, parseStyle } from "../src/formats/drawio-scene.ts";
import { writeDrawio } from "../src/formats/drawio-write.ts";
import { writeVsdx } from "../src/formats/vsdx.ts";
import { parseXml } from "../src/formats/xml.ts";

const SOURCES = {
  sequencia: `sequencia
pessoa "Pessoa" [icone: usuario]
loja "Loja" [icone: servidor]
pessoa > loja : POST /pedido
loja > loja : valida
loja --> pessoa : 201
`,
  comum: `grupo "Loja" {
  api "API" [icone: servidor]
  banco "Banco" [icone: banco]
}
pedido "Pedido" [icone: usuario]
pedido > api : POST /pedido
api > banco : grava o pedido
`,
};

/** O que o editor guarda depois de "Aplicar", para os exportadores. */
const stored = async (source) => {
  const { diagram, errors } = parseCode(source);
  assert.deepEqual(errors, [], source);
  const { elements, files } = await compileDiagram(diagram, source);
  const list = elements.map(toSceneElement).map((e, i) => ({ isDeleted: false, version: 1, versionNonce: 1, index: `a${i}`, boundElements: null, groupIds: [], frameId: null, ...e }));
  return { elements: list, files: Object.fromEntries(files.map((f) => [f.id, f])) };
};

/** Textos soltos feitos à mão: o canvas os alinha no topo de uma caixa que tem a altura das linhas (1,25). */
const byHand = () =>
  [12, 16, 20, 36].flatMap((fontSize, i) =>
    [1, 2, 3].map((lines, j) => {
      const text = Array.from({ length: lines }, (_, k) => `s${fontSize} n${lines} l${k}`).join("\n");
      return { id: `t${i}-${j}`, type: "text", x: j * 300, y: i * 200, width: 240, height: lines * fontSize * 1.25, angle: 0, strokeColor: "#1c1917", backgroundColor: "transparent", strokeWidth: 1, strokeStyle: "solid", opacity: 100, groupIds: [], text, originalText: text, fontSize, fontFamily: 6, textAlign: "center", verticalAlign: "top" };
    }),
  );

/** As células com a posição absoluta: a de um grupo é somada à dos filhos. */
const cellsOf = async (scene) => {
  const [page] = await readDrawio(new TextEncoder().encode(writeDrawio({ ...scene, title: "rotulos" })));
  const byId = new Map(page.cells.map((c) => [c.id, c]));
  return page.cells.map((c) => {
    let [x, y] = [c.x, c.y];
    for (let p = byId.get(c.parent); p?.vertex; p = byId.get(p.parent)) [x, y] = [x + p.x, y + p.y];
    return { ...c, x, y };
  });
};

/** Linha que o navegador não desenha quando é a última: só espaço que ele junta. */
const blank = (line) => /^[ \t\r\f]*$/.test(line);

/** O que o navegador lê no valor de uma célula `html=1`: as linhas e a entrelinha (1,2 do draw.io, ou a do `<div>`). */
const htmlOf = (value) => {
  const wrapper = /^<div style="line-height:([0-9.]+)">([\s\S]*)<\/div>$/.exec(value);
  return { lineHeight: wrapper ? Number(wrapper[1]) : 1.2, lines: (wrapper ? wrapper[2] : value).split("<br>") };
};

/**
 * Onde o draw.io desenha o meio de cada linha de um vértice: `mxText.getSpacing` (draw.io 33.0.9), com `spacing` 2 e o
 * `baseSpacingTop` 5 e `baseSpacingBottom` 1 que o `Graph.js` dele soma. O `<br>` do fim não faz linha no navegador.
 * `wrapped` é o número de linhas quando é o draw.io que quebra o texto (largura fixa).
 */
const drawnLines = (cell, wrapped) => {
  const style = parseStyle(cell.style);
  const num = (key, def) => Number.parseInt(style.get(key) ?? def, 10);
  const top = num("spacing", 2) + num("spacingTop", 0);
  const bottom = num("spacing", 2) + num("spacingBottom", 0);
  const { lineHeight, lines } = htmlOf(cell.value);
  const count = wrapped ?? (lines.length > 1 && blank(lines.at(-1)) ? lines.length - 1 : lines.length);
  const line = lineHeight * Number(style.get("fontSize") ?? 12);
  const align = style.get("verticalAlign") ?? "middle";
  const start = align === "top" ? cell.y + top + 5 : align === "bottom" ? cell.y + cell.height - bottom - 1 - count * line : cell.y + cell.height / 2 + (top - bottom) / 2 - (count * line) / 2;
  return Array.from({ length: count }, (_, k) => start + (k + 0.5) * line);
};
const drawnMiddle = (cell) => {
  const centres = drawnLines(cell);
  return (centres[0] + centres.at(-1)) / 2;
};

/** Onde o canvas mostra o meio da linha `k` de um texto. */
const canvasLine = (el, k) => el.y + (k + 0.5) * (el.lineHeight ?? 1.25) * el.fontSize;

const dslOf = (el) => el.customData?.dsl;
const labelsOf = ({ elements }) => elements.filter((e) => dslOf(e)?.k === "elabel").map((label) => ({ label, pill: elements.find((e) => e.id === `${dslOf(label).edge}-pill`) }));
const middle = (box) => box.y + box.height / 2;
const cellOf = (cells, el) => {
  const found = cells.filter((c) => c.vertex && htmlOf(c.value).lines.join("<br>") === htmlLabel(el.originalText) && Math.abs(c.x - el.x) < 0.01);
  assert.equal(found.length, 1, el.originalText);
  return found[0];
};

test("draw.io: o rótulo de cada seta sai no meio da caixa dele, em sequência e em diagrama comum", async () => {
  for (const [name, source] of Object.entries(SOURCES)) {
    const scene = await stored(source);
    const cells = await cellsOf(scene);
    const labels = labelsOf(scene);
    assert.equal(labels.length, name === "sequencia" ? 3 : 2);
    for (const { label, pill } of labels) {
      // O grupo do rótulo pode ter o mesmo canto: a caixa é a célula do tamanho da pílula.
      const box = cells.filter((c) => c.vertex && !c.value && [c.x - pill.x, c.y - pill.y, c.width - pill.width, c.height - pill.height].every((d) => Math.abs(d) < 0.01));
      assert.equal(box.length, 1, `${name}: a caixa de ${label.originalText}`);
      const off = drawnMiddle(cellOf(cells, label)) - middle(box[0]);
      assert.ok(Math.abs(off) <= 0.5, `${name}: ${label.originalText} a ${off.toFixed(2)} px do meio da caixa`);
    }
  }
});

test("draw.io: todo texto solto sai onde o canvas o mostra, em qualquer fonte e número de linhas", async () => {
  const hand = byHand();
  const scenes = [{ elements: hand }, await stored(SOURCES.sequencia), await stored(SOURCES.comum)];
  for (const scene of scenes) {
    const cells = await cellsOf(scene);
    const texts = scene.elements.filter((e) => e.type === "text" && !e.containerId);
    assert.ok(texts.length >= 5);
    for (const el of texts) {
      const off = drawnMiddle(cellOf(cells, el)) - middle(el);
      assert.ok(Math.abs(off) <= 0.5, `${el.originalText} (fonte ${el.fontSize}) a ${off.toFixed(2)} px`);
    }
  }
});

test("draw.io: o rótulo não é quebrado em duas linhas; só o texto de largura fixa quebra", async () => {
  // A largura da caixa é uma estimativa: em rótulos como estes a fonte do draw.io passa dela, e a segunda linha sai da caixa.
  const wide = await stored(`sequencia\na "A"\nb "B"\n${["QQQQQ OOOOO", "@@@@ %%%% ####", "日本語のラベル テスト"].map((l) => `a > b : ${l}\n`).join("")}`);
  const hand = byHand().map((e, i) => (i % 2 ? { ...e, autoResize: false } : e));
  for (const scene of [wide, await stored(SOURCES.sequencia), await stored(SOURCES.comum), { elements: hand }]) {
    const cells = await cellsOf(scene);
    for (const el of scene.elements.filter((e) => e.type === "text" && !e.containerId)) {
      // O draw.io só quebra a linha com `whiteSpace=wrap`; o canvas, só com `autoResize: false`.
      assert.equal(parseStyle(cellOf(cells, el).style).get("whiteSpace"), el.autoResize === false ? "wrap" : undefined, el.originalText);
    }
  }
});

const free = (text, extra = {}) => ({ id: "t", type: "text", x: 40, y: 80, width: 240, angle: 0, strokeColor: "#1c1917", backgroundColor: "transparent", strokeWidth: 1, strokeStyle: "solid", opacity: 100, groupIds: [], text, originalText: text, fontSize: 16, lineHeight: 1.25, fontFamily: 6, textAlign: "center", verticalAlign: "top", height: text.split("\n").length * (extra.fontSize ?? 16) * (extra.lineHeight ?? 1.25), ...extra });
const TEN = Array.from({ length: 10 }, (_, k) => `l${k}`).join("\n");
const SHAPES = ["x", "x\ny", "x\n\ny", "\nx", "x\n", "x\n\n", "x\n  ", "x\ny\n", TEN, `${TEN}\n`, Array.from({ length: 40 }, (_, k) => `l${k}`).join("\n")];

test("draw.io: cada linha de um texto solto novo sai onde o canvas a mostra, com linha vazia, entrelinha e largura fixa", async () => {
  const wrong = [];
  for (const text of SHAPES) {
    for (const fontSize of [11, 16, 36, 72]) {
      for (const lineHeight of [1.15, 1.25, 1.35]) {
        for (const autoResize of [true, false]) {
          const el = free(text, { fontSize, lineHeight, autoResize });
          const cell = cellOf(await cellsOf({ elements: [el] }), el);
          const shown = text.split("\n");
          // Na largura fixa o draw.io quebra com a fonte dele, em mais ou menos linhas: vale onde a primeira cai.
          const counts = autoResize ? [undefined] : Array.from({ length: shown.length + 3 }, (_, k) => k + 1);
          for (const wrapped of counts) {
            const lines = drawnLines(cell, wrapped).map((centre, k) => [centre, k]).filter(([, k]) => (autoResize ? !blank(shown[k]) : k === 0));
            const off = Math.max(...lines.map(([centre, k]) => Math.abs(centre - canvasLine(el, k))));
            if (off > 0.5) wrong.push(`${JSON.stringify(text.slice(0, 12))} fonte ${fontSize}, entrelinha ${lineHeight}${autoResize ? "" : `, largura fixa em ${wrapped} linha(s)`}: ${off.toFixed(1)} px`);
          }
        }
      }
    }
  }
  assert.deepEqual(wrong.slice(0, 5), [], `${wrong.length} casos fora do lugar`);
});

test("draw.io: entrelinha forjada no elemento não entra no HTML do texto", async () => {
  for (const lineHeight of ['1"><img src=x onerror=alert(1)>', "2;color:red", Number.NaN, Number.POSITIVE_INFINITY, -1, 0, 1e9, null, {}]) {
    const el = free("a\nb", { lineHeight, height: 40 });
    const cell = cellOf(await cellsOf({ elements: [el] }), el);
    assert.match(cell.value, /^(<div style="line-height:1\.25">)?a<br>b(<\/div>)?$/, String(lineHeight));
  }
});

test("draw.io: texto solto reaberto aqui e mudado sai onde o canvas o mostra", async () => {
  const wrong = [];
  for (const fontSize of [11, 16, 36]) {
    const first = free("antes", { fontSize });
    const [page] = await readDrawio(new TextEncoder().encode(writeDrawio({ elements: [first], title: "t" })));
    const [opened] = importPage(page).elements;
    for (const text of ["x", "x\ny\nz", "x\n", "x\ny\n\n"]) {
      // Como o editor guarda a mudança de um texto de largura igual: só a altura acompanha as linhas.
      const el = { ...opened, text, originalText: text, height: text.split("\n").length * fontSize * 1.25 };
      // A única célula do desenho: a reabertura mede o texto de novo, e o `x` dele muda.
      const [cell] = (await cellsOf({ elements: [el] })).filter((c) => c.vertex);
      const centres = drawnLines(cell);
      const shown = text.split("\n");
      // O valor mudado perde o `<div>`: a entrelinha é a do draw.io, 0,05 da fonte por linha.
      const slack = 0.5 + 0.05 * (shown.length - 1) * fontSize;
      const off = Math.max(...centres.map((centre, k) => (blank(shown[k]) ? 0 : Math.abs(centre - canvasLine(el, k)))));
      if (off > slack) wrong.push(`${JSON.stringify(text)} fonte ${fontSize}: ${off.toFixed(1)} px`);
    }
  }
  assert.deepEqual(wrong, []);
});

test("draw.io: texto solto reaberto aqui volta na altura de onde saiu", async () => {
  const wrong = [];
  for (const text of SHAPES) {
    for (const fontSize of [11, 16, 36]) {
      for (const autoResize of [true, false]) {
        const el = free(text, { fontSize, autoResize });
        const [page] = await readDrawio(new TextEncoder().encode(writeDrawio({ elements: [el], title: "t" })));
        const [back] = importPage(page).elements;
        // Uma linha reaberta vem centrada na caixa; com mais linhas, a primeira fica onde estava (as vazias a importação tira).
        const off = Math.abs(back.y - el.y);
        if (off > 0.5) wrong.push(`${JSON.stringify(text.slice(0, 12))} fonte ${fontSize}${autoResize ? "" : ", largura fixa"}: ${off.toFixed(1)} px`);
      }
    }
  }
  assert.deepEqual(wrong.slice(0, 5), [], `${wrong.length} casos fora do lugar`);
});

test("Visio e draw.io: o rótulo fica no mesmo ponto da caixa nos dois, no meio", async () => {
  for (const [name, source] of Object.entries(SOURCES)) {
    const scene = await stored(source);
    const cells = await cellsOf(scene);
    const page = new TextDecoder().decode(unzipSync(writeVsdx({ ...scene, title: name }))["visio/pages/page1.xml"]);
    const shapes = parseXml(page).children.find((n) => n.name === "Shapes").children;
    const cellsIn = (shape) => Object.fromEntries(shape.children.filter((n) => n.name === "Cell").map((n) => [n.attrs.N, Number(n.attrs.V)]));
    for (const { label, pill } of labelsOf(scene)) {
      const shape = shapes.find((s) => s.children.some((n) => n.name === "Text" && n.text === label.originalText));
      const text = cellsIn(shape);
      assert.deepEqual([text.VerticalAlign, text.TopMargin, text.BottomMargin], [1, 0, 0]);
      // A forma sem texto do mesmo centro na horizontal e mais perto na vertical é a caixa do rótulo.
      const box = shapes
        .filter((s) => !s.children.some((n) => n.name === "Text"))
        .map(cellsIn)
        .filter((c) => Math.abs(c.PinX - text.PinX) < 1e-4 && Math.abs(c.Height * 96 - pill.height) < 0.01)
        .sort((a, b) => Math.abs(a.PinY - text.PinY) - Math.abs(b.PinY - text.PinY))[0];
      // No Visio o eixo Y sobe; a distância sai em px, para baixo, como no draw.io.
      const visio = (box.PinY - text.PinY) * 96;
      const drawio = drawnMiddle(cellOf(cells, label)) - middle(pill);
      assert.ok(Math.abs(visio) <= 0.5, `${name}: ${label.originalText} no Visio a ${visio.toFixed(2)} px`);
      assert.ok(Math.abs(visio - drawio) <= 0.5, `${name}: ${label.originalText}: ${visio.toFixed(2)} px no Visio e ${drawio.toFixed(2)} px no draw.io`);
    }
  }
});
