// Onde o texto do rótulo cai na caixa, no `.drawio` e no `.vsdx` (#554). `npm test`.
import assert from "node:assert/strict";
import { test } from "node:test";

import { unzipSync } from "fflate";

import { compileDiagram } from "../src/dsl/compile.ts";
import { parseCode } from "../src/dsl/index.ts";
import { textWidth } from "../src/dsl/layout.ts";
import { toSceneElement } from "../src/engine/draw.ts";
import { createOpeners } from "../src/engine/open.ts";
import { importPage } from "../src/formats/drawio-import.ts";
import { DRAWIO_LIMITS, readDrawio } from "../src/formats/drawio-read.ts";
import { htmlLabel, metaOf, parseStyle, resnapshot } from "../src/formats/drawio-scene.ts";
import { writeDrawio } from "../src/formats/drawio-write.ts";
import { writeVsdx } from "../src/formats/vsdx.ts";
import { parseXml } from "../src/formats/xml.ts";

import { fakeEngine, pointOf } from "./motor.mjs";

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
const cellsIn = async (xml) => {
  const [page] = await readDrawio(new TextEncoder().encode(xml));
  const byId = new Map(page.cells.map((c) => [c.id, c]));
  return page.cells.map((c) => {
    let [x, y] = [c.x, c.y];
    for (let p = byId.get(c.parent); p?.vertex; p = byId.get(p.parent)) [x, y] = [x + p.x, y + p.y];
    return { ...c, x, y };
  });
};
const cellsOf = (scene) => cellsIn(writeDrawio({ ...scene, title: "rotulos" }));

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
      const off = Math.max(...centres.map((centre, k) => (blank(shown[k]) ? 0 : Math.abs(centre - canvasLine(el, k)))));
      if (off > 0.5) wrong.push(`${JSON.stringify(text)} fonte ${fontSize}: ${off.toFixed(1)} px`);
    }
  }
  assert.deepEqual(wrong, []);
});

// ---------------------------------------------------------------- texto de um arquivo do draw.io, mudado aqui

/** Um arquivo do draw.io com um texto solto de caixa própria: mais baixa ou mais alta que o texto, que pode passar dela. */
const foreignFile = ({ lines, fontSize, valign, align, wraps, height, rotation, html, spacing, grouped }) => {
  const value = Array.from({ length: lines }, (_, k) => `linha ${k} do arquivo`).join(html ? "<br>" : "\n");
  const attr = (text) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;").replace(/\n/g, "&#10;");
  const style = `text;${html ? "html=1;" : ""}strokeColor=none;fillColor=none;align=${align};verticalAlign=${valign};${wraps ? "whiteSpace=wrap;" : ""}fontSize=${fontSize};${rotation ? `rotation=${rotation};` : ""}${spacing}`;
  const group = grouped ? '<mxCell id="g" value="" style="group" vertex="1" parent="1"><mxGeometry x="300" y="100" width="400" height="300" as="geometry"/></mxCell>' : "";
  const text = `<mxCell id="t" value="${attr(value)}" style="${style}" vertex="1" parent="${grouped ? "g" : "1"}"><mxGeometry x="100" y="200" width="60" height="${height}" as="geometry"/></mxCell>`;
  return `<mxfile><diagram id="p" name="p"><mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/>${group}${text}</root></mxGraphModel></diagram></mxfile>`;
};

const openedText = async (xml) => {
  const [page] = await readDrawio(new TextEncoder().encode(xml));
  return importPage(page).elements.find((e) => e.type === "text" && metaOf(e)?.part === "main");
};

/**
 * Como o editor guarda um texto solto depois de escrito: a altura segue as linhas. Sem largura fixa, a largura segue o
 * texto e o lado do alinhamento fica parado; `stale` deixa a largura antiga, como na auditoria.
 */
