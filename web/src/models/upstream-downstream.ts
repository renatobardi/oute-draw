import type { Model } from "./types.ts";

// Modelo por código (#419): o mesmo código que se escreve no painel; a miniatura sai dele.
const model: Model = {
  id: "upstream-downstream",
  order: 80,
  name: "Upstream e downstream",
  hint: "Da descoberta à entrega, em duas fases",
  stage: "descobrir",
  keywords: ["upstream","downstream","descoberta","entrega","discovery","delivery","oportunidade","hipótese"],
  // As fases empilhadas (direção para baixo): em fila, os dez passos davam um desenho largo demais.
  code: `titulo: Upstream e downstream
estilo direcao: baixo
grupo "Upstream" papel: mensageria {
  op "Oportunidade" [icone: usuarios]
  hip "Hipótese"
  exp "Experimento"
  spec "Spec pronta" [icone: arquivo]
}
comp "Compromisso" [icone: chave, papel: destaque]
grupo "Downstream" papel: servico {
  des "Desenho técnico"
  dev "Construção" [icone: codigo]
  qa "Verificação" [icone: escudo, papel: seguranca]
  rel "Release" [icone: nuvem]
}
met "Métrica de resultado" [icone: computador, papel: dados]
op > hip > exp > spec > comp > des > dev > qa > rel > met
exp --> op : descartar
met --> op : aprender`,
};

export default model;
