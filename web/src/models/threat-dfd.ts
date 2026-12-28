import type { Model } from "./types.ts";

// Modelo por código (#419): o mesmo código que se escreve no painel; a miniatura sai dele.
const model: Model = {
  id: "threat-dfd",
  order: 77,
  name: "Ameaças · fronteiras de confiança",
  hint: "Onde o dado cruza uma fronteira e o que pode dar errado",
  stage: "decidir-proteger",
  keywords: ["ameaças","ameaça","stride","dfd","fronteira","confiança","segurança","threat model"],
    code: `titulo: DFD com fronteiras de confiança
estilo direcao: direita
grupo "Internet · não confiável" papel: seguranca {
  nav "Navegador" [icone: globo]
}
grupo "DMZ" papel: mensageria {
  waf "WAF" [icone: escudo]
}
grupo "Rede interna" papel: servico {
  api "API" [icone: cubo]
  db "Dados pessoais" [icone: banco, papel: dados]
}
nav > waf : T1 falsificação
waf > api : T2 adulteração
api > db : T3 vazamento
nota db: Cifrado em repouso`,
};

export default model;
