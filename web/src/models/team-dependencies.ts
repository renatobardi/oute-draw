import type { Model } from "./types.ts";

// Modelo por código (#419): o mesmo código que se escreve no painel; a miniatura sai dele.
const model: Model = {
  id: "team-dependencies",
  order: 83,
  name: "Dependências entre times",
  hint: "Quem espera o quê de quem",
  stage: "planejar",
  keywords: ["times","dependências","equipes","entregas","prazos","planejamento"],
  // A segurança vem logo depois da plataforma no código, e a seta dela para o checkout deixa de dar a volta.
  code: `titulo: Dependências entre times
estilo direcao: direita
plat "Plataforma" [icone: usuarios, papel: destaque]
seg "Segurança" [icone: usuarios, papel: seguranca]
cat "Catálogo" [icone: usuarios, papel: servico]
chk "Checkout" [icone: usuarios, papel: servico]
app "Aplicativo" [icone: usuarios, papel: servico]
plat > cat : ambiente
plat > chk : ambiente
seg > chk : aprovação
cat > app : API v2, março
chk > app : API, abril`,
};

export default model;
