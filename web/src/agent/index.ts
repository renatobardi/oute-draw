// Entrada do pacote que o servidor Go executa (internal/dsl). Só texto entra e sai: o servidor
// não troca objetos com o interpretador.

import { applyCode, codeOf } from "./apply.ts";

Object.assign(globalThis, {
  drawApply: async (source: string, elements: string) => JSON.stringify(await applyCode(source, JSON.parse(elements))),
  drawCode: (elements: string) => codeOf(JSON.parse(elements)),
});
