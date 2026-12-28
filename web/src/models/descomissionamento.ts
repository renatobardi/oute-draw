import type { Model } from "./types.ts";

// Modelo por código (#420): a miniatura de "Novo desenho" sai do próprio código.
const model: Model = {
  id: "descomissionamento",
  name: "Descomissionamento",
  hint: "Avisar, migrar, arquivar e desligar",
  stage: "operar-encerrar",
  keywords: ["descomissionamento", "desligar", "migrar", "arquivar", "encerrar", "legado", "revogar"],
  code: `titulo: Descomissionamento
estilo direcao: direita
inv "Listar quem usa" [icone: usuarios, papel: externo]
grupo "Migrar" papel: servico {
  avi "Avisar"
  mig "Mover clientes"
  arq "Arquivar dados" [icone: disco, papel: dados]
}
ler "Só leitura" [icone: cadeado, papel: mensageria]
off "Desligar" [icone: nuvem, papel: seguranca]
lim "Revogar chaves" [icone: chave, papel: seguranca]
inv > avi > mig > arq > ler > off > lim
ler --> mig : alguém ainda usa
`,
};

export default model;
