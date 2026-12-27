// Painel "Estilo do diagrama" (docs/design/draw-v1, seção 5): aparece sem nada selecionado e vale
// para o quadro todo. Trocar uma chave só repinta; nós e grupos ficam onde estão.
import { Palette } from "lucide-react";
import { useState } from "react";

import { OUTE_STYLE, ROLES, STYLE_PRESETS, aspectsOf, teamStyle, type ResolvedStyle, type TeamStyle } from "../dsl";
import { Icon, OptionChip } from "../ui/components";
import { cn } from "../ui/cn";

const ROWS: { key: keyof ResolvedStyle; label: string; options: [string, string][] }[] = [
  { key: "color", label: "Cor", options: [["pastel", "Pastel"], ["strong", "Forte"], ["outline", "Contorno"]] },
  { key: "finish", label: "Acabamento", options: [["clean", "Limpo"], ["sketch", "Esboço"]] },
  { key: "font", label: "Tipo", options: [["inter", "Inter"], ["mono", "Mono"], ["handwritten", "Manuscrita"]] },
  { key: "connector", label: "Conector", options: [["elbow", "Cotovelo"], ["straight", "Reto"], ["arc", "Arco"]] },
  { key: "text", label: "Texto", options: [["s", "P"], ["m", "M"], ["l", "G"]] },
];

type Patch = Partial<ResolvedStyle> & { palette?: "oute" };

const sameAspects = (a: ResolvedStyle, b: ResolvedStyle) => (Object.keys(aspectsOf(b)) as (keyof ResolvedStyle)[]).every((k) => a[k] === b[k]);

/** Os estilos que o desenho pode adotar de uma vez: o do time e, se for outro, o "Padrão do Draw". */
const presetsOf = (team: TeamStyle): { id: "team" | "oute"; style: TeamStyle }[] =>
  team.name === OUTE_STYLE.name ? [{ id: "team", style: team }] : [{ id: "team", style: team }, { id: "oute", style: OUTE_STYLE }];

export const DiagramStylePanel = ({ style, waiting, onChange }: { style: ResolvedStyle & { palette?: "oute" }; waiting: boolean; onChange: (patch: Patch) => void }) => {
  const presets = presetsOf(teamStyle());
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
        className={cn("flex max-h-[calc(100vh-8.5rem)] w-62 flex-col gap-3 overflow-y-auto rounded-2xl border border-border bg-card p-3.5 max-md:max-h-[calc(100vh-16rem)]", !open && "max-md:hidden")}
      >
        <div>
          <h2 className="text-sm font-medium">Estilo do diagrama</h2>
          <p className="text-xs text-muted-foreground">Vale para o desenho todo. Clique num elemento para editá-lo.</p>
        </div>
        <div className="space-y-1.5">
          <h3 className="text-xs font-medium text-muted-foreground">Estilo do time</h3>
          <div role="radiogroup" aria-label="Estilo do time" className="flex flex-col gap-1">
            {presets.map(({ id, style: preset }) => {
              const on = (style.palette === "oute") === (id === "oute") && sameAspects(style, preset);
              return (
                <OptionChip
                  key={id}
                  role="radio"
                  selected={on}
                  aria-checked={on}
                  // Um só pedido: as cinco chaves e a paleta, para o desenho inteiro mudar junto.
                  onClick={() => !on && onChange({ ...aspectsOf(preset), palette: id === "oute" ? "oute" : undefined })}
                >
                  <span className="flex gap-0.5" aria-hidden="true">
                    {ROLES.map((r) => (
                      <span key={r} className="size-2.5 rounded-full" style={{ background: preset.palette[r].stroke }} />
                    ))}
                  </span>
                  <span className="truncate">{preset.name}</span>
                </OptionChip>
              );
            })}
          </div>
        </div>
        <div className="space-y-1.5">
          <h3 className="text-xs font-medium text-muted-foreground">Estilos prontos</h3>
          <div role="radiogroup" aria-label="Estilos prontos" className="flex flex-wrap gap-1">
            {STYLE_PRESETS.map((preset) => {
              const on = sameAspects(style, preset.style);
              // Um só pedido com as cinco chaves, sem paleta: ela continua a do desenho. Um Ctrl+Z desfaz tudo.
              return (
                <OptionChip key={preset.id} role="radio" selected={on} aria-checked={on} onClick={() => !on && onChange({ ...preset.style })}>
                  {preset.name}
                </OptionChip>
              );
            })}
          </div>
        </div>
        {waiting && <p role="status" className="text-xs text-muted-foreground">Carregando os ícones…</p>}
        {ROWS.map((row) => (
          <div key={row.key} className="space-y-1.5">
            <h3 className="text-xs font-medium text-muted-foreground">{row.label}</h3>
            <div role="radiogroup" aria-label={row.label} className="flex flex-wrap gap-1">
              {row.options.map(([value, label]) => {
                const on = style[row.key] === value;
                return (
                  <OptionChip key={value} role="radio" selected={on} aria-checked={on} onClick={() => !on && onChange({ [row.key]: value })}>
                    {label}
                  </OptionChip>
                );
              })}
            </div>
          </div>
        ))}
      </aside>
    </div>
  );
};
