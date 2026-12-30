import type { Model } from "./types.ts";

// Modelo por código (#421): o ambiente e os servidores são grupos um dentro do outro.
const model: Model = {
  id: "c4-implantacao",
  order: 85.2,
  name: "C4 · Implantação",
  hint: "Onde cada contêiner roda",
  stage: "entregar",
  keywords: ["c4", "implantação", "deployment", "infraestrutura", "servidor", "produção", "ambiente", "arquitetura"],
  code: `titulo: C4 · Implantação
estilo direcao: direita
usr "Navegador" [icone: globo, papel: externo]
grupo "Produção" papel: externo {
  grupo "Aplicação" papel: servico {
    proxy "Proxy de entrada" [icone: escudo, legenda: "TLS", papel: seguranca]
    api "API" [icone: conteiner, legenda: "Contêiner"]
  }
  grupo "Dados" papel: dados {
    db "Banco" [icone: banco, legenda: "Principal"]
    rep "Réplica" [icone: banco, legenda: "Só leitura"]
  }
}
usr > proxy : HTTPS
proxy > api : HTTP
api > db : SQL
db --> rep : replica
`,
};

export default model;
