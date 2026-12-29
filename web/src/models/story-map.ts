import type { Model } from "./types.ts";

// Modelo de grade (#444). Cada coluna é um passo da jornada; cada linha, uma release.
const model: Model = {
  id: "story-map",
  name: "Story map",
  hint: "Jornada em colunas, releases em linhas",
  stage: "requisitos",
  keywords: ["story map", "mapa de histórias", "release", "mvp", "jornada", "backlog", "grade"],
  code: `grade
titulo: Story map do editor
colunas: "Entrar", "Desenhar", "Compartilhar"
linhas: "Release 1", "Release 2"
h1 "Login com Google" [coluna: "Entrar", linha: "Release 1"]
h2 "Caixas e setas" [coluna: "Desenhar", linha: "Release 1"]
h3 "Link de leitura" [coluna: "Compartilhar", linha: "Release 1"]
h4 "Convite por e-mail" [coluna: "Entrar", linha: "Release 2"]
h5 "Código do diagrama" [coluna: "Desenhar", linha: "Release 2"]
h6 "Ícones" [coluna: "Desenhar", linha: "Release 2"]
h7 "Comentários" [coluna: "Compartilhar", linha: "Release 2"]
`,
};

export default model;
