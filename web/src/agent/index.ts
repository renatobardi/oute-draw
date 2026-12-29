// Entrada do pacote que o servidor Go executa (internal/dsl). Só texto entra e sai: o servidor
// não troca objetos com o interpretador.

import brands from "../dsl/brands.gen.json" with { type: "json" };
import clouds from "../dsl/cloud.gen.json" with { type: "json" };
import { registerBrands, registerClouds, registerTeamIcons, type BrandPack, type CloudPack, type TeamIcon } from "../dsl/packs.ts";
import { applyCode, checkCode, codeOf, editCode, outlineCode } from "./apply.ts";
import type { KeepOptions } from "./keep.ts";

registerBrands(brands as unknown as BrandPack);
registerClouds(clouds as unknown as CloudPack);

Object.assign(globalThis, {
  drawApply: async (source: string, elements: string, team: string, keep: string) => {
    registerTeamIcons(JSON.parse(team) as TeamIcon[]);
    return JSON.stringify(await applyCode(source, JSON.parse(elements), JSON.parse(keep) as KeepOptions));
  },
  // Os ícones do time também aqui: sem eles o código guardado não passa na leitura e volta reescrito, sem os comentários.
  drawCheck: (source: string) => JSON.stringify(checkCode(source)),
  drawOutline: (source: string) => JSON.stringify(outlineCode(source)),
  drawEdit: (source: string, ops: string) => JSON.stringify(editCode(source, ops)),
  // Sem o orçamento de quadro da IA do app: o agente externo vale pelos tetos da linguagem.
  drawEditFree: (source: string, ops: string) => JSON.stringify(editCode(source, ops, false)),
  drawCode: (elements: string, team: string) => {
    registerTeamIcons(JSON.parse(team) as TeamIcon[]);
    return codeOf(JSON.parse(elements));
  },
});
