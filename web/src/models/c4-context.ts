import type { Model } from "./types.ts";

// Modelo por código (#419): o mesmo código que se escreve no painel; a miniatura sai dele.
const model: Model = {
  id: "c4-context",
  order: 84,
  name: "C4 nível 1 · Contexto",
  hint: "O sistema, quem o usa e o que ele toca",
  stage: "desenhar",
  keywords: ["c4","contexto","sistema","pessoas","limites","arquitetura"],
    code: `titulo: C4 nível 1 · Contexto
estilo direcao: direita
cliente "Cliente" [icone: usuario, papel: externo, legenda: "Pessoa"]
grupo "Nossa empresa" papel: servico {
  loja "Loja online" [icone: cubo, papel: destaque, legenda: "Sistema"]
  erp "ERP" [icone: servidor, legenda: "Sistema interno"]
}
pag "Pagamentos" [icone: nuvem, papel: externo, legenda: "Sistema externo"]
cliente > loja : compra
loja > erp : envia pedidos
loja > pag : cobra`,
};

export default model;
