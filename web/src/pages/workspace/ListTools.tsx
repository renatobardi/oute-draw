// O que as listas do workspace têm em comum (#497): o campo de busca, o botão que abre a ordem e os
// filtros, e o vazio, com o "Nada encontrado" de quando a busca ou o filtro não acha.
import { Search, SlidersHorizontal, type LucideIcon } from "lucide-react";
import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";

import { cn } from "../../ui/cn";
import { Button, Icon, Input, Label, MENU_SURFACE, Select } from "../../ui/components";

export const Empty = ({ icon, title, text, action }: { icon: LucideIcon; title: string; text?: string; action?: { label: string; onClick: () => void } }) => (
  <div className="flex flex-col items-center gap-2.5 px-6 py-16 text-center">
    <span className="flex size-12 items-center justify-center rounded-full bg-muted">
      <Icon icon={icon} size={20} />
    </span>
    <span className="font-semibold">{title}</span>
    {text && <span className="text-muted-foreground [overflow-wrap:anywhere]">{text}</span>}
    {action && (
      <Button variant="outline" size="sm" onClick={action.onClick}>
        {action.label}
      </Button>
    )}
  </div>
);

/** A lista que a busca ou o filtro esvaziou: com texto digitado, limpa a busca; sem, os filtros. */
export const NoMatch = ({ query, text, onClearQuery, onClearFilters }: { query: string; text?: string; onClearQuery: () => void; onClearFilters: () => void }) => (
  <Empty
    icon={Search}
    title="Nada encontrado"
    text={text}
    action={query.trim() ? { label: "Limpar busca", onClick: onClearQuery } : { label: "Limpar filtros", onClick: onClearFilters }}
  />
);

export const SearchField = ({ value, onChange, label, placeholder, className }: { value: string; onChange: (value: string) => void; label: string; placeholder?: string; className?: string }) => (
  <div className={cn("relative", className)}>
    <Icon icon={Search} className="pointer-events-none absolute left-3 top-2.5 text-muted-foreground" />
    <Input
      type="search"
      className="!pl-9"
      placeholder={placeholder ?? label}
      aria-label={label}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      onKeyDown={(e) => {
        // Com texto, o Esc só apaga o texto: não fecha o que estiver em volta (o menu do celular).
        if (e.key !== "Escape" || !value) return;
        e.preventDefault();
        e.stopPropagation();
        onChange("");
      }}
    />
  </div>
);

export const ToolField = ({ label, children }: { label: string; children: ReactNode }) => (
  <Label className="flex flex-col gap-1.5">
    {label}
    {children}
  </Label>
);

export const ToolSelect = ({ label, value, options, onChange }: { label: string; value: string; options: readonly (readonly [value: string, label: string])[]; onChange: (value: string) => void }) => (
  <ToolField label={label}>
    <Select value={value} onChange={(e) => onChange(e.target.value)}>
      {options.map(([v, text]) => (
        <option key={v} value={v}>
          {text}
        </option>
      ))}
    </Select>
  </ToolField>
);

const LABEL = "Ordenar e filtrar";

/**
 * O botão "Ordenar e filtrar" (ou o `label` de quem não tem ordem) e os campos que quem usa passa. Não é uma janela modal:
 * fecha pelo próprio botão, por Esc, por clique fora e quando o Tab sai dele. `active` é quantas
 * escolhas estão fora do padrão.
 */
export const ListTools = ({ active = 0, label = LABEL, children }: { active?: number; label?: string; children: ReactNode }) => {
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const id = useId();
  const trigger = () => wrap.current?.querySelector("button");

  // Posição fixa sob o botão, dentro da janela: a 390 px o botão fica perto das duas bordas.
  const place = () => {
    const el = panel.current;
    const at = trigger()?.getBoundingClientRect();
    if (!el || !at) return;
    el.style.maxHeight = `${Math.max(window.innerHeight - at.bottom - 12, 160)}px`;
    el.style.top = `${at.bottom + 4}px`;
    el.style.left = `${Math.max(8, Math.min(at.right - el.offsetWidth, window.innerWidth - el.offsetWidth - 8))}px`;
  };
  useLayoutEffect(() => {
    if (open) panel.current?.querySelector<HTMLElement>("select, input")?.focus({ preventScroll: true });
  }, [open]);
  // Depois de cada escolha a página pode mudar de altura e levar o botão junto.
  useLayoutEffect(() => {
    if (open) place();
  });

  useEffect(() => {
    if (!open) return;
    const outside = (e: Event) => {
      if (!wrap.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", outside);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      document.removeEventListener("pointerdown", outside);
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [open]);

  const onKeyDown = (e: KeyboardEvent) => {
    if (!open || e.key !== "Escape") return;
    e.preventDefault();
    e.stopPropagation();
    setOpen(false);
    trigger()?.focus();
  };

  return (
    <div
      ref={wrap}
      className="inline-flex shrink-0"
      onKeyDown={onKeyDown}
      onBlur={(e) => {
        // Sem destino (um clique que não leva foco) quem decide é o `pointerdown`.
        if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget as Node)) setOpen(false);
      }}
    >
      <Button variant="outline" size="sm" aria-label={active ? `${label} (${active} em uso)` : label} title={label} aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => setOpen((o) => !o)}>
        <Icon icon={SlidersHorizontal} />
        <span className="hidden lg:inline">{label}</span>
        {active > 0 && (
          <span aria-hidden="true" className="rounded-full bg-primary px-1.5 text-xs leading-4 text-primary-foreground">
            {active}
          </span>
        )}
      </Button>
      {open && (
        <div ref={panel} id={id} role="group" aria-label={label} className={cn("fixed z-20 flex w-64 max-w-[calc(100vw-1rem)] flex-col gap-3 overflow-y-auto text-left !p-3", MENU_SURFACE)}>
          {children}
        </div>
      )}
    </div>
  );
};
