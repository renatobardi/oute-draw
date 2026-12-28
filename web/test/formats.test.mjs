// draw.io, Visio, PlantUML e o trecho de incorporação (issue #22). `npm test`.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { deflateRawSync, deflateSync } from "node:zlib";

import { unzipSync } from "fflate";

import { applyCode } from "../src/agent/apply.ts";
import { parseCode } from "../src/dsl/index.ts";
import { parsePlantUml } from "../src/dsl/plantuml.ts";
import { embedHtml, embedMarkdown, embedUrl } from "../src/editor/embed.ts";
import { DRAWIO_LIMITS, readDrawio } from "../src/formats/drawio-read.ts";
import { importPage } from "../src/formats/drawio-import.ts";
import { metaOf, resnapshot } from "../src/formats/drawio-scene.ts";
import { writeDrawio } from "../src/formats/drawio-write.ts";
import { readForeign } from "../src/formats/open.ts";
import { writeVsdx } from "../src/formats/vsdx.ts";
import { parseXml } from "../src/formats/xml.ts";

const REFERENCE = readFileSync(new URL("./fixtures/drawio/reference.drawio", import.meta.url), "utf8");
const bytes = (s) => new TextEncoder().encode(s);
const pagesOf = (s) => readDrawio(typeof s === "string" ? bytes(s) : s);
const importOne = async (s) => importPage((await pagesOf(s))[0]);
const byFiles = (files) => Object.fromEntries(files.map((f) => [f.id, f]));

/** A célula sem o que não muda o desenho: a ordem das chaves do estilo. */
const comparable = (c) => ({ ...c, style: c.style.split(";").filter(Boolean).sort().join(";") });
const cellsById = (page) => Object.fromEntries(page.cells.map((c) => [c.id, comparable(c)]));

const main = (imported, id) => imported.elements.find((e) => metaOf(e)?.id === id && metaOf(e).part === "main");
const part = (imported, id, name) => imported.elements.find((e) => metaOf(e)?.id === id && metaOf(e).part === name);
const boundText = (imported, el) => imported.elements.find((e) => e.containerId === el.id);

const roundTrip = async (imported, edit = (e) => e) => {
  const xml = writeDrawio({ elements: imported.elements.map(edit), files: byFiles(imported.files), title: "t" });
  return { xml, page: (await pagesOf(xml))[0] };
};

test("draw.io: formas, textos e setas entram no lugar do arquivo", async () => {
  const d = await importOne(REFERENCE);
  assert.deepEqual(d.warnings, []);
  const geo = (e) => [e.type, e.x, e.y, e.width, e.height];
  // Posições absolutas: o pai (raia em 40,60; grupo em 520,80) é somado.
  assert.deepEqual(geo(main(d, "carrinho")), ["rectangle", 170, 130, 120, 60]);
  assert.deepEqual(geo(main(d, "pago")), ["diamond", 350, 120, 80, 80]);
  assert.deepEqual(geo(main(d, "gateway")), ["ellipse", 520, 80, 140, 80]);
  assert.deepEqual(geo(main(d, "banco")), ["rectangle", 200, 230, 60, 70]);
  assert.equal(boundText(d, main(d, "carrinho")).originalText, "Carrinho\nweb");
  assert.equal(boundText(d, main(d, "banco")).originalText, "Pedidos");
  assert.equal(main(d, "titulo").type, "text");
  assert.equal(main(d, "titulo").originalText ?? main(d, "titulo").text, "Pedido & pagamento");
  assert.equal(part(d, "lane", "label").originalText, "Loja");
  assert.equal(part(d, "cliente", "label").originalText, "Cliente");
  assert.equal(main(d, "gateway").link, "https://example.test/gw");
  assert.equal(main(d, "gateway").strokeStyle, "dashed");
  assert.equal(main(d, "gateway").backgroundColor, "#f8cecc");

  const e1 = main(d, "e1");
  assert.equal(e1.type, "arrow");
  assert.equal(e1.startBinding.elementId, main(d, "cliente").id);
  assert.equal(e1.endBinding.elementId, main(d, "carrinho").id);
  assert.equal(e1.endArrowhead, "triangle");
  // Os pontos do arquivo são o traçado; o rótulo do vértice filho vai para a seta.
  const e3 = main(d, "e3");
  const absolute = e3.points.map(([x, y]) => [e3.x + x, e3.y + y]);
  assert.deepEqual(absolute, [[390, 200], [390, 340], [490, 340], [490, 120], [520, 120]]);
  assert.equal(boundText(d, e3).originalText, "cobra");
  assert.equal(boundText(d, main(d, "e2")).originalText, "fecha");
  assert.deepEqual([main(d, "e4").startArrowhead, main(d, "e4").endArrowhead], ["circle_outline", "arrow"]);
  // Só o grupo do arquivo vira grupo: a raia não prende os filhos.
  assert.deepEqual(main(d, "gateway").groupIds.at(-1), "dio-g-grupo");
  assert.deepEqual(main(d, "carrinho").groupIds, []);
  // Todo elemento é editável e tem id próprio.
  assert.equal(new Set(d.elements.map((e) => e.id)).size, d.elements.length);
  assert.ok(d.elements.every((e) => e.locked === false && !e.isDeleted));
});

