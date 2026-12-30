import type { Model } from "./types.ts";

// Modelo por código (#421): dois grupos sem ligação entre si; o layout põe o primeiro em cima.
const model: Model = {
  id: "antes-depois",
  name: "Antes e depois",
  hint: "O desenho de hoje e o proposto, juntos",
  stage: "decidir-proteger",
  keywords: ["antes", "depois", "mudança", "migração", "comparação", "proposta", "decisão"],
  code: `titulo: Antes e depois da mudança
estilo direcao: direita
grupo "Antes" papel: externo {
  a1 "Loja"
  a2 "Sistema único" [icone: servidor]
  a3 "Banco" [icone: banco, papel: dados]
}
grupo "Depois" papel: servico {
  d1 "Loja"
  d2 "API de pedidos" [icone: cubo]
  d3 "Fila" [icone: fila, papel: mensageria]
  d4 "Cobrança" [icone: custo]
  d5 "Banco" [icone: banco, papel: dados]
}
a1 > a2 > a3
d1 > d2 > d5
d2 --> d3
d3 --> d4
`,
};

export default model;