const typed = (text, stale = false) => (el) => {
  const next = { ...el, text, originalText: text, height: text.split("\n").length * el.fontSize * el.lineHeight };
  if (el.autoResize === false || stale) return next;
  const width = Math.max(...text.split("\n").map((line) => textWidth(line, el.fontSize)));
  const x = el.textAlign === "left" ? el.x : el.textAlign === "right" ? el.x + el.width - width : el.x + (el.width - width) / 2;
  return { ...next, x, width };
};
/** Puxar o lado de um texto de largura fixa muda a largura e o número de linhas; puxar o canto de um outro muda a fonte. */
const resized = (factor, wrappedLines) => (el) =>
  el.autoResize === false ? { ...el, width: el.width * factor, height: wrappedLines * el.fontSize * el.lineHeight } : { ...el, fontSize: el.fontSize * factor, width: el.width * factor, height: el.height * factor };

const LONGER = "Confirma\no pagamento\ndo pedido\ne avisa\na loja\nhoje\nmesmo";
const CHANGES = {
  encurta: typed("Paga"),
  "encurta, largura antiga": typed("Paga", true),
  cresce: typed(LONGER),
  "cresce, largura antiga": typed(LONGER, true),
  "Enter no fim": typed("x\n"),
  "Enter no fim, largura antiga": typed("x\n", true),
  "dois Enter no fim": typed("x\n\n"),
  "Enter no começo": typed("\nx"),
  "Enter no começo, largura antiga": typed("\nx", true),
  "linha vazia no meio": typed("a\n\nb"),
  "mais largo": resized(3, 1),
  "mais estreito": resized(0.5, 9),
};

const degrees = (angle) => (((angle * 180) / Math.PI) % 360 + 360) % 360;

/** Todas as células de texto de arquivo e todas as mudanças: `check` devolve o que está errado em cada uma. */
const sweepChanged = async (check) => {
  const wrong = [];
  const kinds = new Map();
  let total = 0;
  for (const lines of [1, 3, 6]) {
    for (const fontSize of [11, 20]) {
      for (const valign of ["top", "middle", "bottom"]) {
        for (const align of ["left", "center", "right"]) {
          for (const wraps of [true, false]) {
            for (const height of [10, 30, 120]) {
              for (const rotation of [0, 45, 90, 180]) {
                for (const [html, spacing, grouped] of [[true, "", false], [false, "spacing=10;spacingTop=6;spacingBottom=3;spacingLeft=4;", true]]) {
                  const file = { lines, fontSize, valign, align, wraps, height, rotation, html, spacing, grouped };
                  const opened = await openedText(foreignFile(file));
                  for (const [name, change] of Object.entries(CHANGES)) {
                    const el = change(opened);
                    const xml = writeDrawio({ elements: [el], title: "t" });
                    total++;
                    // A leitura daqui tira o sinal do tamanho: o que o arquivo diz vem do XML.
                    const [, width, height] = /<mxCell id="t"[^>]*><mxGeometry[^>]* width="([^"]*)" height="([^"]*)"/.exec(xml);
                    const found = await check({ el, xml, written: { width: Number(width), height: Number(height) }, cell: (await cellsIn(xml)).find((c) => c.id === "t") });
                    if (!found) continue;
                    kinds.set(found[0], (kinds.get(found[0]) ?? 0) + 1);
                    wrong.push(`${name}: ${found.join(" ")} (${Object.entries(file).map(([k, v]) => `${k} ${JSON.stringify(v)}`).join(", ")})`);
                  }
                }
              }
            }
          }
        }
      }
    }
  }
  return { first: wrong.slice(0, 5), summary: `${wrong.length} de ${total} casos errados: ${[...kinds].map(([kind, times]) => `${times} com ${kind}`).join(", ")}` };
};

