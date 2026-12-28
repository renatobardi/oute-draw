import type { Model } from "./types.ts";

// Modelo por código (#420): a miniatura de "Novo desenho" sai do próprio código.
const model: Model = {
  id: "slo-alertas",
  name: "SLO e alertas",
  hint: "Indicadores, orçamento de erro e plantão",
  stage: "operar-encerrar",
  keywords: ["slo", "sli", "alertas", "orçamento de erro", "plantão", "latência", "confiabilidade"],
  code: `titulo: SLO e alertas
estilo direcao: direita
jor "Jornada: comprar" [icone: usuario, papel: externo]
grupo "Indicadores" papel: servico {
  lat "Latência p95" [icone: relogio]
  err "Taxa de erro" [icone: escudo]
}
slo "SLO 99,9%" [icone: chave, papel: destaque, legenda: "orçamento de erro"]
pag "Acionar plantão" [icone: celular, papel: seguranca]
tic "Abrir ticket" [icone: arquivo, papel: mensageria]
jor > lat > slo
jor > err > slo
slo > pag : queima rápida
slo > tic : queima lenta
`,
};

export default model;
