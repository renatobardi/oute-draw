// A borda do slide na exportação (issue #74): o recorte vale no arquivo como no canvas.
import assert from "node:assert/strict";
import { test } from "node:test";

import { clipFramesFor, FRAME_NAME_HEIGHT, pickElements, viewBoxFor, visibleBox } from "../src/editor/exportImage.ts";
import { plainClipPaths } from "../src/engine/clip.ts";

const SVG_NS = "urn:svg"; // o código lê o namespace da própria raiz

/** Um nó que guarda o atributo por namespace, como o DOM. */
const node = (attributes, absent = null) => {
  const map = new Map(attributes.map(([ns, name, value]) => [`${ns} ${name}`, value]));
  return {
    map,
    getAttribute: (name) => map.get(`null ${name}`) ?? null,
    getAttributeNS: (ns, name) => map.get(`${ns} ${name}`) ?? absent,
    removeAttributeNS: (ns, name) => void map.delete(`${ns} ${name}`),
    setAttribute: (name, value) => void map.set(`null ${name}`, value),
  };
};

test("o clip-path perde o namespace, e o resto do SVG fica como está", () => {
  const clipped = node([[SVG_NS, "clip-path", "url(#slide)"]]);
  const plain = node([["null", "clip-path", "url(#mask)"]]);
  const other = node([], "");
  const svg = { namespaceURI: SVG_NS, querySelectorAll: (selector) => (selector === "*" ? [clipped, plain, other] : []) };

  assert.equal(plainClipPaths(svg, ["slide"], []), svg);
  assert.deepEqual([...clipped.map], [["null clip-path", "url(#slide)"]]);
  assert.deepEqual([...plain.map], [["null clip-path", "url(#mask)"]]);
  assert.deepEqual([...other.map], []);
});

// O que o motor monta para uma imagem com cantos: o `<g>` com o recorte, o `<clipPath>` com o
// retângulo em 0,0 e, se a imagem está cortada, a máscara do corte, que começa em (cropX, cropY).
const tag = (attributes, child = null, namespaced = []) => {
  const map = new Map([...Object.entries(attributes).map(([name, value]) => [`null ${name}`, value]), ...namespaced]);
  return {
    map,
    firstElementChild: child,
    getAttribute: (name) => map.get(`null ${name}`) ?? null,
    getAttributeNS: (ns, name) => map.get(`${ns} ${name}`) ?? null,
    removeAttributeNS: (ns, name) => void map.delete(`${ns} ${name}`),
    setAttribute: (name, value) => void map.set(`null ${name}`, value),
  };
};
const image = (id, crop) => {
  const g = tag({}, null, [[`${SVG_NS} clip-path`, `url(#image-clipPath-${id})`]]);
  const rect = tag({ width: "200", height: "100", rx: "25", ry: "25" });
  const nodes = [g, tag({ id: `image-clipPath-${id}` }, rect), rect];
  if (crop) {
    const window = tag({ x: crop[0], y: crop[1], width: "200", height: "100" });
    nodes.push(tag({ id: `mask-image-crop-${id}` }, window), window);
  }
  return { g, rect, nodes };
};
const plain = (nodes, frames, images) => plainClipPaths({ namespaceURI: SVG_NS, querySelectorAll: () => nodes }, frames, images);

test("os cantos de uma imagem inteira valem no arquivo, com o retângulo onde veio", () => {
  const photo = image("foto");
  plain(photo.nodes, [], ["foto"]);

  assert.deepEqual([...photo.g.map], [["null clip-path", "url(#image-clipPath-foto)"]]);
  assert.equal(photo.rect.getAttribute("x"), null);
  assert.equal(photo.rect.getAttribute("y"), null);
});

test("numa imagem cortada o retângulo dos cantos vai para a janela do corte", () => {
  const photo = image("foto", ["320.5", "140"]);
  plain(photo.nodes, [], ["foto"]);

  assert.deepEqual([...photo.g.map], [["null clip-path", "url(#image-clipPath-foto)"]]);
  assert.equal(photo.rect.getAttribute("x"), "320.5");
  assert.equal(photo.rect.getAttribute("y"), "140");
  assert.equal(photo.rect.getAttribute("rx"), "25");
});

test("cada imagem cortada recebe o deslocamento do próprio corte", () => {
  const a = image("a", ["10", "20"]);
  const b = image("b", ["30", "40"]);
  const c = image("c");
  plain([...a.nodes, ...b.nodes, ...c.nodes], [], ["a", "b", "c"]);

  assert.deepEqual([a.rect, b.rect, c.rect].map((r) => [r.getAttribute("x"), r.getAttribute("y")]), [["10", "20"], ["30", "40"], [null, null]]);
});

