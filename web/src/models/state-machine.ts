import type { Model } from "./types.ts";

// Modelo por código (#426): o losango (`forma: decisao`) marca cada ramo e a elipse (`forma: terminal`), início e fim.
const model: Model = {
  id: "state-machine",
  name: "Máquina de estados",
  hint: "Estados e o que move de um a outro",
  stage: "desenhar",
  keywords: ["estados", "máquina", "transição", "ciclo de vida", "status"],
  code: `estilo direcao: direita
inicio "Início" [forma: terminal]
rascunho "Rascunho"
revisao "Em revisão"
aprovado "Aprovado?" [forma: decisao]
publicado "Publicado"
fim "Arquivado" [forma: terminal]
inicio > rascunho
rascunho > revisao : enviar
revisao > aprovado : revisar
aprovado > publicado : sim
aprovado > rascunho : não
publicado > fim : arquivar
`,
};

export default model;