test("draw.io: texto de arquivo mudado aqui sai numa célula válida, na caixa do canvas, com cada linha onde o canvas a mostra", async () => {
  const { first, summary } = await sweepChanged(({ el, cell, written }) => {
    if (!(written.width > 0 && written.height > 0)) return ["célula de tamanho zero ou negativo:", `${written.width} × ${written.height}`];
    // A célula gira em volta do próprio centro, como o elemento: com a mesma caixa e o mesmo giro, as linhas ficam no mesmo quadro.
    const off = [cell.x - el.x, cell.y - el.y, cell.width - el.width, cell.height - el.height].map(Math.abs);
    if (Math.max(...off) > 0.01) return ["célula fora da caixa do canvas:", `em ${cell.x}, ${cell.y}, com ${cell.width} × ${cell.height}, e o canvas em ${el.x}, ${el.y}, com ${el.width} × ${el.height}`];
    const style = parseStyle(cell.style);
    if (Math.abs(Number(style.get("rotation") ?? 0) - degrees(el.angle)) > 0.01) return ["outro giro:", style.get("rotation")];
    if ((style.get("whiteSpace") === "wrap") !== (el.autoResize === false)) return ["outra quebra de linha:", `whiteSpace=${style.get("whiteSpace")}`];
    const shown = el.originalText.split("\n");
    // Na largura fixa o draw.io quebra com a fonte dele, em mais ou menos linhas: vale onde a primeira cai.
    const counts = el.autoResize === false ? Array.from({ length: shown.length + 3 }, (_, k) => k + 1) : [undefined];
    for (const wrapped of counts) {
      const centres = drawnLines(cell, wrapped).map((centre, k) => [centre, k]).filter(([, k]) => (el.autoResize === false ? k === 0 : !blank(shown[k])));
      const far = Math.max(...centres.map(([centre, k]) => Math.abs(centre - canvasLine(el, k))));
      if (far > 0.5) return ["linha fora do lugar:", `${far.toFixed(1)} px`];
    }
    return null;
  });
  assert.deepEqual(first, [], summary);
});

test("draw.io: texto de arquivo mudado aqui, exportado e reaberto, volta na mesma caixa", async () => {
  const { first, summary } = await sweepChanged(async ({ el, xml }) => {
    const back = await openedText(xml);
    // O texto gira em volta do meio da caixa: girado, só fica no lugar se a caixa inteira voltar, e não só o alto dela.
    const off = [back.x - el.x, back.y - el.y, back.width - el.width, back.height - el.height].map(Math.abs);
    if (Math.max(...off) > 0.01) return ["outra caixa:", `em ${back.x}, ${back.y}, com ${back.width} × ${back.height}, e estava em ${el.x}, ${el.y}, com ${el.width} × ${el.height}`];
    if (back.textAlign !== el.textAlign) return ["outro lado:", back.textAlign];
    if (Math.abs(degrees(back.angle) - degrees(el.angle)) > 0.01) return ["outro giro:", degrees(back.angle)];
    if ((back.autoResize === false) !== (el.autoResize === false)) return ["largura fixa trocada:", back.autoResize === false];
    // As linhas voltam todas, as em branco também (na largura fixa a quebra é refeita, e conta o que foi escrito).
    if (back.originalText.split("\n").length !== el.originalText.split("\n").length) return ["outras linhas:", `${JSON.stringify(back.originalText)}, e era ${JSON.stringify(el.originalText)}`];
    return null;
  });
  assert.deepEqual(first, [], summary);
});

test("draw.io: a cópia de um texto de arquivo sai onde a cópia está, e não onde o arquivo tinha o original", async () => {
  for (const align of ["left", "center", "right"]) {
    for (const valign of ["top", "middle", "bottom"]) {
      const opened = await openedText(foreignFile({ lines: 2, fontSize: 12, valign, align, wraps: false, height: 120, rotation: 0, html: true, spacing: "", grouped: false }));
      // Como o editor duplica: outro id, o mesmo `customData`, deslocada.
      const copy = { ...opened, id: "copia", x: opened.x + 10, y: opened.y + 10 };
      const xml = writeDrawio({ elements: [opened, copy], title: "t" });
      const cells = (await cellsIn(xml)).filter((c) => c.vertex);
      assert.equal(cells.length, 2);
      const made = cells.find((c) => c.id !== "t");
      assert.deepEqual([made.x, made.y, made.width, made.height], [copy.x, copy.y, copy.width, copy.height].map((v) => Math.round(v * 10_000) / 10_000), `${align} ${valign}`);
      // O original, que não mudou, sai como entrou.
      const kept = cells.find((c) => c.id === "t");
      assert.deepEqual([kept.x, kept.y, kept.width, kept.height], [100, 200, 60, 120], `${align} ${valign}`);
    }
  }
});

