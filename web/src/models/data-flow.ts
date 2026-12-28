import type { Model } from "./types.ts";

// Modelo por código (#419): o mesmo código que se escreve no painel; a miniatura sai dele.
const model: Model = {
  id: "data-flow",
  order: 86,
  name: "Fluxo de dados",
  hint: "Por onde o dado passa e onde fica",
  stage: "desenhar",
  keywords: ["dados","fluxo de dados","dfd","privacidade","lgpd","armazenamento"],
  // O cadastro vem logo depois da validação no código: o relatório lê dele sem a seta cruzar o desenho.
  code: `titulo: Fluxo de dados
estilo direcao: direita
tit "Titular" [icone: usuario, papel: externo]
p1 "Coletar" [papel: servico]
p2 "Validar" [papel: seguranca]
d1 "Cadastro" [icone: banco, papel: dados, legenda: "dado pessoal"]
p3 "Relatar" [papel: servico]
d2 "Anônimos" [icone: disco, papel: dados]
par "Parceiro" [icone: nuvem, papel: externo]
tit > p1 : nome e e-mail
p1 > p2
p2 > d1
d1 > p3 : sem identificação
p3 > d2
p3 > par : agregado`,
};

export default model;
