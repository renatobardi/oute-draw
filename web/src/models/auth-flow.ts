import type { Model } from "./types.ts";

// Modelo por código (#427): fluxo de autenticação no modo `sequencia`. Sem miniatura à mão: ela sai do código.
const model: Model = {
  id: "auth-flow",
  order: 70,
  name: "Fluxo de autenticação",
  hint: "Login, token e acesso protegido",
  stage: "decidir-proteger",
  keywords: ["autenticação", "login", "token", "sessão", "oauth", "senha", "segurança", "acesso"],
  code: `sequencia
usuario "Usuário" [icone: usuario]
app "Aplicativo" [icone: globo]
auth "Autenticação" [icone: chave]
api "API" [icone: servidor]
banco "Banco" [icone: banco]
usuario > app : entra com e-mail e senha
app > auth : pede o login
auth > banco : confere as credenciais
banco --> auth : credenciais válidas
auth --> app : token de acesso
app > api : chama com o token
api > auth : valida o token
auth --> api : token válido
api > banco : lê os dados
banco --> api : dados
api --> app : resposta
app --> usuario : mostra a tela
`,
};

export default model;