/** O texto solto de um arquivo, antes e depois de o motor o medir: o caminho do editor e do workspace. */
const settled = async (xml, factor, extra) => {
  const [page] = await readDrawio(new TextEncoder().encode(xml));
  const { elements } = importPage(page);
  const out = await createOpeners(fakeEngine(factor, extra)).settleImported(elements);
  const text = (list) => list.find((e) => e.type === "text" && metaOf(e)?.part === "main");
  return { before: text(elements), after: text(out) };
};
const near = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]) < 0.01;
const SIDE = { left: 0, center: 0.5, right: 1 };
const HEIGHT = { top: 0, middle: 0.5, bottom: 1 };

test("draw.io: num arquivo de fora, o motor medir outra largura não tira o texto solto do lugar", async () => {
  const wrong = [];
  let total = 0;
  for (const align of ["left", "center", "right"]) {
    for (const valign of ["top", "middle", "bottom"]) {
      for (const rotation of [0, 45, 90]) {
        for (const height of [19, 20, 60]) {
          for (const wraps of [false, true]) {
            for (const [factor, extra] of [[0.6, 0], [1, 0], [1.6, 0], [1, 1]]) {
              const xml = foreignFile({ lines: 1, fontSize: 16, valign, align, wraps, height, rotation, html: true, spacing: "", grouped: false });
              const { before, after } = await settled(xml, factor, extra);
              total++;
              const about = `${align} ${valign}, ${rotation} graus, altura ${height}${wraps ? ", largura fixa" : ""}, motor ${factor} e ${extra} linha(s) a mais`;
              // O ponto que o arquivo fixa (o lado do alinhamento e o alto, o meio ou o pé) não anda. Quando o motor quebra
              // em mais linhas, o texto cresce para baixo, como na base: o draw.io pode quebrar de outro jeito.
              const grown = wraps && extra > 0;
              const [fx, fy] = [SIDE[align], grown ? 0 : HEIGHT[valign]];
              if (!near(pointOf(after, fx, fy), pointOf(before, fx, fy))) wrong.push(`${about}: andou de ${pointOf(before, fx, fy)} para ${pointOf(after, fx, fy)}`);
              // Centralizado e no meio: o meio do texto é o meio da caixa do arquivo (a de 60 px de largura em 100, 200).
              else if (!grown && align === "center" && valign === "middle" && !near(pointOf(after, 0.5, 0.5), [130, 200 + height / 2])) wrong.push(`${about}: o meio do texto ficou em ${pointOf(after, 0.5, 0.5)}`);
              // No alto e no pé, a entrada é a de antes: a regra da caixa de uma linha é só do texto no meio.
              else if (!wraps && valign !== "middle" && (before.lineHeight !== 1.25 || Math.abs(before.y - (valign === "top" ? 204 : 200 + height - 20 - 4)) > 0.01)) wrong.push(`${about}: entrou em y ${before.y}, com entrelinha ${before.lineHeight}`);
            }
          }
        }
      }
    }
  }
  assert.deepEqual(wrong.slice(0, 5), [], `${wrong.length} de ${total} fora do lugar`);
});

test("draw.io: reaberto aqui com outra largura medida (fonte trocada, texto feito pelo código), o texto não sai do lugar", async () => {
  const wrong = [];
  let total = 0;
  for (const text of ["POST /pedido", "um\ndois", "um\n\ndois\n"]) {
    for (const textAlign of ["left", "center", "right"]) {
      for (const angle of [0, 45, 90]) {
        // 5 é a letra à mão: volta como a sem serifa, com outra largura.
        for (const fontFamily of [6, 5]) {
          for (const factor of [0.75, 1.3]) {
            const el = free(text, { textAlign, angle: (angle * Math.PI) / 180, fontFamily });
            const { after } = await settled(writeDrawio({ elements: [el], title: "t" }), factor, 0);
            total++;
            const [fx, fy] = [SIDE[textAlign], text.includes("\n") ? 0 : 0.5];
            if (!near(pointOf(after, fx, fy), pointOf(el, fx, fy))) wrong.push(`${JSON.stringify(text)} ${textAlign}, ${angle} graus, fonte ${fontFamily}, motor ${factor}: estava em ${pointOf(el, fx, fy)} e voltou em ${pointOf(after, fx, fy)}`);
          }
        }
      }
    }
  }
  assert.deepEqual(wrong.slice(0, 5), [], `${wrong.length} de ${total} fora do lugar`);
});

