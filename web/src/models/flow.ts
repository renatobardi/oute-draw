import type { Model } from "./types.ts";

// Modelo por código (#415): o losango (`forma: decisao`) marca a decisão e a elipse (`forma: terminal`), início e fim.
const model: Model = {
  id: "flow",
  order: 20,
  name: "Fluxo",
  hint: "Etapas e decisões",
  stage: "desenhar",
  keywords: ["fluxo", "decisão", "processo", "etapas", "fluxograma"],
  code: `pedido "Pedido" [forma: terminal, papel: externo]
aprovado "Aprovado?" [forma: decisao, papel: mensageria]
seguir "Seguir" [forma: terminal, papel: dados]
revisar "Revisar" [papel: seguranca]
pedido > aprovado
aprovado > seguir
aprovado > revisar
`,
};

export default model;
