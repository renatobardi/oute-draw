// O que o editor busca para abrir. O pacote de marcas é grande (MBs) e o desenho não depende dele: as
// imagens dos ícones já vêm nos arquivos da cena. Só esperam por ele o que lê ou escreve ícone de marca.
// Puro: sem DOM nem rede.

export const startLoad = <S, L>(
  sources: { scene: () => Promise<S>; library: () => Promise<L[]>; brands: () => Promise<unknown> },
  isMember: boolean,
) => ({
  /** O que o desenho precisa para aparecer. */
  ready: Promise.all([sources.scene(), isMember ? sources.library().catch((): L[] => []) : Promise.resolve<L[]>([])]),
  // Só para quem tem login: o convidado não tem código nem biblioteca. Sem o pacote, o editor segue só com os genéricos.
  brands: isMember ? sources.brands().then(() => undefined, () => undefined) : Promise.resolve(),
});