test("draw.io: texto solto reaberto aqui volta na mesma caixa e com a mesma entrelinha", async () => {
  const wrong = [];
  for (const text of SHAPES) {
    for (const fontSize of [11, 16, 20, 36]) {
      // As entrelinhas das fontes do canvas: a do texto digitado no editor é 1,35.
      for (const lineHeight of [1.15, 1.2, 1.25, 1.35]) {
        for (const autoResize of [true, false]) {
          const el = free(text, { fontSize, lineHeight, autoResize });
          const back = await openedText(writeDrawio({ elements: [el], title: "t" }));
          // O canvas mede o texto de novo ao abrir: com a mesma entrelinha e as mesmas linhas, ele chega na mesma caixa.
          const off = [back.x - el.x, back.y - el.y, back.width - el.width, back.height - el.height].map(Math.abs);
          const lines = back.originalText.split("\n").length;
          if (Math.max(...off) > 0.01 || back.lineHeight !== lineHeight || lines !== text.split("\n").length) {
            wrong.push(`${JSON.stringify(text.slice(0, 12))} fonte ${fontSize}, entrelinha ${lineHeight}${autoResize ? "" : ", largura fixa"}: voltou com entrelinha ${back.lineHeight}, ${lines} linha(s), em ${back.x}, ${back.y}, com ${back.width} × ${back.height}`);
          }
        }
      }
    }
  }
  assert.deepEqual(wrong.slice(0, 5), [], `${wrong.length} casos fora do lugar`);
});

test("draw.io: texto solto de largura fixa reaberto aqui volta com a largura fixa", async () => {
  for (const text of ["uma linha", "duas\nlinhas", "fim\n"]) {
    for (const fontSize of [11, 16, 36]) {
      const el = free(text, { fontSize, autoResize: false, width: 320 });
      const back = await openedText(writeDrawio({ elements: [el], title: "t" }));
      assert.deepEqual([back.autoResize, back.width, back.x], [false, 320, el.x], `${JSON.stringify(text)} fonte ${fontSize}`);
      // E o texto sem largura fixa não ganha uma.
      const loose = await openedText(writeDrawio({ elements: [free(text, { fontSize })], title: "t" }));
      assert.equal(loose.autoResize, true, `${JSON.stringify(text)} fonte ${fontSize}`);
    }
  }
  // A palavra que não cabe não alarga a caixa: o canvas a parte, como antes de exportar. A quebra é refeita.
  const narrow = await openedText(writeDrawio({ elements: [free("uma palavracompridademais aqui", { autoResize: false, width: 40 })], title: "t" }));
  assert.deepEqual([narrow.autoResize, narrow.width, narrow.text.split("\n").length], [false, 40, 3], JSON.stringify(narrow.text));
});

const fileWith = (value, style) => `<mxfile><diagram id="p" name="p"><mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/><mxCell id="t" value="${value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;").replace(/\n/g, "&#10;")}" style="${style}" vertex="1" parent="1"><mxGeometry x="100" y="200" width="200" height="40" as="geometry"/></mxCell></root></mxGraphModel></diagram></mxfile>`;

