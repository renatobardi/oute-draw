// Índice do catálogo (#414): um modelo novo é só um arquivo na pasta; o gerador acha todos e ignora o que não é modelo.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

import { indexSource } from "../models-index.mjs";

const dir = mkdtempSync(join(tmpdir(), "models-index-"));
after(() => rmSync(dir, { recursive: true, force: true }));
for (const f of ["zeta.ts", "alfa.ts", "meio-termo.ts", "index.ts", "types.ts", "build.ts", "preview.ts", "alfa.test.ts", "index.gen.ts", "notas.md"]) writeFileSync(join(dir, f), "");
mkdirSync(join(dir, "subpasta.ts"));

test("o índice lista cada arquivo de modelo, em ordem de nome, e nada além", () => {
  const src = indexSource(dir);
  assert.match(src, /export const FILES: readonly string\[\] = \["alfa\.ts","meio-termo\.ts","zeta\.ts"\];/);
  assert.deepEqual([...src.matchAll(/^import (m\d+) from "\.\/([^"]+)";$/gm)].map((m) => `${m[1]}=${m[2]}`), ["m0=alfa.ts", "m1=meio-termo.ts", "m2=zeta.ts"]);
  assert.match(src, /export const ALL: readonly Model\[\] = \[m0, m1, m2\];/);
});

test("um arquivo novo entra no índice sem que ninguém edite uma lista", () => {
  writeFileSync(join(dir, "beta.ts"), "");
  assert.match(indexSource(dir), /\["alfa\.ts","beta\.ts","meio-termo\.ts","zeta\.ts"\]/);
});