test("draw.io: ida e volta preserva o diagrama de referência", async () => {
  const [original] = await pagesOf(REFERENCE);
  const imported = importPage(original);
  const { page } = await roundTrip(imported);
  assert.deepEqual(cellsById(page), cellsById(original));
  assert.equal(page.name, "t");
  // E uma segunda volta não muda mais nada.
  const again = await roundTrip(importPage(page));
  assert.deepEqual(cellsById(again.page), cellsById(original));
});

test("draw.io: o que a pessoa mudou sai mudado, e o resto como entrou", async () => {
  const d = await importOne(REFERENCE);
  const carrinho = main(d, "carrinho");
  const label = boundText(d, carrinho);
  const { page } = await roundTrip(d, (e) => {
    if (e.id === carrinho.id) return { ...e, x: e.x + 15, backgroundColor: "#ffffff", strokeStyle: "dotted", opacity: 50, angle: Math.PI / 2 };
    if (e.id === label.id) return { ...e, originalText: "Novo <nome>\nlinha", text: "Novo <nome>\nlinha" };
    if (metaOf(e)?.id === "e4") return { ...e, endArrowhead: null, startArrowhead: "bar" };
    if (metaOf(e)?.id === "e2" && e.points) return { ...e, points: [[0, 0], [10, 30], e.points.at(-1)] };
    if (metaOf(e)?.id === "gateway") return { ...e, x: e.x + 100 };
    if (metaOf(e)?.id === "solta") return { ...e, isDeleted: true };
    return e;
  });
  const cells = Object.fromEntries(page.cells.map((c) => [c.id, c]));
  assert.equal(cells.carrinho.x, 145);
  assert.equal(cells.carrinho.value, "Novo &lt;nome&gt;<br>linha");
  for (const part of ["fillColor=#ffffff", "dashed=1", "dashPattern=1 4", "opacity=50", "rotation=90", "rounded=1"]) assert.ok(cells.carrinho.style.includes(part), part);
  assert.ok(cells.e4.style.includes("endArrow=none") && cells.e4.style.includes("startArrow=dash"));
  assert.equal(cells.e2.points.length, 1);
  // O grupo acompanha o filho que saiu do lugar.
  assert.deepEqual([cells.grupo.x, cells.grupo.width], [530, 230]);
  assert.equal(cells.gateway.x, 90);
  assert.equal(cells.solta, undefined);
  assert.equal(cells.pago.style, "rhombus;whiteSpace=wrap;html=1;fillColor=#fff2cc;strokeColor=#d6b656;");
});

const rect = (id, x, extra = {}) => ({
  id,
  type: "rectangle",
  x,
  y: 0,
  width: 80,
  height: 40,
  angle: 0,
  strokeColor: "#1c1917",
  backgroundColor: "#ddedff",
  strokeWidth: 2,
  strokeStyle: "solid",
  opacity: 100,
  groupIds: [],
  ...extra,
});
const arrow = (id, from, to) => ({
  ...rect(id, 80, { backgroundColor: "transparent" }),
  type: "arrow",
  y: 20,
  width: 40,
  height: 0,
  points: [[0, 0], [40, 0]],
  startBinding: { elementId: from },
  endBinding: { elementId: to },
  startArrowhead: null,
  endArrowhead: "triangle",
});
const text = (id, value, containerId) => ({ ...rect(id, 10), type: "text", backgroundColor: "transparent", text: value, originalText: value, fontSize: 16, fontFamily: 3, textAlign: "center", containerId });

