import type { Model } from "./types.ts";

// Modelo por código (#421): resultado em cima, depois oportunidades, soluções e experimentos.
const model: Model = {
  id: "arvore-oportunidades",
  name: "Árvore de oportunidades",
  hint: "Do resultado à oportunidade e ao experimento",
  stage: "descobrir",
  keywords: ["oportunidade", "opportunity solution tree", "discovery", "hipótese", "experimento", "resultado", "produto"],
  code: `titulo: Árvore de oportunidades
estilo direcao: baixo
res "Mais pedidos pagos" [icone: objetivo, legenda: "Resultado", papel: destaque]
op1 "Cadastro demora" [legenda: "Oportunidade", papel: mensageria]
op2 "Frete surpreende" [legenda: "Oportunidade", papel: mensageria]
s1 "Comprar sem conta" [legenda: "Solução", papel: servico]
s2 "Entrar com um clique" [legenda: "Solução", papel: servico]
s3 "Frete no produto" [legenda: "Solução", papel: servico]
t1 "Teste com 5 pessoas" [legenda: "Experimento", papel: dados]
t2 "Teste A/B" [legenda: "Experimento", papel: dados]
res > op1
res > op2
op1 > s1
op1 > s2
op2 > s3
s1 > t1
s3 > t2
`,
};

export default model;
