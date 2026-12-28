import type { Model } from "./types.ts";

// Modelo por código (#426): o losango (`forma: decisao`) marca cada ramo e a elipse (`forma: terminal`), início e fim.
const model: Model = {
  id: "incident-response",
  name: "Resposta a incidente",
  hint: "Do alerta à correção e ao relato",
  stage: "operar-encerrar",
  keywords: ["incidente", "resposta", "alerta", "plantão", "falha", "severidade"],
  code: `estilo direcao: direita
alerta "Alerta" [forma: terminal]
triar "Triar"
grave "É grave?" [forma: decisao]
acionar "Acionar o time"
mitigar "Mitigar"
resolvido "Resolvido?" [forma: decisao]
relato "Escrever o relato" [forma: terminal]
alerta > triar
triar > grave
grave > acionar : sim
grave > mitigar : não
acionar > mitigar
mitigar > resolvido
resolvido > relato : sim
resolvido > acionar : não
`,
};

export default model;
