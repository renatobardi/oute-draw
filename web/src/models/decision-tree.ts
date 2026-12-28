import type { Model } from "./types.ts";

// Modelo por código (#426): o losango (`forma: decisao`) marca cada ramo e a elipse (`forma: terminal`), início e fim.
const model: Model = {
  id: "decision-tree",
  name: "Árvore de decisão",
  hint: "Perguntas que levam a um resultado",
  stage: "decidir-proteger",
  keywords: ["árvore", "decisão", "perguntas", "critério", "escolha", "sim", "não"],
  code: `estilo direcao: direita
inicio "Nova ideia" [forma: terminal]
valor "Dá valor ao cliente?" [forma: decisao]
custo "Cabe no prazo?" [forma: decisao]
fazer "Fazer agora" [forma: terminal]
depois "Deixar para depois" [forma: terminal]
descartar "Descartar" [forma: terminal]
inicio > valor
valor > custo : sim
valor > descartar : não
custo > fazer : sim
custo > depois : não
`,
};

export default model;
