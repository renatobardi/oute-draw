import type { Model } from "./types.ts";

// Modelo por código (#421): raia, com uma faixa por branch; as colunas seguem as conexões.
const model: Model = {
  id: "branches-release",
  name: "Branches e release",
  hint: "Do branch à tag e ao deploy",
  stage: "entregar",
  keywords: ["branch", "branches", "release", "git", "tag", "merge", "pull request", "versão"],
  code: `raia
titulo: Branches e release
grupo "feature" papel: servico {
  cria "Criar o branch" [icone: ramo]
  com "Commits" [icone: commit]
  pr "Pull request" [icone: revisao]
}
grupo "main" papel: destaque {
  base "main em dia"
  merge "Merge" [icone: mesclagem]
  tag "Tag v1.2.0" [icone: lancamento]
}
grupo "produção" papel: dados {
  dep "Deploy" [icone: nuvem]
  conf "Conferir a versão" [icone: checklist]
}
base > cria
cria > com > pr
pr > merge : revisado
merge > tag > dep > conf
`,
};

export default model;
