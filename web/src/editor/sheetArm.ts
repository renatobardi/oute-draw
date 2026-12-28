// Até 760 px a folha Propriedades deixa o clique passar por 0,6 s depois de uma seleção que inclui um nó do código: o segundo
// clique de um duplo clique no nome cairia nela (#485). Temporizador, não animação CSS: o WebKit sem tela não avança animação.
import { useEffect, useState } from "react";

export const SHEET_ARM_MS = 600;

/** `true` enquanto a folha deve deixar o clique passar. `selectionKey` identifica a seleção; `codeNode`, se ela inclui um nó do código. */
export const useSheetArm = (selectionKey: string, codeNode: boolean): boolean => {
  const [openFor, setOpenFor] = useState("");
  const armed = codeNode && openFor !== selectionKey;
  // Mudou ou esvaziou a seleção: a próxima vez que este nó for selecionado arma a janela de novo.
  useEffect(() => setOpenFor((open) => (open === selectionKey ? open : "")), [selectionKey]);
  useEffect(() => {
    if (!armed) return;
    const t = setTimeout(() => setOpenFor(selectionKey), SHEET_ARM_MS);
    return () => clearTimeout(t);
  }, [armed, selectionKey]);
  return armed;
};
