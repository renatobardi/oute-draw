import type { Model } from "./types.ts";

// Modelo de grade (#444).
const model: Model = {
  id: "go-no-go",
  name: "Go/no-go",
  hint: "O que libera ou bloqueia o lançamento",
  stage: "entregar",
  keywords: ["go no-go", "lançamento", "release", "aprovação", "checklist", "gate", "grade"],
  code: `grade
titulo: Go/no-go do lançamento
colunas: "Pronto", "Com ressalva", "Bloqueia"
linhas: "Produto", "Engenharia", "Segurança"
k1 "Textos revisados" [coluna: "Pronto", linha: "Produto", icone: checklist]
k2 "Ajuda incompleta" [coluna: "Com ressalva", linha: "Produto", icone: alerta]
k3 "Testes verdes" [coluna: "Pronto", linha: "Engenharia", icone: teste]
k4 "Backup sem restauro" [coluna: "Bloqueia", linha: "Engenharia", icone: bloqueio, papel: destaque]
k5 "Auditoria feita" [coluna: "Pronto", linha: "Segurança", icone: escudo]
`,
};

export default model;
