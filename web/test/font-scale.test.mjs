// A interface usa só a escala de tamanhos de fonte (docs/design/ds-draw.md, "Tamanhos de fonte").
// Tamanho escrito à mão (`text-[13px]`) só nos títulos da home pública.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { test } from "node:test";

const SRC = new URL("../src/", import.meta.url).pathname;
const HOME_TITLES = new Set(["text-[44px]", "text-[64px]", "text-[32px]", "text-[40px]"]);

function files(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? files(join(dir, e.name)) : /\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) ? [join(dir, e.name)] : [],
  );
}

test("nenhuma tela escreve tamanho de fonte fora da escala", () => {
  const found = [];
  for (const file of files(SRC)) {
    const name = relative(SRC, file);
    for (const m of readFileSync(file, "utf8").matchAll(/text-\[[0-9.]+(?:px|rem|em)\]/g)) {
      if (name === "pages/Home.tsx" && HOME_TITLES.has(m[0])) continue;
      found.push(`${name}: ${m[0]}`);
    }
  }
  assert.deepEqual(found, []);
});
