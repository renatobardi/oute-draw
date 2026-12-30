import type { Model } from "./types.ts";

// Modelo por código (#421): publicação tracejada (assíncrona) e uma fila para o que falha.
const model: Model = {
  id: "arquitetura-eventos",
  // "de", e não "por": os roteiros escolhem o cartão "Arquitetura" pelo começo do nome e só excluem " de ".
  name: "Arquitetura de eventos",
  hint: "Quem publica, o barramento e quem consome",
  stage: "desenhar",
  keywords: ["arquitetura por eventos", "eventos", "event driven", "mensageria", "fila", "produtor", "consumidor", "assíncrono", "arquitetura"],
  code: `titulo: Arquitetura de eventos
estilo direcao: direita
loja "Loja" [legenda: "Produtor", papel: servico]
pag "Pagamentos" [legenda: "Produtor", papel: servico]
bus "Barramento" [icone: fila, legenda: "Eventos", papel: mensageria]
est "Estoque" [legenda: "Consumidor", papel: servico]
avi "Avisos" [icone: email, legenda: "Consumidor", papel: servico]
rel "Relatórios" [icone: metrica, legenda: "Consumidor", papel: dados]
dlq "Fila de falhas" [icone: alerta, papel: seguranca]
loja --> bus : pedido criado
pag --> bus : pago
bus --> est
bus --> avi
bus --> rel
bus --> dlq : sem sucesso
`,
};

export default model;
