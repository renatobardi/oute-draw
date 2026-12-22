// Peças do painel de propriedades: seção com título e botões de uma escolha só.
import type { ReactNode } from "react";

import { OptionChip } from "../ui/components";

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
          <OptionChip key={String(o.id)} role="radio" selected={on} aria-checked={on} disabled={disabled} onClick={() => onChange(o.id)}>
            {o.label}
          </OptionChip>
        );
      })}
    </div>
  );
}
