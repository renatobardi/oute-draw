// Testes do adaptador `.draw` contra os arquivos reais que o Go também lê. `npm test`.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { LIMITS, checkSize, readDrawing, toDrawDocument, toSceneElement, toModel } from "../src/engine/draw.ts";

const fixture = (name) => readFileSync(new URL(`../../internal/scene/testdata/${name}`, import.meta.url), "utf8");

for (const name of ["shapes", "connectors"]) {
  test(`${name}: ida e volta preserva o desenho`, () => {
    const original = JSON.parse(fixture(`${name}.excalidraw`));
    const golden = JSON.parse(fixture(`${name}.draw`));
    const draw = toDrawDocument(original, golden.slides);
    assert.deepEqual(draw, golden);
    const { scene, slides } = readDrawing(JSON.stringify(draw));
    for (const key of ["elements", "files", "appState"]) assert.deepEqual(scene[key], original[key], key);
    assert.deepEqual(slides, golden.slides ?? []);
    // um .excalidraw passa como está
    assert.deepEqual(readDrawing(fixture(`${name}.excalidraw`)).scene, original);
  });
}

test("valores incomuns voltam iguais", () => {
  for (const el of [
    { id: "a", type: "frame", frameId: null, customData: {} },
    { id: "a", type: "text", customData: null },
    { id: "a", type: "rectangle", customData: { role: "dados", other: 1 } },
    { id: "a", type: "rectangle", customData: { role: 5 }, kind: "x", ext: { z: 1 } },
    { id: "a", type: "slide" },
    { id: "a", type: 7 },
    { id: "a" },
  ]) {
    assert.deepEqual(toSceneElement(toModel(el)), el);
  }
  assert.deepEqual(toSceneElement({ kind: "rectangle", role: "dados" }), { type: "rectangle", customData: { role: "dados" } });
});

test("sem appState, sem imagens e ordem com id que não é slide", () => {
  const draw = toDrawDocument({ elements: [{ id: "f", type: "frame" }] }, ["outro", "f"]);
  assert.deepEqual(draw.slides, ["f"]);
  assert.equal(draw.elements[0].slideIndex, 0);
  assert.deepEqual(draw.files, {});
  assert.ok(!("appState" in draw));
  const read = readDrawing(JSON.stringify({ type: "oute-draw", version: 1, elements: draw.elements, slides: [3, "x", "f"] }));
  assert.deepEqual(read.slides, ["f"]);
  assert.deepEqual(read.scene.appState, {});
});

const el = { id: "a", kind: "rectangle" };
const doc = (over) => JSON.stringify({ type: "oute-draw", version: 1, elements: [el], files: {}, ...over });
const png = { mimeType: "image/png", dataURL: "data:image/png;base64,aGk=" };

test("arquivo malformado é recusado", () => {
  const cases = {
    "vazio": ["", /corrompido/],
    "cortado": [doc({}).slice(0, 20), /corrompido/],
    "lista": ["[1]", /não tem um desenho/],
    "gzip": ["\u001f\ufffd\b", /texto/],
    "zip": ["PK\u0003\u0004x", /texto/],
    "png": ["\ufffdPNG", /texto/],
    "fundo demais": ["[".repeat(LIMITS.depth + 1), /aninhada/],
    "outro tipo": [doc({ type: "excalidrawlib" }), /não tem um desenho/],
    "versão nova": [doc({ version: 2 }), /versão/],
    "sem elementos": [doc({ elements: undefined }), /não tem um desenho/],
    "elementos demais": [doc({ elements: Array(LIMITS.elements + 1).fill(0) }), /demais/],
    "elemento solto": [doc({ elements: [3] }), /elemento inválido/],
    "sem id": [doc({ elements: [{ kind: "rectangle" }] }), /elemento inválido/],
    "sem kind": [doc({ elements: [{ id: "a" }] }), /elemento inválido/],
    "excalidraw sem type": [JSON.stringify({ type: "excalidraw", elements: [{ id: "a" }] }), /elemento inválido/],
    "id repetido": [doc({ elements: [el, el] }), /repetido/],
    "files não é objeto": [doc({ files: [] }), /imagens inválida/],
    "imagens demais": [doc({ files: Object.fromEntries(Array.from({ length: LIMITS.files + 1 }, (_, i) => [`f${i}`, png])) }), /demais/],
    "id de imagem ruim": [doc({ files: { "../x": png } }), /imagem inválida/],
    "tipo ruim": [doc({ files: { f: { ...png, mimeType: "text/html" } } }), /não aceito/],
    "não é data url": [doc({ files: { f: { ...png, dataURL: "javascript:alert(1)" } } }), /imagem inválida/],
    "imagem grande": [doc({ files: { f: { ...png, dataURL: png.dataURL + "A".repeat(LIMITS.dataURL) } } }), /grande demais/],
  };
  for (const [name, [text, why]] of Object.entries(cases)) assert.throws(() => readDrawing(text), why, name);
  assert.throws(() => checkSize(LIMITS.bytes + 1), /grande demais/);
  // colchetes dentro de um texto não contam como aninhamento; files nulo é aceito
  readDrawing(doc({ elements: [{ ...el, text: { value: `"\\${"[".repeat(200)}` } }], files: null }));
});
