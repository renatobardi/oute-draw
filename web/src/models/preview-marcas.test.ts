// A miniatura de um modelo com ícone de marca (#420) sai desenhada sem que ninguém tenha carregado o pacote de marcas antes:
// é o que o "Novo desenho" faz no navegador. Arquivo à parte: o pacote é estado do módulo e `catalog.test.ts` o carrega.
import assert from "node:assert/strict";
import { test } from "node:test";

import { MODELS } from "./index.ts";
import { previewFromCode } from "./preview.ts";

test("modelo com ícone de marca tem miniatura sem o pacote de marcas carregado de antemão", async () => {
  const comMarca = MODELS.filter((m) => m.code !== undefined && /\[icone: (github|docker|kubernetes|postgresql)/.test(m.code));
  assert.deepEqual(comMarca.map((m) => m.id).sort(), ["c4-containers", "esteira-entrega", "lakehouse-medalhao", "spec-codigo"]);
  for (const m of comMarca) assert.ok((await previewFromCode(m.code!)).length >= 2, `${m.id}: a miniatura ficou vazia`);
});
