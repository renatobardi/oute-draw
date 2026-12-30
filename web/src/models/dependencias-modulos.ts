import type { Model } from "./types.ts";

// Modelo por código (#421): de cima para baixo, quem usa fica acima de quem é usado. A ordem dos nós separa as setas
// de quem não tem ponta em comum: com "pedidos" antes de "cobrança", duas viravam uma linha só.
const model: Model = {
  id: "dependencias-modulos",
  name: "Dependências entre módulos",
  hint: "Qual módulo usa qual",
  stage: "construir",
  keywords: ["módulos", "dependências", "pacotes", "camadas", "acoplamento", "código"],
  code: `titulo: Dependências entre módulos
estilo direcao: baixo
web "web" [icone: pacote, papel: externo]
api "api" [icone: pacote]
job "tarefas" [icone: pacote]
auth "acesso" [icone: pacote, papel: seguranca]
pag "cobrança" [icone: pacote]
ped "pedidos" [icone: pacote, papel: destaque]
dad "dados" [icone: pacote, papel: dados]
web > api
api > auth
api > ped
job > ped
job > pag
ped > dad
pag > dad
auth > dad
`,
};

export default model;
