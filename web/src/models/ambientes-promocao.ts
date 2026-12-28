import type { Model } from "./types.ts";

// Modelo por código (#420): a miniatura de "Novo desenho" sai do próprio código.
const model: Model = {
  id: "ambientes-promocao",
  name: "Ambientes e promoção",
  hint: "Dev, homologação e produção",
  stage: "entregar",
  keywords: ["ambientes", "promoção", "homologação", "produção", "canário", "dev", "staging"],
  code: `titulo: Ambientes e promoção
estilo direcao: direita
grupo "Desenvolvimento" papel: externo {
  dev "Dev" [icone: codigo, legenda: "dado falso"]
}
grupo "Homologação" papel: mensageria {
  hom "Homologação" [icone: servidor, legenda: "dado mascarado"]
  e2e "Testes E2E" [icone: engrenagem]
}
apr "Aprovação" [icone: cadeado, papel: seguranca]
grupo "Produção" papel: dados {
  can "Canário 5%" [icone: nuvem]
  prod "Produção" [icone: nuvem, papel: destaque]
}
dev > hom : merge
hom > e2e > apr > can
can > prod : sem alerta
can --> hom : volta
`,
};

export default model;
