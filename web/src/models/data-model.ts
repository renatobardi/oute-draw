import type { Model } from "./types.ts";

// Modelo de tabela (#443): entidade-relação, com campos e cardinalidade. O id, o nome e a frase são os de antes, porque
// o cartão do canvas vazio e a galeria já os mostram.
// Desenho salvo com o modelo antigo são elementos e não muda. `baixo`: para a direita, ficava largo demais para o celular.
const model: Model = {
  id: "data-model",
  order: 40,
  name: "Modelo de dados",
  hint: "Entidades e relações",
  stage: "desenhar",
  keywords: ["dados", "entidades", "tabelas", "relações", "banco", "er", "entidade-relação", "campos"],
  code: `tabela
estilo direcao: baixo
titulo: Modelo de dados

usuario "Usuário" { id: uuid chave; nome: texto; email: texto }
desenho "Desenho" { id: uuid chave; titulo: texto; dono: uuid ref }
versao "Versão" { id: uuid chave; desenho: uuid ref; criada: data }
comentario "Comentário" { id: uuid chave; desenho: uuid ref; autor: uuid ref }

usuario 1 > * desenho : cria
desenho 1 > 1..* versao : guarda
desenho 1 > 0..* comentario : recebe
usuario 1 > 0..* comentario : escreve
`,
};

export default model;
