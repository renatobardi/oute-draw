// A janela "Exportar imagem" (issue #19): a composição que serve à prévia e ao arquivo.
// Para refazer os retratos depois de uma mudança pensada: UPDATE_SNAPSHOTS=1 npm test
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { test } from "node:test";

import {
  ExportTooLargeError,
  MARGIN,
  composeSvg,
  darkColor,
  darkSvg,
  fileName,
  paddingFor,
  pickElements,
  produce,
  scaleSvg,
  tooLargeToRaster,
} from "../src/editor/exportImage.ts";
import { guardOutside } from "../src/ui/keys.ts";

const CONTENT = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 296 196" width="296" height="196"><rect x="48" y="48" width="200" height="100" fill="#ddedff" stroke="#1f6cb0"/><text fill="#1c1917">oute</text></svg>';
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

test("os três fundos: papel e escuro pintam, transparente não; só o escuro troca as cores, sem filtro", () => {
  assert.match(image("paper").svg, /<rect width="100%" height="100%" fill="#fbfaf8"\/>/);
  assert.match(image("dark").svg, /<rect width="100%" height="100%" fill="#131110"\/>/);
  assert.doesNotMatch(image("transparent").svg, /height="100%"/);
  // O WebKit ignora filtro fora da raiz: nenhum fundo pode depender dele.
  for (const b of ["paper", "transparent", "dark"]) assert.doesNotMatch(image(b).svg, /filter/, b);
  for (const b of ["paper", "transparent"]) assert.ok(image(b).svg.includes('<text fill="#1c1917">'), b);
  assert.ok(image("dark").svg.includes(`<text fill="${darkColor("#1c1917")}">`));
});

test("a cor no tema escuro é a do filtro do canvas, calculada", () => {
  assert.equal(darkColor("#000000"), "#ededed");
  assert.equal(darkColor("black"), "#ededed");
  assert.equal(darkColor("#fff"), "#121212");
  assert.equal(darkColor("#1c19178c"), `${darkColor("#1c1917")}8c`);
  assert.equal(darkColor("rgb(0, 0, 0)"), "#ededed");
  assert.equal(darkColor("rgba(0,0,0,0.5)"), "#ededed80");
  assert.equal(darkColor("rgba(0 0 0 / 50%)"), "#ededed80");
  for (const same of ["none", "transparent", "url(#g)", "tomato", "#12345", "rgb(a,b,c)"]) assert.equal(darkColor(same), same, same);
});

test("o SVG escuro converte atributos, CSS, o preto implícito e os ícones embutidos", () => {
  const icon = '<svg width="24" fill="none" stroke="#000"><path d="M0 0"/></svg>';
  const urls = [`data:image/svg+xml;base64,${btoa(icon)}`, `data:image/svg+xml,${encodeURIComponent(icon)}`];
  const png = "data:image/png;base64,AAAA";
  const out = darkSvg(`<svg><style>.a{fill:#000;stroke: white}</style><path style="fill: #000"/><image href="${urls[0]}"/><image href="${urls[1]}"/><image href="${png}"/></svg>`);
  assert.ok(out.startsWith('<svg fill="#ededed">'));
  assert.ok(out.includes(".a{fill:#ededed;stroke: #121212}"));
  assert.ok(out.includes('style="fill: #ededed"'));
  assert.ok(out.includes(png), "imagem que não é SVG fica como está");
  const inner = [...out.matchAll(/data:image\/svg\+xml;charset=utf-8,([^"]+)/g)].map((m) => decodeURIComponent(m[1]));
  assert.equal(inner.length, 2);
  for (const svg of inner) assert.equal(svg, icon.replace("#000", "#ededed"));
  const broken = '<svg fill="none"><image href="data:image/svg+xml;base64,@@@"/></svg>';
  assert.equal(darkSvg(broken), broken);
});

test("sem rodapé a imagem tem o tamanho do desenho mais a margem", () => {
  const plain = image("paper", { footer: null, padding: MARGIN });
  assert.deepEqual([plain.width, plain.height], [296 + 2 * MARGIN, 196 + 2 * MARGIN]);
  assert.doesNotMatch(plain.svg, /<line|@font-face|Arquitetura/);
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

test("escuro: máscara e recorte ficam como estão, senão somem a seta rotulada e a imagem cortada", () => {
  const mask = '<mask id="m"><rect fill="#fff" width="9"/><rect fill="#000"/><g><path stroke="white" style="fill: black"/></g></mask>';
  const clip = '<clipPath id="c"><rect fill="#000"/></clipPath>';
  const out = darkSvg(`<svg><defs>${clip}</defs>${mask}<g mask="url(#m)"><path stroke="#000"/></g><mask/></svg>`);
  assert.ok(out.includes(clip), "recorte");
  assert.ok(out.includes(mask.replace("<mask ", '<mask fill="#000000" ')), "máscara");
  assert.ok(out.includes('<g mask="url(#m)"><path stroke="#ededed"/></g>'), "o que está fora converte");
  assert.ok(out.includes('<mask fill="#000000"/>'));
});

test("escuro: o texto do desenho não muda, mesmo com cara de CSS ou de atributo", () => {
  const text = '.a {color: #fff; fill: black} fill="#000" data:image/svg+xml;base64,AAAA';
  const out = darkSvg(`<svg><!-- fill="#000" --><text fill="#000" aria-label='x fill="#000"'>${text}</text><style><![CDATA[.b{color:#000}]]></style></svg>`);
  assert.ok(out.includes(`>${text}</text>`));
  assert.ok(out.includes('<!-- fill="#000" -->'));
  assert.ok(out.includes(`aria-label='x fill="#000"'`));
  assert.ok(out.includes('<text fill="#ededed"'));
  assert.ok(out.includes("<![CDATA[.b{color:#ededed}]]>"));
});

test("com a janela aberta, tecla, recorte e colagem de fora dela não chegam ao canvas", () => {
  const listening = new Map();
  const root = {
    addEventListener: (type, fn, capture) => listening.set(type, { fn, capture }),
    removeEventListener: (type, fn) => listening.get(type)?.fn === fn && listening.delete(type),
  };
  const inside = {};
  const release = guardOutside(root, { contains: (node) => node === inside });
  assert.deepEqual([...listening.keys()], ["keydown", "cut", "paste"]);
  for (const [type, { fn, capture }] of listening) {
    assert.equal(capture, true, type);
    let stopped = 0;
    const stopPropagation = () => stopped++;
    fn({ target: inside, stopPropagation });
    assert.equal(stopped, 0, `${type} de dentro segue para o campo`);
    fn({ target: {}, stopPropagation }); // o `body`
    assert.equal(stopped, 1, `${type} de fora para aqui`);
  }
  release();
  assert.equal(listening.size, 0);
});
