// Entrada do pacote que o servidor Go executa (internal/dsl). Só texto entra e sai: o servidor
// não troca objetos com o interpretador.

import brands from "../dsl/brands.gen.json" with { type: "json" };
import { registerBrands, type BrandPack } from "../dsl/packs.ts";
import { applyCode, codeOf } from "./apply.ts";

registerBrands(brands as unknown as BrandPack);

Object.assign(globalThis, {
  drawApply: async (source: string, elements: string) => JSON.stringify(await applyCode(source, JSON.parse(elements))),
  drawCode: (elements: string) => codeOf(JSON.parse(elements)),
});