const PIXEL = "data:image/png;base64,iVBORw0KGgo=";
const drawn = () => [
  rect("a", 0, { boundElements: [] }),
  rect("b", 120, { type: "ellipse", groupIds: ["g1"] }),
  rect("c", 240, { type: "diamond", groupIds: ["g1"] }),
  arrow("s", "a", "b"),
  text("ta", "A & B", "a"),
  text("ts", "liga", "s"),
  text("solto", "Solto", null),
  rect("poli", 0, { type: "line", y: 100, points: [[0, 0], [40, 0], [20, 30], [0, 0]] }),
  rect("risco", 0, { type: "freedraw", y: 200, points: [[0, 0], [5, 5], [10, 0]] }),
  rect("quadro", 0, { type: "frame", name: "Slide 1", y: 300 }),
  rect("img", 400, { type: "image", fileId: "f1" }),
  rect("sumida", 500, { isDeleted: true }),
];
const FILES = { f1: { id: "f1", mimeType: "image/png", dataURL: PIXEL, created: 1 } };

test("draw.io: um desenho feito aqui sai com formas, ligações, nomes e imagem", async () => {
  const xml = writeDrawio({ elements: drawn(), files: FILES, title: "Meu \"desenho\" <1>" });
  const [page] = await pagesOf(xml);
  const cell = (fn) => page.cells.find(fn);
  assert.equal(page.name, 'Meu "desenho" <1>');
  const a = cell((c) => c.value === "A &amp; B");
  assert.ok(a.style.includes("fontFamily=Courier New"));
  const s = cell((c) => c.value === "liga");
  assert.equal(s.source, a.id);
  assert.ok(cell((c) => c.id === s.target).style.includes("ellipse"));
  assert.ok(cell((c) => c.style.includes("rhombus")));
  assert.ok(cell((c) => c.style.includes("mxgraph.basic.polygon")));
  assert.equal(cell((c) => c.value === "Slide 1").vertex, true);
  assert.ok(cell((c) => c.style.includes("image=data:image/png,iVBORw0KGgo=")));
  const group = cell((c) => c.style === "group;" || c.style === "group");
  assert.equal(page.cells.filter((c) => c.parent === group.id).length, 2);
  assert.ok(!page.cells.some((c) => c.x === 500));
  // E volta a entrar.
  const back = importPage(page);
  assert.equal(back.files.length, 1);
  assert.deepEqual(back.warnings, []);
  assert.ok(back.elements.some((e) => e.type === "image") && back.elements.filter((e) => e.type === "arrow").length === 2);
});

test("draw.io: cópia colada ganha id próprio", async () => {
  const d = await importOne(REFERENCE);
  const copy = d.elements.filter((e) => metaOf(e)?.id === "pago").map((e, i) => ({ ...e, id: `copia${i}`, x: e.x + 200, containerId: null }));
  const { page } = await roundTrip({ ...d, elements: [...d.elements, ...copy] });
  const ids = page.cells.map((c) => c.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.equal(page.cells.filter((c) => c.style.startsWith("rhombus")).length, 2);
});

test("resnapshot: o que o motor mediu vira a referência de 'não mudou'", async () => {
  const [original] = await pagesOf(REFERENCE);
  const imported = importPage(original);
  const measured = resnapshot(imported.elements.map((e) => (e.type === "text" && !e.containerId ? { ...e, x: e.x + 3, height: e.height + 2 } : e)));
  const { page } = await roundTrip({ ...imported, elements: measured });
  assert.equal(page.cells.find((c) => c.id === "titulo").height, 30);
});

// ---------------------------------------------------------------- embalagens

const packed = (xml) => deflateRawSync(Buffer.from(encodeURIComponent(xml))).toString("base64");
const model = REFERENCE.slice(REFERENCE.indexOf("<mxGraphModel"), REFERENCE.indexOf("</diagram>"));
const escapeAttr = (s) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/\n/g, "&#10;");

const crc = () => Buffer.alloc(4);
const chunk = (type, body) => {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(body.length, 0);
  head.write(type, 4);
  return Buffer.concat([head, body, crc()]);
};
const png = (...chunks) => new Uint8Array(Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), ...chunks, chunk("IEND", Buffer.alloc(0))]));
const key = (rest) => Buffer.concat([Buffer.from("mxfile\0"), rest]);

