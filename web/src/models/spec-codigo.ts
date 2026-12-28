import type { Model } from "./types.ts";

// Modelo por código (#420): a miniatura de "Novo desenho" sai do próprio código.
const model: Model = {
  id: "spec-codigo",
  name: "Do spec ao código",
  hint: "Spec, plano, tarefas e agente",
  stage: "ia-dados",
  keywords: ["spec", "código", "agente", "plano", "tarefas", "pull request", "ia"],
  code: `titulo: Do spec ao código
estilo direcao: direita
int "Intenção" [icone: usuario, papel: externo]
grupo "Especificar" papel: mensageria {
  spec "Spec" [icone: arquivo]
  plano "Plano técnico" [icone: arquivo]
  tar "Tarefas" [icone: fila]
}
rev "Pessoa revisa" [icone: escudo, papel: seguranca]
grupo "Agente constrói" papel: servico {
  cod "Código" [icone: ia]
  tst "Testes" [icone: engrenagem]
}
pr "Pull request" [icone: github, papel: destaque]
int > spec > plano > tar > rev > cod > tst > pr
tst --> cod : falhou
pr --> spec : ajusta
`,
};

export default model;
