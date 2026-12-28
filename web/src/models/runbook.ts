import type { Model } from "./types.ts";

// Modelo por código (#426): o losango (`forma: decisao`) marca cada ramo e a elipse (`forma: terminal`), início e fim.
const model: Model = {
  id: "runbook",
  name: "Runbook (fluxo)",
  hint: "Passos de uma tarefa de operação",
  stage: "operar-encerrar",
  keywords: ["runbook", "operação", "passos", "procedimento", "plantão", "checklist"],
  code: `estilo direcao: direita
inicio "Tarefa pedida" [forma: terminal]
conferir "Conferir o estado"
pronto "Está saudável?" [forma: decisao]
executar "Executar o passo"
validar "Validar o resultado"
escalar "Chamar quem responde" [forma: terminal]
fim "Concluído" [forma: terminal]
inicio > conferir
conferir > pronto
pronto > executar : sim
pronto > escalar : não
executar > validar
validar > fim
`,
};

export default model;