test("draw.io: deflate+base64, conteúdo solto, PNG e SVG com o diagrama dão o mesmo resultado", async () => {
  const want = cellsById((await pagesOf(REFERENCE))[0]);
  const file = REFERENCE.replace(model, packed(model));
  const encoded = Buffer.from(encodeURIComponent(file));
  const cases = {
    "diagram compactado": file,
    "conteúdo solto": packed(model),
    "PNG tEXt": png(chunk("IHDR", Buffer.alloc(13)), chunk("tEXt", key(encoded))),
    "PNG zTXt": png(chunk("zTXt", key(Buffer.concat([Buffer.from([0]), deflateSync(encoded)])))),
    "PNG iTXt": png(chunk("iTXt", key(Buffer.concat([Buffer.from([0, 0, 0, 0]), encoded])))),
    "PNG iTXt compactado": png(chunk("iTXt", key(Buffer.concat([Buffer.from([1, 0, 0, 0]), deflateSync(encoded)])))),
    "SVG": `<?xml version="1.0"?>\n<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "x.dtd">\n<svg xmlns="x" content="${escapeAttr(REFERENCE)}"><g/></svg>`,
  };
  for (const [name, input] of Object.entries(cases)) {
    const [page] = await pagesOf(input);
    assert.deepEqual(cellsById(page), want, name);
  }
  // Pelo caminho do importar: o tipo é reconhecido pelo conteúdo.
  for (const [name, input] of Object.entries(cases)) {
    const found = await readForeign(new Blob([input]));
    assert.equal(found?.kind, "drawio", name);
    assert.equal(found.pages[0].elements.length, 30, name);
  }
  assert.equal(await readForeign(new Blob(['{"type":"oute-draw"}'])), null);
  assert.equal(await readForeign(new Blob(["um texto qualquer"])), null);
  assert.equal((await readForeign(new Blob(["' c\n@startuml\nA --> B\n@enduml"]))).kind, "plantuml");
});

const wrapCells = (cells) => `<mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/>${cells}</root></mxGraphModel>`;
const vertex = (id, extra = "", geo = 'x="0" y="0" width="10" height="10"') => `<mxCell id="${id}" vertex="1" parent="1" ${extra}><mxGeometry ${geo} as="geometry"/></mxCell>`;

test("draw.io: arquivo malformado ou hostil é recusado com o motivo", async () => {
  const bomb = deflateRawSync(Buffer.alloc(DRAWIO_LIMITS.inflated + 1, 0x41)).toString("base64");
  const cases = [
    ["XML cortado", REFERENCE.slice(0, 900), /XML/],
    ["etiquetas trocadas", "<mxfile><a></b></mxfile>", /XML/],
    ["duas raízes", "<mxGraphModel/><mxGraphModel/>", /XML/],
    ["DTD e entidades", '<!DOCTYPE x [<!ENTITY a "aaaa"><!ENTITY b "&a;&a;">]><mxfile><diagram>&b;</diagram></mxfile>', /DTD/],
    ["aninhado demais", `<mxfile>${"<a>".repeat(100)}${"</a>".repeat(100)}</mxfile>`, /aninhada/],
    ["atributo sem aspas", "<mxfile a=1></mxfile>", /XML/],
    ["não é draw.io", "<html><body/></html>", /SVG/],
    ["sem páginas", "<mxfile></mxfile>", /nenhuma página/],
    ["páginas demais", `<mxfile>${"<diagram/>".repeat(DRAWIO_LIMITS.pages + 1)}</mxfile>`, /páginas demais/],
    ["células demais", wrapCells(vertex("v").repeat(DRAWIO_LIMITS.cells + 1)), /células demais/],
    ["células repetidas", wrapCells(vertex("v") + vertex("v")), /repetidas/],
    ["ciclo entre pais", wrapCells('<mxCell id="a" vertex="1" parent="b"/><mxCell id="b" vertex="1" parent="a"/>'), /ciclo/],
    ["grupos demais", wrapCells(Array.from({ length: 80 }, (_, i) => `<mxCell id="g${i}" vertex="1" parent="g${i + 1}"/>`).join("")), /aninhados/],
    ["coordenada infinita", wrapCells(vertex("v", "", 'x="1e400"')), /coordenada/],
    ["coordenada absurda", wrapCells(vertex("v", "", 'x="0" width="1e12"')), /coordenada/],
    ["coordenada que não é número", wrapCells(vertex("v", "", 'y="abc"')), /coordenada/],
    ["texto grande demais", wrapCells(vertex("v", `value="${"a".repeat(DRAWIO_LIMITS.label + 1)}"`)), /grande demais/],
    ["bomba de descompressão", `<mxfile><diagram>${bomb}</diagram></mxfile>`, /grande demais/],
    ["conteúdo corrompido", "<mxfile><diagram>bm9wZSBub3BlIG5vcGU=</diagram></mxfile>", /corrompido/],
    ["conteúdo que não é base64", "QUJD****", /não é um arquivo/],
    ["URL mal codificada", deflateRawSync(Buffer.from("%3Cmx%zz")).toString("base64"), /corrompido/],
    ["PNG truncado", png(chunk("tEXt", key(Buffer.from("x")))).slice(0, 20), /truncado/],
    ["PNG sem diagrama", png(chunk("tEXt", Buffer.from("autor\0eu"))), /não traz/],
    ["PNG com zTXt quebrado", png(chunk("zTXt", key(Buffer.from([0, 1, 2, 3])))), /inválido/],
    ["PNG com iTXt quebrado", png(chunk("iTXt", key(Buffer.from([0, 0])))), /inválido/],
    ["SVG sem diagrama", "<svg></svg>", /não traz/],
    ["arquivo grande demais", new Uint8Array(DRAWIO_LIMITS.bytes + 1), /grande demais/],
  ];
  for (const [name, input, message] of cases) await assert.rejects(pagesOf(input), message, name);
  await assert.rejects(readForeign(new Blob([new Uint8Array(DRAWIO_LIMITS.bytes + 1).fill(0x41)])), /grande demais/);
});

