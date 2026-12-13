// Com uma janela aberta, o teclado e a área de transferência não podem chegar ao canvas, que os
// escuta no documento. Sem DOM nos imports: o teste roda isto direto no Node.

const EVENTS = ["keydown", "cut", "paste"] as const;

/**
 * Barra o que nasce fora da janela: o foco cai no `body` quando o botão em uso é desabilitado.
 * O que nasce dentro dela é parado pelo próprio `Dialog`. Devolve quem desfaz.
 */
export const guardOutside = (root: Pick<Window, "addEventListener" | "removeEventListener">, dialog: Pick<Node, "contains">) => {
  const stop = (e: Event) => {
    if (!dialog.contains(e.target as Node)) e.stopPropagation();
  };
  for (const type of EVENTS) root.addEventListener(type, stop, true);
  return () => {
    for (const type of EVENTS) root.removeEventListener(type, stop, true);
  };
};
