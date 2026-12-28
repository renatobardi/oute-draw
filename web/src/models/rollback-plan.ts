import type { Model } from "./types.ts";

// Modelo por código (#426): o losango (`forma: decisao`) marca cada ramo e a elipse (`forma: terminal`), início e fim.
const model: Model = {
  id: "rollback-plan",
  name: "Plano de volta",
  hint: "Como desfazer uma entrega que deu errado",
  stage: "entregar",
  keywords: ["rollback", "plano de volta", "reverter", "desfazer", "entrega", "release"],
  code: `estilo direcao: direita
entrega "Entrega no ar" [forma: terminal]
medir "Medir os sinais"
saudavel "Sinais bons?" [forma: decisao]
manter "Manter a versão" [forma: terminal]
voltar "Voltar a versão anterior"
checar "Voltou ao normal?" [forma: decisao]
avisar "Avisar o time" [forma: terminal]
entrega > medir
medir > saudavel
saudavel > manter : sim
saudavel > voltar : não
voltar > checar
checar > avisar : sim
checar > voltar : não
`,
};

export default model;