test("um recorte que não é de slide nem de imagem da cena fica como veio", () => {
  const stray = tag({}, null, [[`${SVG_NS} clip-path`, "url(#image-clipPath-outra)"]]);
  plain([stray], ["slide"], ["foto"]);

  assert.deepEqual([...stray.map], [[`${SVG_NS} clip-path`, "url(#image-clipPath-outra)"]]);
});

test("sem o clipPath da imagem no SVG, o atributo fica como veio", () => {
  const photo = image("foto", ["10", "20"]);
  plain([photo.g], [], ["foto"]);

  assert.deepEqual([...photo.g.map], [[`${SVG_NS} clip-path`, "url(#image-clipPath-foto)"]]);
});

const el = (id, x, y, width, height, over = {}) => ({ id, type: "ellipse", isDeleted: false, frameId: null, x, y, width, height, ...over });
const slide = (id, x, y, width, height) => el(id, x, y, width, height, { type: "frame" });
const boundsOf = (e) => [e.x, e.y, e.x + e.width, e.y + e.height];

const scene = [
  slide("s1", 0, 0, 400, 300),
  el("out", 350, 100, 100, 80, { frameId: "s1" }),
  el("loose", 500, 10, 50, 50),
  slide("s2", 0, 400, 400, 300),
  el("gone", 900, 900, 10, 10, { frameId: "s1" }),
];
const selection = (...ids) => pickElements(scene, { kind: "selection", ids });

test("a seleção sem o slide leva o slide só para recortar", () => {
  assert.deepEqual(clipFramesFor(scene, selection("out", "loose")).map((f) => f.id), ["s1"]);
  // Com o slide selecionado, ou sem nada de slide, não há o que emprestar.
  assert.deepEqual(clipFramesFor(scene, selection("s1")), []);
  assert.deepEqual(clipFramesFor(scene, selection("loose")), []);
  // Slide apagado não recorta.
  const deleted = scene.map((e) => (e.id === "s1" ? { ...e, isDeleted: true } : e));
  assert.deepEqual(clipFramesFor(deleted, selection("out")), []);
});

test("a caixa da seleção para na borda do slide", () => {
  const picked = selection("out", "loose");
  assert.deepEqual(visibleBox(picked, clipFramesFor(scene, picked), boundsOf, 0), [350, 10, 550, 180]);
  const only = selection("out");
  assert.deepEqual(visibleBox(only, clipFramesFor(scene, only), boundsOf, 0), [350, 100, 400, 180]);
});

test("o que está todo fora do slide não conta, e sem nada visível não há caixa", () => {
  const mixed = selection("gone", "loose");
  assert.deepEqual(visibleBox(mixed, clipFramesFor(scene, mixed), boundsOf, 0), [500, 10, 550, 60]);
  const gone = selection("gone");
  assert.equal(visibleBox(gone, clipFramesFor(scene, gone), boundsOf, 0), null);
});

test("um slide selecionado entra com o nome acima dele", () => {
  const picked = selection("s2", "out");
  assert.deepEqual(visibleBox(picked, clipFramesFor(scene, picked), boundsOf, FRAME_NAME_HEIGHT), [0, 100, 400, 700]);
  const alone = selection("s2");
  assert.deepEqual(visibleBox(alone, [], boundsOf, FRAME_NAME_HEIGHT), [0, 400 - FRAME_NAME_HEIGHT, 400, 700]);
});

test("o viewBox segue o deslocamento do recorte do motor, com a margem", () => {
  // O motor pôs o slide s1 (0, 0) em (48, 69) no SVG.
  assert.deepEqual(viewBoxFor([350, 100, 400, 180], "translate(48 69) rotate(0 200 150)", scene[0], 48), {
    x: 350,
    y: 121,
    width: 146,
    height: 176,
  });
  assert.equal(viewBoxFor([0, 0, 1, 1], "", scene[0], 48), null);
});

// Copiar como imagem (issue #101): a seleção sem o slide entra na área "selection", a que recorta.
test("copiar leva a seleção, ou o desenho inteiro sem seleção", async () => {
  const { copyArea } = await import("../src/editor/exportImage.ts");
  assert.deepEqual(copyArea(["elipse"]), { kind: "selection", ids: ["elipse"] });
  assert.deepEqual(copyArea([]), { kind: "board" });
});

test("a elipse selecionada, sem o slide, copia só até a borda dele", () => {
  const frame = { id: "slide", type: "frame", isDeleted: false, x: 0, y: 0, width: 100, height: 100 };
  const ellipse = { id: "elipse", type: "ellipse", isDeleted: false, frameId: "slide", x: 50, y: 20, width: 100, height: 60 };
  const scene = [frame, ellipse];
  const picked = pickElements(scene, { kind: "selection", ids: ["elipse"] });
  const clip = clipFramesFor(scene, picked);
  assert.deepEqual(clip.map((f) => f.id), ["slide"]);
  assert.deepEqual(visibleBox(picked, clip, (e) => [e.x, e.y, e.x + e.width, e.y + e.height], 0), [50, 20, 100, 80]);
});