test("draw.io: o teto de 64 grupos aninhados vale em qualquer ordem", async () => {
  // `n` células em cadeia: g0 é filha de g1, que é filha de g2…
  const chain = (n) => Array.from({ length: n }, (_, i) => `<mxCell id="g${i}" vertex="1" parent="g${i + 1}"/>`);
  // Começa do meio da cadeia: parte da altura já está contada quando o resto chega.
  const middle = (cells) => [...cells.slice(30), ...cells.slice(0, 30)];
  const orders = [
    ["filho antes do pai", (c) => c],
    ["pai antes do filho", (c) => c.toReversed()],
    ["do meio", middle],
  ];
  for (const [name, order] of orders) {
    await assert.rejects(pagesOf(wrapCells(order(chain(65)).join(""))), /aninhados/, name);
    assert.equal((await pagesOf(wrapCells(order(chain(64)).join(""))))[0].cells.length, 66, name); // com as células 0 e 1
  }
});

test("draw.io: o que não dá para levar entra avisado, sem buscar nada fora", async () => {
  const d = await importOne(
    wrapCells(
      vertex("fora", 'style="shape=image;image=https://example.test/x.png;"') +
        vertex("forma", 'style="shape=mxgraph.aws4.lambda;" value="F" link="x"') +
        vertex("oculta", 'visible="0"') +
        vertex("vazia", 'style="text;html=1;"') +
        '<UserObject label="js" link="javascript:alert(1)" id="js"><mxCell vertex="1" parent="1"><mxGeometry width="5" height="5" as="geometry"/></mxCell></UserObject>' +
        '<mxCell id="perdida" edge="1" parent="1" source="nao-existe"><mxGeometry relative="1" as="geometry"/></mxCell>',
    ),
  );
  assert.equal(d.files.length, 0);
  assert.equal(d.warnings.length, 3);
  assert.equal(main(d, "fora").type, "rectangle");
  assert.equal(main(d, "forma").type, "rectangle");
  assert.equal(main(d, "oculta"), undefined);
  assert.equal(main(d, "js").link, null);
  assert.equal(main(d, "vazia").strokeColor, "transparent");
  assert.equal(main(d, "perdida").startBinding, null);
});

test("draw.io: raias deitadas, contêiner, porta relativa, cores do tema e ligação reta", async () => {
  const d = await importOne(
    wrapCells(
      vertex("raia", 'value="R" style="swimlane;horizontal=0;startSize=30;"', 'x="0" y="0" width="300" height="100"') +
        vertex("cor", 'style="fillColor=light-dark(#ff0000,#00ff00);strokeColor=default;"', 'x="400" y="0" width="100" height="100"') +
        '<mxCell id="porta" vertex="1" parent="cor" style="ellipse;"><mxGeometry x="1" y="0.5" width="10" height="10" relative="1" as="geometry"><mxPoint x="-5" y="-5" as="offset"/></mxGeometry></mxCell>' +
        vertex("alvo", 'style="ellipse;"', 'x="700" y="300" width="100" height="100"') +
        '<mxCell id="reta" edge="1" parent="1" source="cor" target="alvo"><mxGeometry relative="1" as="geometry"/></mxCell>' +
        '<mxCell id="reto" edge="1" parent="1" source="cor" target="alvo" style="edgeStyle=orthogonalEdgeStyle;"><mxGeometry relative="1" as="geometry"/></mxCell>',
    ),
  );
  assert.equal(part(d, "raia", "label").angle, -Math.PI / 2);
  assert.equal(main(d, "cor").backgroundColor, "#ff0000");
  assert.deepEqual([main(d, "porta").x, main(d, "porta").y], [495, 45]);
  const [straight, square] = [main(d, "reta"), main(d, "reto")];
  assert.equal(straight.points.length, 2);
  assert.equal(square.points.length, 4);
  for (let i = 1; i < square.points.length; i++) assert.ok(square.points[i][0] === square.points[i - 1][0] || square.points[i][1] === square.points[i - 1][1]);
  const [original] = await pagesOf(wrapCells(vertex("cor") + '<mxCell id="porta" vertex="1" parent="cor"><mxGeometry x="1" y="0.5" width="10" height="10" relative="1" as="geometry"/></mxCell>'));
  const { page } = await roundTrip(importPage(original));
  assert.equal(page.cells.find((c) => c.id === "porta").relative, true);
});

