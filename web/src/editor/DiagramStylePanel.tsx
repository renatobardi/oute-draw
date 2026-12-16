// Painel "Estilo do diagrama" (docs/design/draw-v1, seção 5): aparece sem nada selecionado e vale
// para o quadro todo. Trocar uma chave só repinta; nós e grupos ficam onde estão.
import { Palette } from "lucide-react";
import { useState } from "react";

import type { ResolvedStyle } from "../dsl";
import { Icon } from "../ui/components";
import { cn } from "../ui/cn";

const ROWS: { key: keyof ResolvedStyle; label: string; options: [string, string][] }[] = [
  { key: "color", label: "Cor", options: [["pastel", "Pastel"], ["strong", "Forte"], ["outline", "Contorno"]] },
  { key: "finish", label: "Acabamento", options: [["clean", "Limpo"], ["sketch", "Esboço"]] },
  { key: "font", label: "Tipo", options: [["inter", "Inter"], ["mono", "Mono"], ["handwritten", "Manuscrita"]] },
  { key: "connector", label: "Conector", options: [["elbow", "Cotovelo"], ["straight", "Reto"], ["arc", "Arco"]] },
  { key: "text", label: "Texto", options: [["s", "P"], ["m", "M"], ["l", "G"]] },
];

export const DiagramStylePanel = ({ style, waiting, onChange }: { style: ResolvedStyle; waiting: boolean; onChange: (patch: Partial<ResolvedStyle>) => void }) => {
  // Em tela estreita o painel cobriria o desenho: abre pelo botão.
  const [open, setOpen] = useState(false);
  return (
    <div className="flex flex-col items-start gap-2">
      <button
        type="button"
        aria-label="Estilo do diagrama"
        aria-expanded={open}
        title="Estilo do diagrama"
        onClick={() => setOpen((v) => !v)}
        className="inline-flex size-9 items-center justify-center rounded-control border border-border bg-card shadow-sm hover:bg-accent md:hidden"
      >
        <Icon icon={Palette} />
      </button>
      <aside
        aria-label="Estilo do diagrama"
        className={cn("flex max-h-[calc(100vh-8.5rem)] w-62 flex-col gap-3 overflow-y-auto rounded-2xl border border-border bg-card p-3.5", !open && "max-md:hidden")}
      >
        <div>
          <h2 className="text-sm font-medium">Estilo do diagrama</h2>
          <p className="text-xs text-muted-foreground">Vale para o quadro todo. Clique num elemento para editá-lo.</p>
        </div>
        {waiting && <p role="status" className="text-xs text-muted-foreground">Carregando os ícones…</p>}
        {ROWS.map((row) => (
          <div key={row.key} className="space-y-1.5">
            <h3 className="text-xs font-medium text-muted-foreground">{row.label}</h3>
            <div role="radiogroup" aria-label={row.label} className="flex flex-wrap gap-1">
              {row.options.map(([value, label]) => {
                const on = style[row.key] === value;
                return (
                  <button
                    key={value}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    onClick={() => !on && onChange({ [row.key]: value })}
                    className={cn(
                      "h-8 rounded-control border px-2.5 text-sm transition",
                      on ? "border-foreground/20 bg-background font-medium shadow-sm" : "border-transparent text-muted-foreground hover:bg-accent hover:text-foreground",
                    )}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </aside>
    </div>
  );
};
