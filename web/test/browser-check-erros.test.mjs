// #553: forma-texto-preso.mjs tolerava o erro de worker da #492, corrigido pelo PR #545. Se ele voltar, ou vier
// outro erro de página, o roteiro tem de falhar.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const caminho = (p) => fileURLToPath(new URL(p, import.meta.url));

for (const erro of ["document is not defined", "Can't find variable: document", "x is not a function"]) {
  test(`forma-texto-preso falha com o erro de página "${erro}"`, () => {
    const r = spawnSync(process.execPath, [caminho("../../scripts/browser-check/forma-texto-preso.mjs")], {
      encoding: "utf8",
      env: { PATH: process.env.PATH, DRAW_SO: "texto", PLAYWRIGHT_CORE: caminho("support/fake-playwright.cjs"), FAKE_PAGE_ERROR: erro },
    });
    assert.ok(r.stdout.includes(`FALHA: erro na página (${erro})`), r.stdout + r.stderr);
  });
}
