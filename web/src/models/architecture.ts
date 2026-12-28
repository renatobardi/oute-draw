import type { Model } from "./types.ts";

// Modelo por código (#415): a cor sai do estilo, e o layout prende os textos e as setas.
const model: Model = {
  id: "architecture",
  order: 10,
  name: "Arquitetura",
  hint: "Serviços, grupos e dados",
  stage: "desenhar",
  keywords: ["arquitetura", "serviço", "servidor", "banco", "camadas", "componentes"],
  // De cima para baixo: deitado, o desenho passa de 750 px e o painel de estilo cobre o primeiro nó.
  code: `estilo direcao: baixo
navegador "Navegador" [papel: externo]
grupo "Servidor" papel: servico {
  login "Login" [papel: seguranca]
  aplicacao "Aplicação" [papel: servico]
}
banco "Banco de dados" [papel: dados]
navegador > login
login > aplicacao
aplicacao > banco
`,
};

export default model;
