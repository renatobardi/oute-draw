// Delete, Backspace, setas, Ctrl+X e Ctrl+V com uma janela aberta não podem chegar ao canvas (#72).
// Quem barra é o `Dialog`: uma janela montada à mão fica sem o bloqueio. Sem DOM aqui, então a
// conferência é no código. O que nasce fora (`guardOutside`) também tem teste em `export.test.mjs`; o
// que nasce dentro (`keepInside`) só é conferido aqui.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";

const src = new URL("../src/", import.meta.url);
const read = (path) => readFileSync(new URL(path, src), "utf8");
const DIALOG_HOME = "ui/components.tsx";

test("nenhuma janela é montada à mão: só o Dialog cria `<dialog>`", () => {
  // O seletor `[data-modal]` de quem consulta se há janela aberta não conta: só o atributo no JSX.
  const handMade = /<dialog[\s>]|\srole=["']dialog["']|\saria-modal|<[a-z][^<>]*\sdata-modal[\s=/>]/;
  const offenders = readdirSync(src, { recursive: true })
    .filter((path) => path.endsWith(".tsx") && path !== DIALOG_HOME)
    .filter((path) => handMade.test(read(path).replace(/^\s*\/\/.*$/gm, "")));
  assert.deepEqual(offenders, []);
});

test("Compartilhar e a Prévia da versão são o Dialog", () => {
  for (const path of ["editor/ShareDialog.tsx", "editor/History.tsx"]) assert.match(read(path), /<Dialog\s/, path);
});

test("o Dialog barra o que nasce fora e dentro dele", () => {
  const code = read(DIALOG_HOME);
  assert.match(code, /return guardOutside\(window, dialog\)/);
  assert.match(code, /const keepInside = \(e: SyntheticEvent\) => e\.stopPropagation\(\);/);
  for (const handler of ["onCut", "onPaste"]) assert.ok(code.includes(`${handler}={keepInside}`), handler);
  // O teclado passa por `keepFocusInside`, que começa por `keepInside` e ainda prende o Tab (#476).
  assert.ok(code.includes("onKeyDown={keepFocusInside}"));
  assert.match(code, /const keepFocusInside = [^\n]*\n\s*keepInside\(e\);/);
});

test("nenhuma janela nativa do navegador: confirm, prompt e alert passam pelo `useAsk` (#237)", () => {
  // `ask.confirm(` é o gancho do DS; comentário não conta.
  const native = /(?<![.\w])(?:window\.)?(?:confirm|prompt|alert)\(/;
  const offenders = readdirSync(src, { recursive: true })
    .filter((path) => /\.tsx?$/.test(path) && !/\.test\.tsx?$/.test(path))
    .filter((path) => native.test(read(path).replace(/^\s*(?:\/\/|\*|\/\*).*$/gm, "")));
  assert.deepEqual(offenders, []);
});
