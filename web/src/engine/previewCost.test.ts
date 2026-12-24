import assert from "node:assert/strict";
import { test } from "node:test";

import { previewIsCheap } from "./previewCost.ts";

const box = (o: object = {}) => ({ type: "rectangle", width: 120, height: 60, strokeWidth: 2, fillStyle: "solid", backgroundColor: "#a5d8ff", ...o });
const many = (n: number, o?: object) => Array.from({ length: n }, () => box(o));
const svg = (body: string) => `data:image/svg+xml;base64,${btoa(`<svg xmlns="http://www.w3.org/2000/svg">${body}</svg>`)}`;

test("um desenho comum tem miniatura na importação", () => {
  assert.ok(previewIsCheap(many(300, { fillStyle: "hachure" }), { a: { dataURL: svg('<rect width="9" height="9"/>') } }));
  assert.ok(previewIsCheap([]));
});

test("um arquivo que travaria a aba não é pintado na importação", () => {
  const points = Array.from({ length: 1000 }, () => [0, 0]);
  const hostile: Record<string, unknown[]> = {
    "muitas formas": many(50_000),
    "muitos pontos": Array.from({ length: 400 }, () => ({ type: "freedraw", points })),
    "um texto enorme": [{ type: "text", text: "a".repeat(5_000_000) }],
    "hachura em formas enormes": many(2000, { width: 5000, height: 5000, strokeWidth: 0.5, fillStyle: "cross-hatch" }),
    "uma forma só, sem fim": [box({ width: 1e9, fillStyle: "hachure" })],
    "largura negativa": [box({ width: -1e9, fillStyle: "hachure" })],
    "traço zero": [box({ width: 1e6, strokeWidth: 0, fillStyle: "hachure" })],
    "preenchimento sem nome": [box({ width: 1e9, fillStyle: undefined })],
  };
  for (const [name, elements] of Object.entries(hostile)) assert.equal(previewIsCheap(elements), false, name);
});

test("imagem pesada não é pintada na importação", () => {
  const hostile: Record<string, string> = {
    filtro: svg('<filter id="f"/>'),
    repetição: svg('<use href="#a"/>'),
    prefixo: svg('<s:use href="#a"/>'),
    "sem base64": `data:image/svg+xml,${encodeURIComponent("<svg><pattern/></svg>")}`,
    "grande demais": svg("<g/>".repeat(100_000)),
    ilegível: "data:image/svg+xml;base64,***",
    "foto enorme": `data:image/png;base64,${"A".repeat(9 * 1024 * 1024)}`,
  };
  for (const [name, dataURL] of Object.entries(hostile)) assert.equal(previewIsCheap(many(1), { a: { dataURL } }), false, name);
});

test("lixo no lugar de elemento não derruba a conta, e ela é rápida no maior arquivo aceito", () => {
  assert.ok(previewIsCheap([null, 3, "x", { points: "x", width: "9", strokeWidth: Number.NaN }]));
  const start = performance.now();
  previewIsCheap(Array.from({ length: 50_000 }, () => ({ isDeleted: true })));
  assert.ok(performance.now() - start < 1000);
});
