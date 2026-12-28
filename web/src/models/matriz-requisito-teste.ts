import type { Model } from "./types.ts";

// Modelo de tabela (#443): que teste cobre cada requisito. Linha sem marca é requisito sem teste.
const model: Model = {
  id: "matriz-requisito-teste",
  name: "Requisito × teste",
  hint: "Que teste cobre cada requisito",
  stage: "testar",
  keywords: ["matriz", "rastreabilidade", "requisitos", "testes", "cobertura", "tabela"],
  code: `tabela
titulo: Rastreabilidade
colunas: "Requisito", "T1", "T2", "T3"
linha: "RF-01 Entrar", x, "", ""
linha: "RF-02 Convidar", x, x, ""
linha: "RF-03 Exportar", "", "", x
linha: "RF-04 Restaurar", "", "", ""
nota: "T1 login · T2 convite · T3 exportação · RF-04 ainda sem teste"
`,
};

export default model;
