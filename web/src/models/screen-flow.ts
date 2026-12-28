import type { Model } from "./types.ts";

// Modelo por código (#419): o mesmo código que se escreve no painel; a miniatura sai dele.
const model: Model = {
  id: "screen-flow",
  order: 82,
  name: "Fluxo de telas",
  hint: "Como o usuário anda entre as telas",
  stage: "requisitos",
  keywords: ["telas","navegação","jornada","fluxo de telas","app","ux"],
  // O login fica dentro do grupo, entre o carrinho e o pagamento: fora dele, a seta do login ao pagamento dava a volta no desenho.
  code: `titulo: Fluxo de telas
estilo direcao: direita
grupo "Compra" papel: servico {
  home "Início" [icone: celular]
  prod "Produto" [icone: celular]
  carr "Carrinho" [icone: celular]
  login "Login" [icone: cadeado, papel: seguranca]
  pag "Pagamento" [icone: celular, papel: destaque]
  ok "Confirmação" [icone: celular, papel: dados]
}
home > prod : toca no item
prod > carr : adiciona
carr > pag : já entrou
carr > login : sem sessão
login > pag : entra
pag > ok : aprovado
pag --> carr : recusado`,
};

export default model;