test("draw.io: só o valor que a exportação daqui escreve volta com linha em branco; HTML de fora no <div> é lido como antes", async () => {
  const PINNED = "text;html=1;strokeColor=none;fillColor=none;verticalAlign=top;spacingTop=-7;fontSize=12;";
  const text = async (value, style = PINNED) => (await openedText(fileWith(value, style)))?.originalText;
  assert.equal(await text('<div style="line-height:1.25"><br>a<br><br>b<br></div>'), "\na\n\nb\n");
  assert.equal(await text('<div style="line-height:1.25">&lt;img src=x onerror=alert(1)&gt;<br></div>'), "<img src=x onerror=alert(1)>\n");
  // O que o guia diz que se perde: espaços seguidos viram um, e a fonte vira a sem serifa (6) ou a de código (3).
  for (const [before, after] of [[1, 6], [5, 6], [6, 6], [3, 3], [8, 3]]) assert.equal((await openedText(writeDrawio({ elements: [free("a", { fontFamily: before })], title: "t" }))).fontFamily, after, String(before));
  assert.equal(await text('<div style="line-height:1.35">a   b<br>  </div>'), "a b\n");
  // A entrelinha volta do `<div>`, também em volta de texto formatado; um número que o canvas não usa vira a padrão.
  const lineHeight = async (value) => (await openedText(fileWith(value, PINNED))).lineHeight;
  assert.equal(await lineHeight('<div style="line-height:1.35"><b>a</b><br>b</div>'), 1.35);
  for (const forged of ["0", "0.01", "9", "1e9", "1.2.3", ".", "99999999999999999999"]) assert.equal(await lineHeight(`<div style="line-height:${forged}">a<br>b</div>`), 1.25, forged);
  // Qualquer marca além do `<br>`, outro atributo no `<div>` ou célula sem `html=1`: as linhas em branco saem, como na base.
  assert.equal(await text('<div style="line-height:1.25">a<br><br><img src=x onerror=alert(1)>b<br></div>'), "a\nb");
  assert.equal(await text('<div style="line-height:1.25">a<br><br></div><script>alert(1)</script>'), "a\nalert(1)");
  assert.equal(await text('<div style="line-height:1.25" onclick="alert(1)">a<br><br>b</div>'), "a\nb");
  assert.equal(await text('<div style="line-height:1.25">a<br/><br/>b</div>'), "a\nb");
  assert.equal(await text("a\n\nb", PINNED.replace("html=1;", "")), "a\nb");
  // Só linhas em branco é texto vazio: o canvas o descartaria, e a célula entra como caixa invisível.
  assert.equal(await text(`<div style="line-height:1.25">${"<br>".repeat(4000)}</div>`), undefined);
});

test("draw.io: num arquivo de fora, só a caixa com a altura de uma linha do texto entra inteira; as outras entram como antes", async () => {
  const cell = (align, height, extra = "") => `<mxfile><diagram id="p" name="p"><mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/><mxCell id="t" value="Pedido" style="text;html=1;strokeColor=none;fillColor=none;align=${align};verticalAlign=middle;fontSize=16;${extra}" vertex="1" parent="1"><mxGeometry x="100" y="200" width="300" height="${height}" as="geometry"/></mxCell></root></mxGraphModel></diagram></mxfile>`;
  const measured = textWidth("Pedido", 16);
  for (const [align, left] of [["left", 100], ["center", 100 + (300 - measured) / 2], ["right", 400 - measured]]) {
    // 16 px de fonte e 20 de altura: a caixa é a de uma linha. O lado do alinhamento não sai do lugar.
    for (const height of [19.2, 20, 21.6]) {
      const tight = await openedText(cell(align, height));
      assert.deepEqual([tight.x, tight.y, tight.width, tight.height, tight.textAlign], [100, 200, 300, height, align]);
    }
    // Caixa mais alta que o texto, ou texto de largura fixa: a largura medida e a posição de antes.
    const tall = await openedText(cell(align, 30));
    assert.deepEqual([tall.x, tall.y, tall.width, tall.height], [left, 205, measured, 20], align);
    const fixed = await openedText(cell(align, 20, "whiteSpace=wrap;"));
    assert.deepEqual([fixed.x, fixed.y, fixed.width, fixed.height, fixed.autoResize], [100, 200, 300, 20, false], align);
  }
});

