import type { Model } from "./types.ts";

// Modelo de raia (#442): uma faixa por área. As faixas ficam em pé (`baixo`): deitadas, as sete colunas davam um desenho
// cinco vezes mais largo que alto, ilegível no "Caber na tela" do celular.
const model: Model = {
  id: "processo-entre-areas",
  name: "Processo entre áreas",
  hint: "Quem faz cada passo, em raias",
  stage: "requisitos",
  keywords: ["raia", "swimlane", "processo", "áreas", "responsáveis", "bpmn", "fluxo"],
  code: `raia
estilo direcao: baixo
titulo: Do pedido à entrega

grupo "Cliente" papel: pessoa {
  pedir "Faz o pedido" [forma: terminal]
  receber "Recebe o produto" [forma: terminal]
}
grupo "Vendas" papel: servico {
  conferir "Confere o pedido"
  estoque "Tem estoque?" [forma: decisao]
  separar "Separa e envia" [icone: pacote]
}
grupo "Financeiro" papel: dados {
  cobrar "Emite a cobrança" [icone: custo]
  pago "Pagamento ok?" [forma: decisao]
}

pedir > conferir > estoque
estoque > cobrar : sim
estoque --> pedir : não
cobrar > pago
pago > separar : sim
pago --> cobrar : não
separar > receber
`,
};

export default model;
