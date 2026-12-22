// Menu de contexto do canvas, no DS. Abre com o botão direito ou o toque longo sobre o desenho (pelo
// evento `contextmenu` do navegador ou, no toque, quando o menu oculto da biblioteca aparece). Os itens agem sobre a seleção; o atalho aparece
// como dica, para quem usa teclado. Teclado: setas, Home e End andam entre os itens habilitados.
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";

import { cn } from "../ui/cn";
import { MENU_SURFACE, MenuItem } from "../ui/components";
import { focusCanvasRoot } from "../engine";
import { useEscape } from "./Chrome";
import { runItem } from "./runItem";

export interface ContextItem {
  label: string;
  hint?: string;
  onSelect: () => void;
  disabled?: boolean;
  destructive?: boolean;
  separatorBefore?: boolean;
  /** Roda dentro do clique: o Safari só deixa escrever na área de transferência assim. */
  inGesture?: boolean;
}

const MARGIN = 8;

export const ContextMenu = ({ at, items, onClose }: { at: { x: number; y: number }; items: ContextItem[]; onClose: () => void }) => {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState(at);

  // Fechar pelo teclado devolve o foco ao canvas: sem isso, os atalhos de copiar e colar ficam mudos.
  // Esc fecha antes de o canvas (que cancela Esc no documento) ver a tecla.
  const dismiss = useCallback(() => {
    focusCanvasRoot();
    onClose();
  }, [onClose]);
  useEscape(true, dismiss);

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

  // O foco vai para o primeiro item habilitado: quem usa teclado já está no menu.
  // Depois da biblioteca: o menu de contexto dela, oculto, também toma o foco ao abrir.
  useEffect(() => {
    const t = window.setTimeout(() => enabledItems(ref.current)[0]?.focus(), 0);
    return () => window.clearTimeout(t);
  }, []);

  // Clicar fora fecha. Captura, para vencer o canvas, que trata o ponteiro no próprio evento.
  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) onClose();
    };
    document.addEventListener("pointerdown", onDown, true);
    return () => document.removeEventListener("pointerdown", onDown, true);
  }, [onClose]);

  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    // As teclas do menu não chegam ao canvas: sem isso, a biblioteca move o elemento selecionado com as
    // setas e abre a edição de texto com Enter.
    e.stopPropagation();
    const list = enabledItems(ref.current);
    const at = list.indexOf(document.activeElement as HTMLButtonElement);
    const move = (i: number) => {
      e.preventDefault();
      list[(i + list.length) % list.length]?.focus();
    };
    if (e.key === "ArrowDown") move(at + 1);
    else if (e.key === "ArrowUp") move(at < 0 ? list.length - 1 : at - 1);
    else if (e.key === "Home") move(0);
    else if (e.key === "End") move(list.length - 1);
    else if (e.key === "Tab") {
      e.preventDefault();
      dismiss();
    }
  };

  return (
    <div
      ref={ref}
      role="menu"
      aria-label="Ações do desenho"
      onContextMenu={(e) => e.preventDefault()}
      // Clique num item (inclusive desativado ou separador) não tira o foco do menu: as setas continuam nele.
      onMouseDown={(e) => e.preventDefault()}
      onKeyDown={onKeyDown}
      style={{ left: pos.x, top: pos.y }}
      className={cn("fixed z-50 max-h-[calc(100dvh-16px)] min-w-60 overflow-y-auto", MENU_SURFACE)}
    >
      {items.map((item, i) => (
        <div key={item.label + i}>
          {item.separatorBefore && <div role="separator" className="my-1 h-px bg-border" />}
          <MenuItem
            disabled={item.disabled}
            destructive={item.destructive}
            hint={item.hint}
            onClick={() => {
              focusCanvasRoot();
              onClose();
              runItem(item);
            }}
          >
            <span>{item.label}</span>
          </MenuItem>
        </div>
      ))}
    </div>
  );
};

const enabledItems = (root: HTMLElement | null) =>
  Array.from(root?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)') ?? []);
