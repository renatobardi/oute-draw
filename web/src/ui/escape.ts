// Esc com mais de uma janela aberta: só a de cima responde. Sem isso, a pergunta "Revogar este link?" aberta
// sobre "Compartilhar" fechava as duas de uma vez (#237).
import { useEffect, useRef } from "react";

/** Quem está aberto, do mais antigo ao mais novo. O último é o de cima. */
const open: symbol[] = [];

/** Põe uma janela no topo; devolve quem a tira. Separado do gancho para o teste rodar sem DOM. */
export const pushEscape = (): { isTop: () => boolean; leave: () => void } => {
  const me = Symbol("escape");
  open.push(me);
  return {
    isTop: () => open[open.length - 1] === me,
    leave: () => {
      const at = open.indexOf(me);
      if (at >= 0) open.splice(at, 1);
    },
  };
};

/**
 * Fecha com Esc. A biblioteca de canvas trata o Esc no documento (tira a seleção) antes de um
 * `<dialog>` aberto conseguir fechar, então este ouvinte pega o Esc primeiro (captura, na janela).
 * `onClose` fica numa referência: trocar a função a cada desenho não devolve esta janela ao topo.
 */
export const useEscape = (isOpen: boolean, onClose: () => void) => {
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    if (!isOpen) return;
    const entry = pushEscape();
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || !entry.isTop()) return;
      e.stopPropagation();
      // Sem isto, o navegador ainda fecharia um `<dialog>` por conta própria depois deste ouvinte. Como a janela
      // de cima já saiu do DOM nessa hora, quem ele fecharia é a de trás.
      e.preventDefault();
      close.current();
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      entry.leave();
    };
  }, [isOpen]);
};
