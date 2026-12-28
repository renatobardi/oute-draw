import type { Model } from "./types.ts";

// Modelo por código (#420): a miniatura de "Novo desenho" sai do próprio código.
const model: Model = {
  id: "recuperacao-desastre",
  name: "Recuperação de desastre",
  hint: "Região principal, reserva e backup",
  stage: "operar-encerrar",
  keywords: ["desastre", "recuperação", "dr", "rpo", "rto", "failover", "backup", "réplica"],
  code: `titulo: Recuperação de desastre
estilo direcao: direita
dns "DNS" [icone: globo, papel: externo]
grupo "Região principal" papel: servico {
  a1 "App" [icone: cubo]
  b1 "Banco" [icone: banco, papel: dados]
}
grupo "Região reserva" papel: externo {
  a2 "App parado" [icone: cubo]
  b2 "Réplica" [icone: banco, papel: dados]
}
bkp "Backup diário" [icone: disco, papel: mensageria]
dns > a1 > b1
dns --> a2 : se cair
a2 > b2
b1 --> b2 : replica, RPO 5 min
b1 --> bkp
`,
};

export default model;
