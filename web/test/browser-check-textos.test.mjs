// #553: modelos-estilo.mjs procurava no desenho o texto de um modelo que já tinha mudado (PR #590). O roteiro não
// roda no CI, então o CI confere aqui: todo texto que ele procura está no código do modelo.
import assert from "node:assert/strict";
import { test } from "node:test";

import { TEXTOS } from "../../scripts/browser-check/modelos-estilo-textos.mjs";

for (const [modelo, textos] of Object.entries(TEXTOS)) {
  test(`modelos-estilo procura no modelo ${modelo} só o que ele tem`, async () => {
    const { code } = (await import(`../src/models/${modelo}.ts`)).default;
    const faltam = Object.values(textos).filter((t) => !code.includes(`"${t}"`));
    assert.deepEqual(faltam, []);
  });
}
