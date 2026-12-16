// O que o editor busca para abrir. O desenho não depende do pacote de marcas (MBs) nem dos ícones
// do time: as imagens dos ícones já vêm nos arquivos da cena. Só espera por eles o que lê ou
// escreve ícone.
// Puro: sem DOM nem rede.

export const startLoad = <S, L>(
  sources: { scene: () => Promise<S>; library: () => Promise<L[]>; icons: () => Promise<unknown> },
  isMember: boolean,
) => ({
  /** O que o desenho precisa para aparecer. */
  ready: Promise.all([sources.scene(), isMember ? sources.library().catch((): L[] => []) : Promise.resolve<L[]>([])]),
  // Só para quem tem login: o convidado não tem código nem biblioteca. Sem eles, o editor segue só com os genéricos.
  icons: isMember ? sources.icons().then(() => undefined, () => undefined) : Promise.resolve(),
});

/**
 * Faz `run` depois do pacote de marcas. `waiting` recebe +1 já e -1 quando termina, mesmo com erro:
 * a soma é quantos pedidos ainda esperam, que é o que a tela mostra.
 */
export const afterIcons = (icons: Promise<void>, waiting: (delta: 1 | -1) => void, run: () => void) => {
  waiting(1);
  return icons.then(run).finally(() => waiting(-1));
};
