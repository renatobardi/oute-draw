import type { Model } from "./types.ts";

// Modelo por código (#421): da esquerda para a direita, por quê, quem, como e o quê.
const model: Model = {
  id: "mapa-impacto",
  name: "Mapa de impacto",
  hint: "Objetivo, quem, como muda e o que entregar",
  stage: "planejar",
  keywords: ["impact mapping", "impacto", "objetivo", "atores", "entregas", "planejamento", "produto"],
  code: `titulo: Mapa de impacto
estilo direcao: direita
obj "Mais renovações" [icone: objetivo, legenda: "Por quê", papel: destaque]
cli "Cliente" [icone: usuario, legenda: "Quem", papel: pessoa]
sup "Suporte" [icone: usuarios, legenda: "Quem", papel: pessoa]
i1 "Renova sozinho" [legenda: "Como", papel: servico]
i2 "Avisa antes" [legenda: "Como", papel: servico]
e1 "Pagamento no site" [legenda: "O quê", papel: dados]
e2 "Cartão salvo" [legenda: "O quê", papel: dados]
e3 "Lista de vencimentos" [legenda: "O quê", papel: dados]
obj > cli
obj > sup
cli > i1
sup > i2
i1 > e1
i1 > e2
i2 > e3
`,
};

export default model;
