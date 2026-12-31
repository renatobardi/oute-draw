// #553: os roteiros de navegador comparam o desenho guardado no servidor depois de uma tecla. O editor só grava
// 1,2 s depois da mudança: quem lê antes vê o desenho de antes, e "a tecla não mudou nada" passa mesmo quando mudou.
import assert from "node:assert/strict";
import { test } from "node:test";

import { esperarSalvo } from "../../scripts/browser-check/salvo.mjs";

/** Uma página de mentira com o relógio na mão: a tecla mudou o desenho no instante 0. */
function editor({ grava = 1200, leva = 30 }) {
  let agora = 0;
  const estado = () => (agora < grava ? "Alterações não salvas" : agora < grava + leva ? "Salvando…" : "Salvo");
  const locator = { first: () => locator, textContent: async () => estado() };
  return {
    page: { waitForTimeout: async (ms) => void (agora += ms), locator: () => locator },
    noServidor: () => (agora >= grava + leva ? "depois da tecla" : "antes da tecla"),
  };
}

for (const [caso, tempos] of [
  ["gravação rápida", { leva: 30 }],
  ["gravação lenta", { leva: 4000 }],
  ["o editor demorou a mandar gravar", { grava: 2500 }],
]) {
  test(`${caso}: a leitura depois de esperarSalvo vê o que a tecla mudou`, async () => {
    const e = editor(tempos);
    await esperarSalvo(e.page);
    assert.equal(e.noServidor(), "depois da tecla");
  });
}

test("o editor que nunca grava derruba o roteiro, em vez de deixar comparar", async () => {
  const e = editor({ grava: Infinity });
  await assert.rejects(esperarSalvo(e.page), /não disse "Salvo".*Alterações não salvas/s);
});
