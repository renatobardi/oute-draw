// Copiar como imagem (issue #101): a cópia passa pela mesma área da exportação, a que recorta no slide.
import assert from "node:assert/strict";
import { test } from "node:test";

import { copyImage } from "../src/editor/copyImage.ts";
import { copyArea, ExportTooLargeError } from "../src/editor/exportImage.ts";

const frame = { id: "slide", type: "frame", isDeleted: false, x: 0, y: 0, width: 100, height: 100 };
const ellipse = { id: "elipse", type: "ellipse", isDeleted: false, frameId: "slide", x: 50, y: 20, width: 100, height: 60 };
const source = { elements: [frame, ellipse] };

/** Os dependentes do motor trocados por fakes que guardam o que receberam. */
const fakes = (image = { svg: "<svg/>", width: 10, height: 10 }) => {
  const seen = { areas: [], rastered: [], written: [] };
  const deps = {
    render: async (_source, area) => (seen.areas.push(area), image),
    raster: async (img) => (seen.rastered.push(img), new Blob(["png"], { type: "image/png" })),
    write: async (item) => {
      const [type] = Object.keys(item);
      seen.written.push({ type, blob: await item[type] });
    },
  };
  return { seen, deps };
};

test("a seleção sem o slide vai ao renderArea como seleção, que recorta no slide", async () => {
  const { seen, deps } = fakes();
  assert.equal(await copyImage("png", ["elipse"], source, deps), "Copiado.");
  assert.deepEqual(seen.areas, [{ kind: "selection", ids: ["elipse"] }]);
  assert.deepEqual(seen.written.map((w) => w.type), ["image/png"]);
});

test("sem seleção copia o desenho inteiro, e o SVG sai como texto", async () => {
  const { seen, deps } = fakes();
  assert.equal(await copyImage("svg", [], source, deps), "Copiado.");
  assert.deepEqual(seen.areas, [copyArea([])]);
  assert.equal(seen.written[0].type, "text/plain");
  assert.equal(await seen.written[0].blob.text(), "<svg/>");
  assert.equal(seen.rastered.length, 0);
});

test("sem nada para copiar, não renderiza nem escreve", async () => {
  const { seen, deps } = fakes();
  assert.equal(await copyImage("png", [], { elements: [] }, deps), "Nada para copiar.");
  assert.equal(seen.areas.length + seen.written.length, 0);
});

test("imagem grande demais para PNG: mensagem própria, sem rasterizar", async () => {
  const { seen, deps } = fakes({ svg: "<svg/>", width: 20000, height: 100 });
  // Como o navegador: o item da área de transferência rejeita com NotAllowedError, não com o erro da promessa.
  const write = async (item) => {
    await item["image/png"].catch(() => {});
    throw new DOMException("negado", "NotAllowedError");
  };
  const message = await copyImage("png", ["elipse"], source, { ...deps, write });
  assert.equal(message, new ExportTooLargeError().message);
  assert.equal(seen.rastered.length, 0);
});

test("a área de transferência recusa: o aviso fala do navegador", async () => {
  const { deps } = fakes();
  const message = await copyImage("png", ["elipse"], source, { ...deps, write: async () => Promise.reject(new Error("negado")) });
  assert.match(message, /O navegador pode ter bloqueado/);
});
