import type { Model } from "./types.ts";

// Modelo por código (#419): o mesmo código que se escreve no painel; a miniatura sai dele.
const model: Model = {
  id: "use-cases",
  order: 81,
  name: "Casos de uso",
  hint: "Quem faz o quê no sistema",
  stage: "requisitos",
  keywords: ["casos de uso","use case","ator","atores","requisitos","uml"],
  // Cada caso de uso é uma elipse. O atendente fica depois do grupo, com a seta saindo do estorno, para a seta não cruzar a loja.
  code: `titulo: Casos de uso
estilo direcao: direita
cliente "Cliente" [icone: usuario, papel: externo]
grupo "Loja" papel: servico {
  c1 "Comprar produto" [forma: terminal]
  c2 "Acompanhar pedido" [forma: terminal]
  c3 "Cancelar pedido" [forma: terminal]
  c4 "Aprovar estorno" [forma: terminal]
}
atend "Atendente" [icone: usuario, papel: externo]
cliente > c1
cliente > c2
cliente > c3
c3 --> c4 : inclui
c4 > atend : aprova`,
};

export default model;
