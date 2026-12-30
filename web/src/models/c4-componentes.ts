import type { Model } from "./types.ts";

// Modelo por código (#421): o nível 3 abre a API do C4 de contêineres.
const model: Model = {
  id: "c4-componentes",
  order: 85.1,
  name: "C4 nível 3 · Componentes",
  hint: "As peças dentro de um contêiner",
  stage: "desenhar",
  keywords: ["c4", "componentes", "components", "contêiner", "api", "módulos", "arquitetura"],
  code: `titulo: C4 nível 3 · Componentes
estilo direcao: direita
site "Site" [icone: computador, legenda: "Contêiner", papel: externo]
grupo "API" papel: servico {
  rotas "Rotas" [icone: rede, legenda: "HTTP"]
  auth "Autenticação" [icone: cadeado, papel: seguranca]
  ped "Pedidos" [icone: cubo]
  repo "Repositório" [icone: pasta, papel: dados]
  cob "Cobrança" [icone: custo]
}
db "Banco" [icone: banco, legenda: "Contêiner", papel: dados]
pag "Pagamentos" [icone: nuvem, legenda: "Sistema externo", papel: externo]
site > rotas : JSON
rotas > auth
rotas > ped
ped > repo
ped > cob
repo > db : SQL
cob > pag : cobra
`,
};

export default model;
