import type { Model } from "./types.ts";

// Modelo por código (#420): a miniatura de "Novo desenho" sai do próprio código.
const model: Model = {
  id: "ciclo-aidlc",
  name: "Ciclo AI-DLC",
  hint: "Inception, Construction e Operations",
  stage: "ia-dados",
  keywords: ["ai-dlc", "aidlc", "inception", "construction", "operations", "ciclo", "ia", "bolts"],
  code: `titulo: Ciclo AI-DLC
estilo direcao: direita
grupo "Inception" papel: mensageria {
  elab "Mob elaboration" [icone: usuarios, legenda: "IA pergunta, time valida", papel: pessoa]
  units "Unidades" [icone: arquivo]
}
grupo "Construction" papel: servico {
  design "Desenho" [icone: ia, papel: ia]
  code "Código" [icone: codigo, legenda: "em bolts", papel: ia]
  val "Validação" [icone: escudo, papel: pessoa]
}
grupo "Operations" papel: dados {
  dep "Deploy IaC" [icone: nuvem]
  obs "Observação" [icone: computador]
}
elab > units > design > code > val > dep > obs
obs --> elab : aprendizado
`,
};

export default model;
