import type { Model } from "./types.ts";

// Modelo por código (#426): o losango (`forma: decisao`) marca cada ramo e a elipse (`forma: terminal`), início e fim.
const model: Model = {
  id: "flowchart",
  name: "Fluxograma",
  hint: "Passos, decisões e fim",
  stage: "desenhar",
  keywords: ["fluxograma", "fluxo", "passos", "processo", "decisão", "etapas"],
  code: `inicio "Início" [forma: terminal]
receber "Receber pedido"
ok "Pedido válido?" [forma: decisao]
processar "Processar"
corrigir "Pedir correção"
fim "Fim" [forma: terminal]
inicio > receber
receber > ok
ok > processar : sim
ok > corrigir : não
corrigir > receber
processar > fim
`,
};

export default model;
