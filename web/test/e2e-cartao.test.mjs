// O roteiro de produção escolhe o modelo pelo começo do nome do cartão (`createFromModel`, em e2e/prod). Um modelo
// novo cujo nome começa com o de outro ("Arquitetura por eventos") faria o clique achar dois cartões e falhar.
import assert from "node:assert/strict";
import { test } from "node:test";

import { createFromModel } from "../../e2e/prod/lib/app.mjs";
import { MODELS } from "../src/models/index.ts";

/** Os modelos que o roteiro cria (suítes 03 e 15). */
const DO_ROTEIRO = ["Arquitetura", "Fluxo", "Sequência", "Modelo de dados", "Roadmap", "Retro"];
/** O nome acessível de um cartão da galeria: o nome e a frase. */
const CARDS = MODELS.map((m) => `${m.name} ${m.hint}`);

/** O mínimo de uma página para `createFromModel`; o clique é estrito, como o do Playwright. */
const page = (clicked) => {
  const any = { getByRole: () => any, waitFor: async () => {}, click: async () => {} };
  return {
    getByRole: () => ({
      getByRole: (role, { name }) =>
        !(name instanceof RegExp)
          ? any
          : {
              click: async () => {
                const found = CARDS.filter((c) => name.test(c));
                assert.equal(found.length, 1, `${name} acha ${found.length}: ${found.join(" | ")}`);
                clicked.push(found[0]);
              },
            },
    }),
  };
};

test("cada modelo que o roteiro cria é achado por um só cartão do catálogo, o dele", async () => {
  for (const name of DO_ROTEIRO) {
    const clicked = [];
    await createFromModel(page(clicked), name);
    const m = MODELS.find((x) => x.name === name);
    assert.deepEqual(clicked, [`${m.name} ${m.hint}`], name);
  }
});
