/**
 * Roda a ação de um item de menu. O padrão é depois que o menu saiu da tela, porque a colagem da biblioteca
 * só vale com o canvas sob o ponteiro. `inGesture` roda na hora, dentro do clique: o Safari só deixa
 * escrever na área de transferência assim.
 */
export const runItem = (item: { onSelect: () => void; inGesture?: boolean }, later: (run: () => void) => void = (run) => setTimeout(run, 0)): void => {
  if (item.inGesture) item.onSelect();
  else later(item.onSelect);
};
