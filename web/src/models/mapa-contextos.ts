import type { Model } from "./types.ts";

// Modelo por código (#421): a seta vai de quem fornece para quem consome, com o padrão de relação no nome.
// O gateway vem primeiro no código para a seta dele não dar a volta.
const model: Model = {
  id: "mapa-contextos",
  name: "Mapa de contextos",
  hint: "Os contextos do domínio e como se falam",
  stage: "desenhar",
  keywords: ["ddd", "context map", "contexto delimitado", "bounded context", "domínio", "integração"],
  code: `titulo: Mapa de contextos
estilo direcao: direita
gat "Gateway" [legenda: "Externo", papel: externo]
cat "Catálogo" [legenda: "Apoio", papel: servico]
cli "Clientes" [legenda: "Apoio", papel: servico]
ped "Pedidos" [legenda: "Principal", papel: destaque]
pag "Pagamento" [legenda: "Apoio", papel: servico]
ent "Entrega" [legenda: "Apoio", papel: servico]
cat > ped : linguagem publicada
cli > ped : cliente e fornecedor
ped > pag : parceria
gat > pag : anticorrupção
ped --> ent : eventos
`,
};

export default model;
