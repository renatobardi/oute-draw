// A janela "Exportar imagem" (issue #19): a composição que serve à prévia e ao arquivo.
// Para refazer os retratos depois de uma mudança pensada: UPDATE_SNAPSHOTS=1 npm test
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { test } from "node:test";

import {
  DARK_FILTER,
  ExportTooLargeError,
  MARGIN,
  composeSvg,
  fileName,
  paddingFor,
  pickElements,
  produce,
  scaleSvg,
  tooLargeToRaster,
} from "../src/editor/exportImage.ts";

const CONTENT = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 296 196" width="296" height="196"><rect x="48" y="48" width="200" height="100" fill="#ddedff" stroke="#1f6cb0"/></svg>';
const image = (background, over = {}) =>
  composeSvg({
    content: CONTENT,
    width: 296,
    height: 196,
    padding: 0,
    background,
    footer: { title: "Arquitetura <oute> & cia", date: "13/12/2026", font: "data:font/woff2;base64,AAAA" },
    ...over,
  });

const snapshot = (name, text) => {
  const url = new URL(`./snapshots/${name}`, import.meta.url);
  const got = `${text.replaceAll("><", ">\n<")}\n`;
  if (process.env.UPDATE_SNAPSHOTS) writeFileSync(url, got);
  assert.equal(got, readFileSync(url, "utf8"), name);
};

/** Guarda o que foi pedido ao navegador para rasterizar e para montar o PDF. */
const spy = () => {
  const seen = { raster: [], pdf: [] };
  return {
    seen,
    deps: {
      raster: async (sized) => {
        seen.raster.push(sized);
        return new Blob(["png"], { type: "image/png" });
      },
      pdf: async (png, page) => {
        seen.pdf.push({ png: await png.text(), page });
        return new Blob(["pdf"], { type: "application/pdf" });
      },
    },
  };
};

for (const background of ["paper", "transparent", "dark"]) {
  test(`fundo ${background}: o arquivo é a prévia, e a composição não muda sem querer`, async () => {
    const preview = image(background);
    snapshot(`export-${background}.svg`, preview.svg);

    const { seen, deps } = spy();
    const svg = await produce("svg", preview, 1, deps);
    assert.equal(svg.type, "image/svg+xml");
    assert.equal(await svg.text(), preview.svg);

    // PNG e PDF partem do mesmo SVG, só no tamanho da escala.
    await produce("png", preview, 1, deps);
    await produce("pdf", preview, 3, deps);
    assert.equal(seen.raster[0].svg, preview.svg);
    assert.equal(seen.raster[1].svg, preview.svg.replace('width="320" height="236"', 'width="960" height="708"'));
    assert.deepEqual(seen.pdf, [{ png: "png", page: { width: 320, height: 236 } }]);
  });
}

test("os três fundos: papel e escuro pintam, transparente não; o filtro é só do escuro", () => {
  assert.match(image("paper").svg, /<rect width="100%" height="100%" fill="#fbfaf8"\/>/);
  assert.match(image("dark").svg, /<rect width="100%" height="100%" fill="#131110"\/>/);
  assert.doesNotMatch(image("transparent").svg, /height="100%"/);
  assert.ok(image("dark").svg.includes(`filter="${DARK_FILTER}"`));
  for (const b of ["paper", "transparent"]) assert.ok(!image(b).svg.includes("filter="), b);
});

test("sem rodapé a imagem tem o tamanho do desenho mais a margem", () => {
  const plain = image("paper", { footer: null, padding: MARGIN });
  assert.deepEqual([plain.width, plain.height], [296 + 2 * MARGIN, 196 + 2 * MARGIN]);
  assert.doesNotMatch(plain.svg, /<text|<line|@font-face/);
});

test("rodapé: título escapado e cortado, largura mínima e fonte que falhou", () => {
  assert.match(image("paper").svg, />Arquitetura &lt;oute&gt; &amp;/);
  const long = image("paper", { footer: { title: `a\u0001${"x".repeat(200)}`, date: "13/12/2026", font: "" } });
  assert.match(long.svg, />ax+…<\/text>/);
  assert.doesNotMatch(long.svg, /@font-face|\u0001/);
  const narrow = image("paper", { width: 40 });
  assert.equal(narrow.width, 320);
  assert.ok(narrow.svg.includes('transform="translate(140 0)"'));
});

test("a escala muda o tamanho e mantém o viewBox", () => {
  const two = scaleSvg(image("paper"), 2);
  assert.deepEqual([two.width, two.height], [640, 472]);
  assert.ok(two.svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg" width="640" height="472" viewBox="0 0 320 236">'));
});

test("grande demais para virar imagem: PNG e PDF recusam, SVG sai", async () => {
  const huge = { svg: '<svg width="9000" height="9000" viewBox="0 0 9000 9000"></svg>', width: 9000, height: 9000 };
  const { seen, deps } = spy();
  for (const format of ["png", "pdf"]) await assert.rejects(produce(format, huge, 3, deps), ExportTooLargeError);
  assert.equal(seen.raster.length, 0);
  assert.equal((await produce("svg", huge, 3, deps)).type, "image/svg+xml");
  assert.ok(tooLargeToRaster({ width: 16385, height: 1 }));
  assert.ok(tooLargeToRaster({ width: 1, height: 16385 }));
  assert.ok(!tooLargeToRaster({ width: 16384, height: 8192 }));
});

const el = (id, over = {}) => ({ id, isDeleted: false, ...over });
const scene = [
  el("caixa"),
  el("rotulo", { containerId: "caixa" }),
  el("slide"),
  el("dentro", { frameId: "slide" }),
  el("texto-dentro", { containerId: "dentro" }),
  el("fora"),
  el("apagado", { isDeleted: true }),
];
const ids = (area) => pickElements(scene, area).map((e) => e.id);

test("o que sai: quadro, seleção (com rótulo e conteúdo do slide) ou slide", () => {
  const all = ["caixa", "rotulo", "slide", "dentro", "texto-dentro", "fora"];
  assert.deepEqual(ids({ kind: "board" }), all);
  assert.deepEqual(ids({ kind: "slide", id: "slide" }), all);
  assert.deepEqual(ids({ kind: "selection", ids: ["caixa"] }), ["caixa", "rotulo"]);
  assert.deepEqual(ids({ kind: "selection", ids: ["slide"] }), ["slide", "dentro", "texto-dentro"]);
});

test("a margem de 48 px vem do motor, menos no slide, que sai justo", () => {
  assert.equal(MARGIN, 48);
  assert.deepEqual(paddingFor({ kind: "board" }, true), { engine: 48, compose: 0 });
  assert.deepEqual(paddingFor({ kind: "selection", ids: [] }, false), { engine: 4, compose: 0 });
  assert.deepEqual(paddingFor({ kind: "slide", id: "s" }, true), { engine: 0, compose: 48 });
  assert.deepEqual(paddingFor({ kind: "slide", id: "s" }, false), { engine: 0, compose: 0 });
});

test("o nome do arquivo não leva caracteres de caminho", () => {
  assert.equal(fileName("a/b: c", "", "png"), "a b  c.png");
  assert.equal(fileName("Arquitetura", "Slide 1", "pdf"), "Arquitetura - Slide 1.pdf");
  assert.equal(fileName("///", " ", "svg"), "desenho.svg");
});

test("medida quebrada do motor vira pixel inteiro", () => {
  const broken = image("paper", { footer: null, width: 296.5, height: 196.25 });
  assert.deepEqual([broken.width, broken.height], [297, 197]);
});