test("draw.io: texto de arquivo só redimensionado aqui mantém a formatação; o que não era HTML sai escapado", async () => {
  const wider = (el) => ({ ...el, width: el.width + 100 });
  const valueOf = async (xml) => (await cellsIn(xml)).find((c) => c.id === "t");
  // Com `html=1`, o valor do arquivo volta inteiro, dentro do `<div>` da entrelinha, e uma segunda volta não o embrulha de novo.
  const rich = "<b>negrito</b><br>segunda linha";
  const once = writeDrawio({ elements: [wider(await openedText(fileWith(rich, "text;html=1;whiteSpace=wrap;fontSize=12;")))], title: "t" });
  assert.equal((await valueOf(once)).value, `<div style="line-height:1.25">${rich}</div>`);
  const twice = writeDrawio({ elements: [wider(await openedText(once))], title: "t" });
  assert.equal((await valueOf(twice)).value, `<div style="line-height:1.25">${rich}</div>`);
  // Sem `html=1` o valor é texto puro. A célula passa a ser HTML aqui, então ele sai escapado, mudado ou não.
  const hostile = "<img src=x onerror=alert(1)> & <script>alert(2)</script>";
  for (const change of [wider, typed(`${hostile}\nfim`)]) {
    const cell = await valueOf(writeDrawio({ elements: [change(await openedText(fileWith(hostile, "text;whiteSpace=wrap;fontSize=12;")))], title: "t" }));
    assert.equal(parseStyle(cell.style).get("html"), "1");
    assert.ok(!/<(?!br>|div style="line-height:1\.25">|\/div>)/.test(cell.value), cell.value);
    assert.match(cell.value, /^<div style="line-height:1\.25">&lt;img src=x onerror=alert\(1\)&gt; &amp; &lt;script&gt;alert\(2\)&lt;\/script&gt;(<br>fim)?<\/div>$/);
  }
});

