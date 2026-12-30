// Painel "Estilo do diagrama" (docs/design/draw-v1, seção 5): aparece sem nada selecionado e vale
// para o quadro todo. Trocar uma chave só repinta; nós e grupos ficam onde estão.
import { Palette } from "lucide-react";
import { useRef, useState } from "react";

import type { TeamStyleEntry } from "../api";
import { OUTE_STYLE, ROLES, STYLE_PRESETS, aspectsOf, type DiagramKind, type PaletteName, type ResolvedStyle, type View } from "../dsl";
import { Icon, OptionChip } from "../ui/components";
import { cn } from "../ui/cn";

const ROWS: { key: keyof ResolvedStyle; label: string; options: [string, string][] }[] = [
  { key: "color", label: "Cor", options: [["pastel", "Pastel"], ["strong", "Forte"], ["outline", "Contorno"]] },
  { key: "finish", label: "Acabamento", options: [["clean", "Limpo"], ["sketch", "Esboço"]] },
  { key: "font", label: "Tipo", options: [["inter", "Inter"], ["mono", "Mono"], ["handwritten", "Manuscrita"]] },
  { key: "connector", label: "Conector", options: [["elbow", "Cotovelo"], ["straight", "Reto"], ["arc", "Arco"]] },
  { key: "text", label: "Texto", options: [["s", "P"], ["m", "M"], ["l", "G"]] },
];

const VIEWS: [View, string][] = [["flat", "Plana"], ["isometric", "Isométrica"]];

type Patch = Partial<ResolvedStyle> & { palette?: PaletteName };

const sameAspects = (a: ResolvedStyle, b: ResolvedStyle) => (Object.keys(aspectsOf(b)) as (keyof ResolvedStyle)[]).every((k) => a[k] === b[k]);

/**
 * Os estilos que o desenho pode adotar de uma vez: a lista do time e, se nenhum deles se chama "Padrão do Draw",
 * o próprio "Padrão do Draw". Sem a lista (ainda chegando, ou a pessoa não a lê), só o "Padrão do Draw".
 */
const presetsOf = (team: readonly TeamStyleEntry[]): { id: string; style: ResolvedStyle & { name: string; palette: TeamStyleEntry["style"]["palette"] }; entry?: TeamStyleEntry }[] => [
  ...team.map((entry) => ({ id: entry.id, style: entry.style, entry })),
  ...(team.some((e) => e.name === OUTE_STYLE.name) ? [] : [{ id: "oute", style: OUTE_STYLE }]),
];