test("draw.io: nome com %campo% mostra o valor e volta como era; raia e cilindro ficam legíveis", async () => {
  const d = await importOne(
    wrapCells(
      '<object id="c4" label="%c4Name% [%c4Type%] %nada%" placeholders="1" c4Name="Loja" c4Type="Sistema"><mxCell vertex="1" parent="1"><mxGeometry width="200" height="80" as="geometry"/></mxCell></object>' +
        vertex("cil", 'value="Base" style="shape=cylinder3;"', 'x="0" y="200" width="60" height="70"') +
        vertex("raia", 'value="R" style="swimlane;fillColor=#dae8fc;startSize=30;"', 'x="300" y="0" width="200" height="100"'),
    ),
  );
  assert.equal(boundText(d, main(d, "c4")).originalText, "Loja [Sistema] %nada%");
  const { page } = await roundTrip(d);
  assert.equal(page.cells.find((c) => c.id === "c4").value, "%c4Name% [%c4Type%] %nada%");
  // O contorno vem antes da caixa que leva o nome, para o nome ficar por cima.
  const order = d.elements.filter((e) => metaOf(e)?.id === "cil").map((e) => metaOf(e).part);
  assert.deepEqual(order, ["deco", "deco", "main", "label"]);
  const band = part(d, "raia", "deco");
  assert.deepEqual([band.backgroundColor, band.width, band.height], ["#dae8fc", 200, 30]);
  assert.equal(main(d, "raia").backgroundColor, "transparent");
});

test("XML: entidades, CDATA, comentários e instruções", () => {
  const root = parseXml('<?xml version="1.0"?><!-- c --><a t="&lt;&amp;&#65;&#x42;&nada;" u=\'1\'><![CDATA[<x>]]> &quot;</a>');
  assert.equal(root.attrs.t, "<&AB&nada;");
  assert.equal(root.text, '<x> "');
});

// ---------------------------------------------------------------- Visio

const unpack = (data) => Object.fromEntries(Object.entries(unzipSync(data)).map(([k, v]) => [k, k.startsWith("visio/media/") ? v : new TextDecoder().decode(v)]));
const all = (node, name) => [...(node.name === name ? [node] : []), ...node.children.flatMap((c) => all(c, name))];

test("Visio: pacote bem formado, com formas, textos, setas presas e imagem", () => {
  const parts = unpack(writeVsdx({ elements: drawn(), files: FILES, title: "Meu desenho & cia" }));
  for (const name of ["[Content_Types].xml", "_rels/.rels", "visio/document.xml", "visio/pages/pages.xml", "visio/pages/page1.xml", "visio/pages/_rels/page1.xml.rels", "visio/media/image1.png"]) assert.ok(parts[name], name);
  // Todo XML abre.
  for (const [name, xml] of Object.entries(parts)) if (typeof xml === "string") assert.ok(parseXml(xml), name);
  const page = parseXml(parts["visio/pages/page1.xml"]);
  const shapes = all(page, "Shape");
  assert.equal(shapes.length, 9);
  const cells = (s) => Object.fromEntries(s.children.filter((c) => c.name === "Cell").map((c) => [c.attrs.N, c.attrs.V]));
  const first = cells(shapes[0]);
  assert.equal(Number(first.Width), Number((80 / 96).toFixed(6)));
  assert.equal(first.FillForegnd, "#ddedff");
  assert.ok(all(page, "Text").map((t) => t.text).includes("A & B"));
  assert.equal(all(page, "Connect").length, 2);
  assert.equal(all(page, "ForeignData").length, 1);
  const link = shapes.find((s) => cells(s).EndArrow === "4");
  assert.ok(Number(cells(link).EndX) > Number(cells(link).BeginX));
});

