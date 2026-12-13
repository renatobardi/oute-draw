// Menu de contexto do canvas, no DS. Abre com o botão direito (ou o toque longo que o navegador
// converte em menu de contexto) sobre o desenho. Os itens agem sobre a seleção; o atalho aparece
// como dica, para quem usa teclado.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

import { cn } from "../ui/cn";
import { useEscape } from "./Chrome";

export interface ContextItem {
  label: string;
  hint?: string;
  onSelect: () => void;
  disabled?: boolean;
  destructive?: boolean;
  separatorBefore?: boolean;
}

const MARGIN = 8;

export const ContextMenu = ({ at, items, onClose }: { at: { x: number; y: number }; items: ContextItem[]; onClose: () => void }) => {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState(at);

  // Esc fecha o menu antes de o canvas (que cancela Esc no documento) ver a tecla.
  const close = useCallback(() => onClose(), [onClose]);
  useEscape(true, close);

  // Dentro da tela: o menu não sai pela borda direita nem pela de baixo.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const box = el.getBoundingClientRect();
    setPos({
      x: Math.max(MARGIN, Math.min(at.x, window.innerWidth - box.width - MARGIN)),
      y: Math.max(MARGIN, Math.min(at.y, window.innerHeight - box.height - MARGIN)),
    });
  }, [at]);

  // Clicar fora fecha. Captura, para vencer o canvas, que trata o ponteiro no próprio evento.
  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) close();
    };
    document.addEventListener("pointerdown", onDown, true);
    return () => document.removeEventListener("pointerdown", onDown, true);
  }, [close]);

  return (
    <div
      ref={ref}
      role="menu"
      aria-label="Ações do desenho"
      onContextMenu={(e) => e.preventDefault()}
      style={{ left: pos.x, top: pos.y }}
      className="fixed z-50 min-w-60 rounded-2xl border border-border bg-popover p-1.5 text-popover-foreground shadow-lg"
    >
      {items.map((item, i) => (
        <div key={item.label + i}>
          {item.separatorBefore && <div role="separator" className="my-1 h-px bg-border" />}
          <button
            type="button"
            role="menuitem"
            disabled={item.disabled}
            onClick={() => {
              onClose();
              // Depois que o menu saiu da tela: a colagem da biblioteca só vale com o canvas sob o ponteiro.
              setTimeout(item.onSelect, 0);
            }}
            className={cn(
              "flex w-full items-center justify-between gap-6 rounded-xl px-3 py-2 text-left text-sm hover:bg-accent disabled:pointer-events-none disabled:opacity-40",
              item.destructive && "text-destructive hover:bg-destructive/10",
            )}
          >
            <span>{item.label}</span>
            {item.hint && <kbd className="font-sans text-xs text-muted-foreground">{item.hint}</kbd>}
          </button>
        </div>
      ))}
    </div>
  );
};
