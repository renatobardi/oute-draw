import type { Model } from "./types.ts";

// Modelo por código (#420): a miniatura de "Novo desenho" sai do próprio código.
const model: Model = {
  id: "esteira-entrega",
  name: "Esteira de entrega",
  hint: "Do pull request à produção",
  stage: "entregar",
  keywords: ["esteira", "entrega", "ci", "cd", "pipeline", "deploy", "release", "rollback"],
  code: `titulo: Esteira de entrega
estilo direcao: direita
dev "Pull request" [icone: github, papel: externo]
grupo "Integração" papel: servico {
  build "Build" [icone: engrenagem]
  test "Testes" [icone: codigo]
  sec "SAST e SCA" [icone: escudo, papel: seguranca]
}
reg "Imagem assinada" [icone: docker, papel: dados]
grupo "Entrega" papel: mensageria {
  hom "Homologação" [icone: servidor]
  gate "Aprovação" [icone: cadeado, papel: seguranca]
  prod "Produção" [icone: kubernetes, papel: destaque]
}
dev > build > test > sec > reg > hom > gate > prod
prod --> dev : rollback
`,
};

export default model;
