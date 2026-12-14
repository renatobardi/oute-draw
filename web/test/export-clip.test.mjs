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

  assert.equal(plainClipPaths(svg, ["slide"]), svg);
  assert.deepEqual([...clipped.map], [["null clip-path", "url(#slide)"]]);
  assert.deepEqual([...plain.map], [["null clip-path", "url(#mask)"]]);
  assert.deepEqual([...other.map], []);
});

test("o recorte dos cantos de uma imagem fica como veio: convertido, apagaria a imagem cortada", () => {
  const rounded = node([[SVG_NS, "clip-path", "url(#image-clipPath-foto)"]]);
  const inSlide = node([[SVG_NS, "clip-path", "url(#slide)"]]);
  plainClipPaths({ namespaceURI: SVG_NS, querySelectorAll: () => [rounded, inSlide] }, ["slide"]);

  assert.deepEqual([...rounded.map], [[`${SVG_NS} clip-path`, "url(#image-clipPath-foto)"]]);
  assert.deepEqual([...inSlide.map], [["null clip-path", "url(#slide)"]]);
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
