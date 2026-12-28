import type { Model } from "./types.ts";

// Modelo por código (#419): o mesmo código que se escreve no painel; a miniatura sai dele.
const model: Model = {
  id: "c4-containers",
  order: 75,
  name: "C4 nível 2 · Contêineres",
  hint: "As partes que rodam dentro do sistema",
  stage: "desenhar",
  keywords: ["c4","contêineres","containers","api","banco","fila","arquitetura"],
    code: `titulo: C4 nível 2 · Contêineres
estilo direcao: direita
cliente "Cliente" [icone: usuario, papel: externo, legenda: "Pessoa"]
grupo "Loja online" papel: servico {
  web "Site" [icone: react, legenda: "React"]
  api "API" [icone: go, legenda: "Go"]
  job "Processador" [icone: engrenagem, legenda: "Go"]
  fila "Fila" [icone: rabbitmq, papel: mensageria, legenda: "RabbitMQ"]
  db "Banco" [icone: postgresql, papel: dados, legenda: "PostgreSQL"]
}
pag "Pagamentos" [icone: nuvem, papel: externo, legenda: "Sistema externo"]
cliente > web : HTTPS
web > api : JSON
api > db : SQL
api --> fila : pedido criado
fila --> job
job > pag : cobra`,
};

export default model;
