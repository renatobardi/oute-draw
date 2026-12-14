// Peças do painel de propriedades: seção com título e botões de uma escolha só.
import type { ReactNode } from "react";

import { cn } from "../ui/cn";

export const Section = ({ title, children }: { title: string; children: ReactNode }) => (
  <section className="space-y-2">
    <h3 className="text-xs font-medium text-muted-foreground">{title}</h3>
    {children}
  </section>
);

/** Botões de uma escolha só (Hachura · Cruzado · Sólido…). */
export function Choice<T extends string | number>({
  value,
  options,
  onChange,
  disabled,
  label,
}: {
  value: T | undefined;
  options: readonly { id: T; label: string }[];
  onChange: (v: T) => void;
  disabled?: boolean;
  label: string;
}) {
  return (
    <div role="radiogroup" aria-label={label} className="flex flex-wrap gap-1">
      {options.map((o) => {
        const on = o.id === value;
        return (
          <button
            key={String(o.id)}
            type="button"
            role="radio"
            aria-checked={on}
            disabled={disabled}
            onClick={() => onChange(o.id)}
            className={cn(
              "h-8 rounded-control border px-2.5 text-sm transition disabled:pointer-events-none disabled:opacity-40",
              on ? "border-foreground/20 bg-background font-medium shadow-sm" : "border-transparent text-muted-foreground hover:bg-accent hover:text-foreground",
            )}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}
