import assert from "node:assert/strict";
import { test } from "node:test";

import { readFileSync, readdirSync } from "node:fs";

import { centerAction, centerKey, LIBRARY_ACTION_NAMES } from "./center.ts";

test("centralizar repassa para a ação da biblioteca, que recalcula as setas presas", () => {
  for (const [cmd, name] of [["alignCenterX", "alignHorizontallyCentered"], ["alignCenterY", "alignVerticallyCentered"]] as const) {
    const calls: unknown[][] = [];
    const app = { actionManager: { actions: { [name]: { perform: (...args: unknown[]) => (calls.push(args), "feito") } } } };
    assert.equal(centerAction(cmd).perform("elementos", "estado", "ignorado", app), "feito");
    assert.deepEqual(calls, [["elementos", "estado", null, app]]);
  }
});

test("cada ação só responde à própria tecla", () => {
  const x = centerAction("alignCenterX");
  assert.equal(x.keyTest({ key: centerKey("alignCenterX") }), true);
  assert.equal(x.keyTest({ key: centerKey("alignCenterY") }), false);
  assert.equal(x.keyTest({ key: "Enter" }), false);
});

// Os nomes abaixo são internos da biblioteca. O teste lê o pacote instalado: se uma versão nova
// renomear uma ação, falha aqui, e não no botão de quem edita.
test("as ações que o app usa existem, com esse nome, na biblioteca instalada", () => {
  for (const build of ["dev", "prod"]) {
    const dir = new URL(`../../node_modules/@excalidraw/excalidraw/dist/${build}/`, import.meta.url);
    const code = readdirSync(dir)
      .filter((f) => f.endsWith(".js"))
      .map((f) => readFileSync(new URL(f, dir), "utf8"))
      .join("\n");
    for (const name of LIBRARY_ACTION_NAMES) {
      const registered = [`name: "${name}"`, `name:"${name}"`].some((s) => code.includes(s));
      assert.ok(registered, `a biblioteca (${build}) não registra a ação "${name}"`);
    }
  }
});
