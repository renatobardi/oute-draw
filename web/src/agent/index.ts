// Entrada do pacote que o servidor Go executa (internal/dsl). Só texto entra e sai: o servidor
// não troca objetos com o interpretador.

import brands from "../dsl/brands.gen.json" with { type: "json" };
import type { BrandPack, TeamIcon } from "../dsl/packs.ts";
import { applyCode, codeOf, useIcons } from "./apply.ts";

const use = (team: string) => useIcons(brands as unknown as BrandPack, JSON.parse(team) as TeamIcon[]);

Object.assign(globalThis, {
  drawApply: async (source: string, elements: string, team: string) => {
    use(team);
    return JSON.stringify(await applyCode(source, JSON.parse(elements)));
  },
  drawCode: (elements: string, team: string) => {
    use(team);
    return codeOf(JSON.parse(elements));
  },
});