test("draw.io: texto exportado com outra entrelinha, reaberto e redimensionado aqui, sai com a entrelinha que o canvas mostra", async () => {
  const wrong = [];
  for (const lineHeight of [1.15, 1.25, 1.35]) {
    for (const fontSize of [11, 36]) {
      for (const autoResize of [true, false]) {
        // Reaberto, o texto fica com a entrelinha do editor; o valor do arquivo ainda diz a antiga.
        const opened = await openedText(writeDrawio({ elements: [free("um\ndois\ntrês", { fontSize, lineHeight, autoResize })], title: "t" }));
        const el = { ...opened, width: opened.width + 100 };
        const cell = (await cellsOf({ elements: [el] })).find((c) => c.vertex);
        const off = Math.max(...(autoResize ? drawnLines(cell) : drawnLines(cell, 3).slice(0, 1)).map((centre, k) => Math.abs(centre - canvasLine(el, k))));
        if (off > 0.5) wrong.push(`entrelinha ${lineHeight}, fonte ${fontSize}${autoResize ? "" : ", largura fixa"}: ${off.toFixed(1)} px, com ${cell.value}`);
      }
    }
  }
  assert.deepEqual(wrong, []);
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

test("draw.io: o que o guia diz que sai e que não sai de um arquivo mudado aqui", async () => {
  const vertex = (id, value, style, x) => `<mxCell id="${id}" value="${value}" style="${style}" vertex="1" parent="1"><mxGeometry x="${x}" y="40" width="120" height="40" as="geometry"/></mxCell>`;
  const xml = `<mxfile><diagram id="p" name="p"><mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/>${vertex("forma", "Caixa", "rounded=0;whiteSpace=wrap;html=1;", 0)}${vertex("outra", "", "ellipse;html=1;", 300)}${vertex("solto", "Solto", "text;html=1;fillColor=none;strokeColor=none;fontSize=16;", 600)}<mxCell id="seta" value="liga" style="endArrow=classic;html=1;" edge="1" parent="1" source="forma" target="outra"><mxGeometry relative="1" as="geometry"/></mxCell></root></mxGraphModel></diagram></mxfile>`;
  const [page] = await readDrawio(new TextEncoder().encode(xml));
  const opened = resnapshot(importPage(page).elements);
  const main = (id) => opened.find((e) => metaOf(e)?.id === id && metaOf(e).part === "main");
  const [shape, loose, arrow] = [main("forma"), main("solto"), main("seta")];
  const [name, label] = [shape, arrow].map((holder) => opened.find((e) => e.type === "text" && e.containerId === holder.id));
  const out = (el, change) => writeDrawio({ elements: opened.map((e) => (e === el ? { ...e, ...change } : e)), title: "t" });
  const same = out(shape, {});
  const goes = (el, change, from = same) => out(el, change) !== from;

  const [red, dashed, faded] = [{ strokeColor: "#e03131" }, { strokeStyle: "dashed" }, { opacity: 40 }];
  // Saem: posição, tamanho e giro; o texto e os nomes; o traço, o fundo e as pontas.
  for (const el of [shape, loose]) for (const change of [{ x: el.x + 30 }, { width: el.width + 30 }, { angle: 0.5 }]) assert.ok(goes(el, change), JSON.stringify(change));
  for (const el of [loose, name, label]) assert.ok(goes(el, { text: "novo", originalText: "novo" }));
  for (const change of [red, { backgroundColor: "#b2f2bb" }, { strokeWidth: 4 }, dashed, faded]) assert.ok(goes(shape, change), JSON.stringify(change));
  for (const change of [red, { strokeWidth: 4 }, dashed, faded, { startArrowhead: "bar" }, { endArrowhead: null }]) assert.ok(goes(arrow, change), JSON.stringify(change));
  // Não saem de um elemento de arquivo.
  const HIDDEN = [{ link: "https://example.com/x" }, { groupIds: ["g"] }, { locked: true }, { fillStyle: "hachure" }, { roughness: 2 }, { roundness: { type: 3 } }];
  for (const el of [shape, loose, arrow]) for (const change of HIDDEN) assert.ok(!goes(el, change), JSON.stringify(change));
  // Texto solto: só a cor, o alinhamento ou a opacidade mudados saem com o valor antigo; com o texto trocado, a cor e o
  // alinhamento saem, e a opacidade não.
  const retyped = { text: "novo", originalText: "novo" };
  for (const change of [red, { textAlign: "left" }, faded]) assert.ok(!goes(loose, change), JSON.stringify(change));
  for (const change of [red, { textAlign: "left" }]) assert.ok(goes(loose, { ...retyped, ...change }, out(loose, retyped)), JSON.stringify(change));
  assert.ok(!goes(loose, { ...retyped, ...faded }, out(loose, retyped)));
  // Nome de forma e rótulo de seta: o estilo do arquivo fica, mesmo com o texto trocado.
  for (const el of [name, label]) {
    for (const change of [red, faded, { textAlign: "left" }, { fontSize: 28 }, { fontFamily: 3 }]) {
      assert.ok(!goes(el, change), JSON.stringify(change));
      assert.ok(!goes(el, { ...retyped, ...change }, out(el, retyped)), JSON.stringify(change));
    }
  }
  // Texto solto criado aqui: a opacidade não vai.
  const made = (opacity) => writeDrawio({ elements: [free("a", { opacity })], title: "t" });
  assert.equal(made(40), made(100));
  // Letra fora de 4 a 200 volta na do limite.
  for (const [before, after] of [[300, 200], [2, 4]]) assert.equal((await openedText(writeDrawio({ elements: [free("a", { fontSize: before })], title: "t" }))).fontSize, after);
  // Um `.drawio` de antes da #554, sem mudança aqui: o estilo do arquivo é mantido, com o texto no alto.
  const OLD = "text;html=1;strokeColor=none;fillColor=none;whiteSpace=wrap;verticalAlign=top;fontSize=12;";
  const [oldPage] = await readDrawio(new TextEncoder().encode(fileWith("a", OLD)));
  assert.ok(writeDrawio({ elements: resnapshot(importPage(oldPage).elements), title: "t" }).includes(`style="${OLD}"`));
});

test("draw.io: o máximo de textos de uma página passa pelo motor dentro do teto", async () => {
  const cell = (k) => `<mxCell id="t${k}" value="t" style="text;html=1;strokeColor=none;fillColor=none;" vertex="1" parent="1"><mxGeometry x="${k}" y="${k}" width="60" height="30" as="geometry"/></mxCell>`;
  const xml = `<mxfile><diagram id="p" name="p"><mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/>${Array.from({ length: DRAWIO_LIMITS.cells - 2 }, (_, k) => cell(k)).join("")}</root></mxGraphModel></diagram></mxfile>`;
  const [page] = await readDrawio(new TextEncoder().encode(xml));
  const { elements } = importPage(page);
  const start = performance.now();
  const out = await createOpeners(fakeEngine(1.3)).settleImported(elements);
  assert.equal(out.length, elements.length);
  assert.ok(performance.now() - start < 5000, `${Math.round(performance.now() - start)} ms`);
});