export const DiagramStylePanel = ({
  style,
  waiting,
  teamStyles,
  styleId,
  onPick,
  onChange,
  onView,
  viewBusy = false,
}: {
  style: ResolvedStyle & { palette?: PaletteName; view?: View; kind?: DiagramKind; hand?: boolean; mixed?: boolean };
  waiting: boolean;
  /** Os estilos do workspace. */
  teamStyles: readonly TeamStyleEntry[];
  /** O estilo que o desenho escolheu; vazio, ele segue o padrão. */
  styleId: string | null;
  /** Escolher um estilo da lista: guarda a escolha no desenho e repinta com ele. */
  onPick: (entry: TeamStyleEntry) => void;
  onChange: (patch: Patch) => void;
  /** A vista muda a projeção e refaz o layout: não é só repintar, e vale um passo do histórico. */
  onView: (view: View) => void;
  viewBusy?: boolean;
}) => {
  const presets = presetsOf(teamStyles);
  const chosen = styleId ?? teamStyles.find((e) => e.default)?.id ?? null;
  // Em tela estreita o painel cobriria o desenho: abre pelo botão.
  const [open, setOpen] = useState(false);
  // O botão que o ponteiro apertou; chegar por Tab desfaz. O `:focus-visible` não serve: o navegador o liga na própria tecla.
  const clicked = useRef<Element | null>(null);
  return (
    <div
      className="flex flex-col items-start gap-2"
      // O canvas cancela o Espaço no documento (é o "arrastar a tela"), e o botão em foco não seria acionado.
      // No botão que foi clicado a tecla segue: segurar Espaço depois de um clique continua arrastando a tela.
      onPointerDown={(e) => (clicked.current = (e.target as Element).closest("button"))}
      onKeyUp={(e) => e.key === "Tab" && (clicked.current = null)}
      onKeyDown={(e) => e.key === " " && e.target !== clicked.current && e.stopPropagation()}
    >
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
          <p className="text-xs text-muted-foreground">{style.hand ? "Vale para as formas com papel. Clique num elemento para editá-lo." : "Vale para o desenho todo. Clique num elemento para editá-lo."}</p>
        </div>
        {!style.hand && (
          <>
            <div className="space-y-1.5">
              <h3 className="text-xs font-medium text-muted-foreground">Estilo do time</h3>
              <div role="radiogroup" aria-label="Estilo do time" className="flex flex-col gap-1">
                {presets.map(({ id, style: preset, entry }) => {
                  const on = entry ? !style.palette && entry.id === chosen && sameAspects(style, preset) : style.palette === "oute" && sameAspects(style, preset);
                  return (
                    <OptionChip
                      key={id}
                      role="radio"
                      selected={on}
                      aria-checked={on}
                      // Um só pedido: as cinco chaves e a paleta, para o desenho inteiro mudar junto.
                      onClick={() => !on && (entry ? onPick(entry) : onChange({ ...aspectsOf(preset), palette: "oute" }))}
                    >
                      <span className="flex gap-0.5" aria-hidden="true">
                        {ROLES.map((r) => (
                          <span key={r} className="size-2.5 rounded-full" style={{ background: preset.palette[r].stroke }} />
                        ))}
                      </span>
                      <span className="truncate">{entry ? entry.name : preset.name}</span>
                    </OptionChip>
                  );
                })}
              </div>
            </div>
            <div className="space-y-1.5">
              <h3 className="text-xs font-medium text-muted-foreground">Estilos prontos</h3>
              <div role="radiogroup" aria-label="Estilos prontos" className="flex flex-wrap gap-1">
                {STYLE_PRESETS.map((preset) => {
                  // O Alto contraste está marcado enquanto a paleta dele vale, mesmo com Acabamento, Tipo ou Conector trocados; os outros, só fora dela.
                  const on = preset.palette ? style.palette === preset.palette : sameAspects(style, preset.style) && style.palette !== "contraste";
                  // Um só pedido com as cinco chaves. A paleta do desenho continua, salvo a do Alto contraste: ela entra
                  // com o estilo dele e sai com qualquer outro. Um Ctrl+Z desfaz tudo.
                  const palette = preset.palette ? { palette: preset.palette } : style.palette === "contraste" ? { palette: undefined } : {};
                  // Marcado com alguma chave trocada (só o Alto contraste), o clique volta ao estilo base.
                  const there = on && sameAspects(style, preset.style);
                  return (
                    <OptionChip key={preset.id} role="radio" selected={on} aria-checked={on} onClick={() => !there && onChange({ ...preset.style, ...palette })}>
                      {preset.name}
                    </OptionChip>
                  );
                })}
              </div>
            </div>
            <div className="space-y-1.5">
              <h3 className="text-xs font-medium text-muted-foreground">Vista</h3>
              <div role="radiogroup" aria-label="Vista" className="flex flex-wrap gap-1">
                {VIEWS.map(([value, label]) => {
                  const on = (style.view ?? "flat") === value;
                  return (
                    <OptionChip key={value} role="radio" selected={on} aria-checked={on} disabled={viewBusy || (!!style.kind && value === "isometric")} onClick={() => !on && onView(value)}>
                      {label}
                    </OptionChip>
                  );
                })}
              </div>
              {style.kind ? (
                <p className="text-xs text-muted-foreground">{{ sequence: "A sequência", swimlane: "A raia", table: "A tabela", grid: "A grade" }[style.kind]} não tem vista isométrica.</p>
              ) : (
                style.view === "isometric" && <p className="text-xs text-muted-foreground">Na vista isométrica as linhas seguem o layout: o Conector não as refaz.</p>
              )}
            </div>
          </>
        )}
        {style.palette === "contraste" && <p className="text-xs text-muted-foreground">O Alto contraste tem as próprias cores: a escolha de Cor não vale enquanto ele estiver ligado.</p>}
        {waiting && <p role="status" className="text-xs text-muted-foreground">Carregando os ícones…</p>}
        {ROWS.filter((row) => !style.hand || row.key === "color").map((row) => (
          <div key={row.key} className="space-y-1.5">
            <h3 className="text-xs font-medium text-muted-foreground">{row.label}</h3>
            <div role="radiogroup" aria-label={row.label} className="flex flex-wrap gap-1">
              {row.options.map(([value, label]) => {
                // Desenho à mão com pintura misturada: nenhuma cor marcada, e qualquer uma vale no clique.
                const on = !(style.mixed && row.key === "color") && style[row.key] === value;
                return (
                  <OptionChip
                    key={value}
                    role="radio"
                    selected={on}
                    aria-checked={on}
                    disabled={row.key === "color" && style.palette === "contraste"}
                    onClick={() => !on && onChange({ [row.key]: value })}
                  >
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
