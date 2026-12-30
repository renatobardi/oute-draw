import type { Model } from "./types.ts";

// Modelo por código (#421): o número vai no nome do passo; não há animação. De cima para baixo, para caber no celular.
const model: Model = {
  id: "passo-a-passo",
  // Antes dos sem `order`: sem isso, "passo a passo" + Enter escolhia o Fluxograma.
  order: 88,
  name: "Passo a passo",
  hint: "Passos numerados, em ordem",
  stage: "construir",
  keywords: ["passo a passo", "numerado", "guia", "tutorial", "como fazer", "onboarding", "procedimento"],
  code: `titulo: Passo a passo
estilo direcao: baixo
p1 "1. Pedir acesso" [icone: chave, legenda: "Ao time", papel: pessoa]
p2 "2. Clonar o código" [icone: codigo, legenda: "Repositório"]
p3 "3. Configurar" [icone: engrenagem, legenda: "Arquivo .env"]
p4 "4. Rodar os testes" [icone: teste, legenda: "Na máquina"]
p5 "5. Abrir o PR" [icone: revisao, legenda: "Em rascunho", papel: destaque]
p1 > p2 > p3 > p4 > p5
`,
};

export default model;
