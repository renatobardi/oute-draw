import type { Model } from "./types.ts";

// Modelo por código (#420): a miniatura de "Novo desenho" sai do próprio código.
const model: Model = {
  id: "lakehouse-medalhao",
  name: "Lakehouse medalhão",
  hint: "Bronze, prata e ouro",
  stage: "ia-dados",
  keywords: ["lakehouse", "medalhão", "bronze", "prata", "ouro", "dados", "bi", "ml", "ingestão"],
  code: `titulo: Lakehouse medalhão
estilo direcao: direita
grupo "Fontes" papel: externo {
  oltp "Postgres" [icone: postgresql]
  ev "Eventos" [icone: fila]
}
ing "Ingestão" [icone: engrenagem, papel: mensageria]
grupo "Lakehouse" papel: dados {
  br "Bronze"
  si "Prata"
  go "Ouro" [papel: destaque]
}
dq "Qualidade" [icone: escudo, papel: seguranca]
bi "BI" [icone: computador, papel: servico]
ml "ML" [icone: ia, papel: servico]
oltp > ing
ev > ing
ing > br > si > go
dq --> si
go > bi
go > ml
`,
};

export default model;