test("forma do nó (#383): draw.io e Visio mostram o losango e a elipse, e a caixa continua caixa", async () => {
  const out = await applyCode('inicio "Início" [forma: terminal]\nok "Aprovado?" [forma: decisao]\nseguir "Seguir"\ninicio > ok\nok > seguir : sim\n', []);
  assert.equal(out.ok, true);
  const tiles = Object.fromEntries(out.elements.filter((e) => /^dsl-n-[a-z]+$/.test(e.id)).map((e) => [e.id, e]));
  assert.deepEqual(Object.values(tiles).map((e) => e.type), ["ellipse", "diamond", "rectangle"]);

  const page = (await pagesOf(writeDrawio({ elements: out.elements, files: byFiles(out.files), title: "t" })))[0];
  const styles = (page.cells.filter((c) => c.vertex).map((c) => c.style.split(";")));
  const [rhombus, ellipse] = ["rhombus", "ellipse"].map((word) => styles.filter((st) => st.includes(word)).length);
  assert.deepEqual([rhombus, ellipse], [1, 1], "um losango e uma elipse no draw.io");
  const geometry = (word) => page.cells.find((c) => c.style.split(";").includes(word));
  // Cada um na caixa que o layout reservou.
  assert.deepEqual([geometry("rhombus").width, geometry("rhombus").height], [tiles["dsl-n-ok"].width, tiles["dsl-n-ok"].height]);
  assert.deepEqual([geometry("ellipse").width, geometry("ellipse").height], [tiles["dsl-n-inicio"].width, tiles["dsl-n-inicio"].height]);
  // A caixa (rounded) não ganhou forma.
  const box = page.cells.find((c) => c.vertex && c.value === "" && c.width === tiles["dsl-n-seguir"].width && c.height === tiles["dsl-n-seguir"].height);
  assert.ok(box && !box.style.includes("rhombus") && !box.style.includes("ellipse"));

  // Visio: cada forma tem as linhas do próprio desenho; a elipse é uma `Ellipse`, o losango sai do meio de cada
  // lado (RelMoveTo em 0,5 × 0) e a caixa dos cantos (RelMoveTo em 0 × 0).
  const visio = all(parseXml(unpack(writeVsdx({ elements: out.elements, files: byFiles(out.files), title: "t" }))["visio/pages/page1.xml"]), "Shape");
  const kinds = visio.map((shape) => {
    const rows = all(shape, "Row");
    if (rows.some((r) => r.attrs.T === "Ellipse")) return "elipse";
    const start = rows.find((r) => r.attrs.T === "RelMoveTo");
    if (!start) return "outro";
    const at = Object.fromEntries(start.children.filter((c) => c.name === "Cell").map((c) => [c.attrs.N, c.attrs.V]));
    return at.X === "0.5" && at.Y === "0" ? "losango" : "caixa";
  });
  assert.equal(kinds.filter((k) => k === "elipse").length, 1, kinds.join());
  assert.equal(kinds.filter((k) => k === "losango").length, 1, kinds.join());
  // O nó sem forma, o nome dos nós e a etiqueta "sim" seguem caixas.
  assert.ok(kinds.filter((k) => k === "caixa").length >= 1, kinds.join());
});

test("Visio: desenho vazio e imagem que o Visio não lê", () => {
  assert.ok(unpack(writeVsdx({ elements: [], title: "" }))["visio/pages/page1.xml"]);
  const parts = unpack(writeVsdx({ elements: [rect("i", 0, { type: "image", fileId: "f" })], files: { f: { id: "f", mimeType: "image/webp", dataURL: "data:image/webp;base64,AAAA" } }, title: "x" }));
  assert.equal(all(parseXml(parts["visio/pages/page1.xml"]), "Shape").length, 0);
});

// ---------------------------------------------------------------- PlantUML

test("PlantUML: componentes, grupos e ligações viram o diagrama do Draw", () => {
  const source = `@startuml
' comentário
left to right direction
skinparam shadowing false
actor "Cliente" as C
package "Loja" {
  [Carrinho web] as web
  database Pedidos
  component api as "API de pedidos"
}
C --> web : compra
web ..> api
Pedidos <-- api : grava
web -[#red]-> (Pagar)
class Pedido {
  id
}
Pedido "1" *-- "*" Item
/' bloco
'/
@enduml`;
  const { diagram, errors, warnings, converted } = parseCode(source);
  assert.deepEqual(errors, []);
  assert.equal(converted, true);
  assert.equal(warnings.length, 1);
  assert.equal(diagram.style.direction, "right");
  assert.deepEqual(diagram.groups.map((g) => g.name), ["Loja"]);
  const label = (id) => diagram.nodes.find((n) => n.id === id).label;
  assert.deepEqual(diagram.edges.map((e) => [label(e.from), label(e.to), e.async, e.label]), [
    ["Cliente", "Carrinho web", false, "compra"],
    ["Carrinho web", "API de pedidos", true, undefined],
    ["API de pedidos", "Pedidos", false, "grava"],
    ["Carrinho web", "Pagar", false, undefined],
    ["Pedido", "Item", false, undefined],
  ]);
  const node = (name) => diagram.nodes.find((n) => n.label === name);
  assert.deepEqual([node("Cliente").icon, node("Pedidos").icon, node("Pedidos").role, node("Pedidos").group], ["user", "database", "dados", "g1"]);
  assert.equal(node("Pedido").group, null);
});

