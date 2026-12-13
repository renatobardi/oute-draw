// Menu de ações (botão + lista), com teclado: setas, Home/End, Esc devolve o foco ao botão.
import { Ellipsis, type LucideIcon } from "lucide-react";
import { Fragment, useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";

import { cn } from "../../ui/cn";
import { Button, Icon } from "../../ui/components";

export interface MenuEntry {
  label: string;
  onSelect: () => void;
  icon?: LucideIcon;
  destructive?: boolean;
  /** Título de grupo mostrado antes deste item (ex.: "Mover para coleção"). */
  heading?: string;
  indent?: boolean;
  separated?: boolean;
}

export const ActionsMenu = ({ label, items }: { label: string; items: MenuEntry[] }) => {
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const id = useId();

  const trigger = () => wrap.current?.querySelector("button");
  const entries = () => Array.from(list.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? []);
  const close = (refocus: boolean) => {
    setOpen(false);
    if (refocus) trigger()?.focus();
  };

  // Posição fixa: a lista não é cortada pela tabela nem pelo fim da página.
  useLayoutEffect(() => {
    if (!open || !list.current) return;
    const at = trigger()!.getBoundingClientRect();
    const el = list.current;
    const height = el.offsetHeight;
    const below = window.innerHeight - at.bottom - 8;
    const above = at.top - 8;
    const up = height > below && above > below;
    el.style.maxHeight = `${Math.max(up ? above : below, 120) - 4}px`;
    el.style.top = up ? `${Math.max(8, at.top - el.offsetHeight - 4)}px` : `${at.bottom + 4}px`;
    el.style.left = `${Math.max(8, at.right - el.offsetWidth)}px`;
    el.style.visibility = "visible";
    entries()[0]?.focus({ preventScroll: true });
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const outside = (e: Event) => {
      if (!wrap.current?.contains(e.target as Node)) setOpen(false);
    };
    const moved = () => setOpen(false);
    const scrolled = (e: Event) => {
      if (!list.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", outside);
    window.addEventListener("resize", moved);
    window.addEventListener("scroll", scrolled, true);
    return () => {
      document.removeEventListener("pointerdown", outside);
      window.removeEventListener("resize", moved);
      window.removeEventListener("scroll", scrolled, true);
    };
  }, [open]);

  const onKeyDown = (e: KeyboardEvent) => {
    if (!open) return;
    const all = entries();
    const at = all.indexOf(document.activeElement as HTMLButtonElement);
    const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: all.length - 1 }[e.key];
    if (to !== undefined) {
      e.preventDefault();
      all[(to + all.length) % all.length]?.focus();
    } else if (e.key === "Escape") {
      e.preventDefault();
      close(true);
    } else if (e.key === "Tab") {
      // O foco volta ao botão e o Tab segue dali.
      close(true);
    }
  };

  return (
    <div ref={wrap} className="inline-flex" onKeyDown={onKeyDown}>
      <Button
        variant="ghost"
        size="sm"
        className="!size-8 !px-0"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen((o) => !o)}
      >
        <Icon icon={Ellipsis} />
      </Button>
      {open && (
        <div
          ref={list}
          id={id}
          role="menu"
          aria-label={label}
          className="invisible fixed z-20 flex w-56 flex-col overflow-y-auto rounded-xl bg-popover p-1 text-left text-popover-foreground shadow-lg ring-1 ring-foreground/10"
        >
          {items.map((item, i) => (
            <Fragment key={`${i}-${item.label}`}>
              {item.separated && <div role="separator" className="my-1 h-px shrink-0 bg-border" />}
              {item.heading && <div className="px-2 pb-0.5 pt-1.5 text-xs text-muted-foreground">{item.heading}</div>}
              <button
                type="button"
                role="menuitem"
                tabIndex={-1}
                className={cn(
                  "flex min-h-8 shrink-0 items-center gap-2 rounded-md px-2 text-left text-sm outline-none hover:bg-muted focus-visible:bg-muted",
                  item.indent && "pl-8",
                  item.destructive && "text-destructive",
                )}
                onClick={() => {
                  close(true);
                  item.onSelect();
                }}
              >
                {item.icon && <Icon icon={item.icon} />}
                <span className="truncate">{item.label}</span>
              </button>
            </Fragment>
          ))}
        </div>
      )}
    </div>
  );
};
