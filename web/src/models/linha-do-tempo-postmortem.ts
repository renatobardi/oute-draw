import type { Model } from "./types.ts";

// Modelo de grade (#444).
const model: Model = {
  id: "linha-do-tempo-postmortem",
  name: "Linha do tempo do postmortem",
  hint: "O que aconteceu e quando",
  stage: "operar-encerrar",
  keywords: ["postmortem", "incidente", "linha do tempo", "timeline", "causa", "grade"],
  code: `grade
titulo: Queda do editor, 12/12
colunas: "14:02", "14:10", "14:25", "15:40"
linhas: "O que aconteceu", "O que fizemos"
a1 "Erro 502 no editor" [coluna: "14:02", linha: "O que aconteceu", icone: alerta]
a2 "Alerta do monitor" [coluna: "14:10", linha: "O que aconteceu", icone: notificacao]
a3 "Disco cheio no LXC" [coluna: "14:25", linha: "O que aconteceu", icone: disco]
a4 "Plantão acionado" [coluna: "14:10", linha: "O que fizemos", icone: usuario]
a5 "Logs limpos" [coluna: "14:25", linha: "O que fizemos", icone: ferramenta]
a6 "Serviço de volta" [coluna: "15:40", linha: "O que fizemos", icone: aprovacao]
`,
};

export default model;