test("PlantUML: pela API de agentes sai o desenho, e o código guardado é o do Draw", async () => {
  const out = await applyCode("@startuml\n[API] --> [Banco] : SQL\n@enduml", []);
  assert.equal(out.ok, true);
  assert.equal(out.elements.filter((e) => e.type === "arrow").length, 1);
  assert.ok(!out.code.includes("@startuml") && out.code.includes("API > Banco"));
  // Um participante sem mensagem é um diagrama de sequência válido; o que não se lê continua recusado.
  assert.equal((await applyCode("@startuml\nparticipant A\n@enduml", [])).ok, true);
  const bad = await applyCode("@startuml\nparticipant A\n??? x\n@enduml", []);
  assert.equal(bad.ok, false);
});

test("PlantUML: o que não entra diz por quê", () => {
  const first = (body) => parsePlantUml(`@startuml\n${body}\n@enduml`).errors[0]?.message ?? "";
  assert.match(first("participant A\nA -> B"), /componentes/);
  assert.match(first("start\n:passo;\nstop"), /componentes/);
  assert.match(first("??? algo"), /não reconhecido/);
  assert.match(first("package x {\n[a]"), /grupo/);
  assert.match(first("}"), /sem grupo/);
  assert.match(first("A -->"), /destino/);
  assert.match(first("component"), /nome/);
  assert.match(first(""), /nenhum elemento/);
  assert.match(first(Array.from({ length: 12 }, (_, i) => `package p${i} {`).join("\n")), /aninhados/);
  assert.match(first(Array.from({ length: 301 }, (_, i) => `[n${i}]`).join("\n")), /Nós demais/);
  assert.match(first(Array.from({ length: 601 }, () => "a --> b").join("\n")), /Conexões demais/);
  assert.match(first("x".repeat(30_000)), /grande demais/);
  const started = Date.now();
  parsePlantUml(`@startuml\nA ${"-".repeat(5000)} B\n${"[".repeat(5000)}\n@enduml`);
  assert.ok(Date.now() - started < 2000);
});

// ---------------------------------------------------------------- incorporação

test("incorporar: Markdown e HTML apontam para a imagem, com o título escapado", () => {
  const url = embedUrl("https://draw.example", "TOKEN");
  // Com o fluxo animado (#385), quem pede menos movimento recebe a imagem parada.
  const moving = embedUrl("https://draw.example", "TOKEN", true);
  assert.equal(moving, `${url}?animated=1`);
  assert.equal(embedHtml('A "b"', moving, url), `<picture><source media="(prefers-reduced-motion: reduce)" srcset="${url}"><img src="${moving}" alt="A &quot;b&quot;" style="max-width:100%"></picture>`);
  assert.equal(url, "https://draw.example/api/public/s/TOKEN/embed.svg");
  assert.equal(embedMarkdown("A [b]\nc", url), `![A \\[b\\] c](${url})`);
  assert.equal(embedHtml('"><script>', url), `<img src="${url}" alt="&quot;&gt;&lt;script&gt;" style="max-width:100%">`);
});

test("draw.io: palavra mais larga que a caixa não é partida, e a caixa do arquivo se mantém", async () => {
  const xml = `<mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/><mxCell id="t" value="Legend" style="text;html=1;whiteSpace=wrap;align=center;" vertex="1" parent="1"><mxGeometry x="100" y="10" width="40" height="20" as="geometry"/></mxCell></root></mxGraphModel>`;
  const imported = await importOne(xml);
  const text = main(imported, "t");
  assert.equal(text.text, "Legend");
  assert.ok(text.width > 40, `largura ${text.width}`);
  assert.equal(text.x + text.width / 2, 120);
  const [page] = await pagesOf(writeDrawio({ elements: imported.elements, files: {}, title: "t" }));
  const cell = page.cells.find((c) => c.id === "t");
  assert.deepEqual([cell.x, cell.y, cell.width, cell.height], [100, 10, 40, 20]);
});
