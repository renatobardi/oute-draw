import type { Model } from "./types.ts";

// Modelo de grade (#444). A ordem no tempo vai da esquerda para a direita, pela coluna: a grade não tem setas. O papel dá a cor de cada tipo de cartão.
const model: Model = {
  id: "event-storming",
  name: "Event storming",
  hint: "Comandos, eventos e políticas",
  stage: "descobrir",
  keywords: ["event storming", "eventos", "comandos", "políticas", "ddd", "domínio", "grade"],
  code: `grade
titulo: Pedido online
colunas: "Pedido", "Pagamento", "Entrega"
linhas: "Comando", "Evento", "Política"
e1 "Fazer pedido" [coluna: "Pedido", linha: "Comando", papel: servico]
e2 "Pedido feito" [coluna: "Pedido", linha: "Evento", papel: mensageria]
e3 "Pagar" [coluna: "Pagamento", linha: "Comando", papel: servico]
e4 "Pagamento aprovado" [coluna: "Pagamento", linha: "Evento", papel: mensageria]
e5 "Se aprovado, separar" [coluna: "Pagamento", linha: "Política", papel: seguranca]
e6 "Pedido enviado" [coluna: "Entrega", linha: "Evento", papel: mensageria]
`,
};

export default model;
