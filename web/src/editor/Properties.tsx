// Painel de propriedades do elemento selecionado (docs/design/draw-v1, seção 6): papel, traço,
// fundo, preenchimento, espessura, estilo do traço, bordas, opacidade, organizar (`Arrange.tsx`),
// camadas e ações.
import { ChevronDown, ChevronUp, ChevronsDown, ChevronsUp, Copy, MessageSquare, Trash } from "lucide-react";
import { canvasColor, type CanvasEngine, type EngineCommand, type EngineElement, type EngineStyle } from "../engine";
import { Icon } from "../ui/components";
import { cn } from "../ui/cn";
import { Arrange } from "./Arrange";
import { Choice, Section } from "./panelParts";
import { FILL_STYLES, FILL_SWATCHES, ROLES, STROKE_STYLES, STROKE_SWATCHES, STROKE_WIDTHS, roleOf, type Role, type Theme } from "./style";

const Swatches = ({
  value,
  swatches,
  onChange,
  disabled,
  label,
  paint,
}: {
  value: string | undefined;
  swatches: { label: string; color: string }[];
  onChange: (c: string) => void;
  disabled?: boolean;
  label: string;
  /** A cor com que o canvas pinta esta. */
  paint: (color: string) => string;
}) => (
  <div role="radiogroup" aria-label={label} className="flex gap-2">
    {swatches.map((s) => {
      const on = s.color.toLowerCase() === value?.toLowerCase();
      return (
        <button
          key={s.label}
          type="button"
          role="radio"
          aria-checked={on}
          aria-label={s.label}
          title={s.label}
          disabled={disabled}
          onClick={() => onChange(s.color)}
          className={cn(
            "size-7 overflow-hidden rounded-full border border-foreground/15 transition hover:scale-105 disabled:opacity-40",
            on && "ring-2 ring-foreground ring-offset-2 ring-offset-card",
          )}
        >
          <span className="block size-full" style={{ background: paint(s.color) }} />
        </button>
      );
    })}
  </div>
);

export const Properties = ({
  engine,
  selected,
  theme,
  canEdit,
  commenting,
  onCommand,
  onComment,
  onRole,
  onLink,
}: {
  engine: CanvasEngine;
  selected: EngineElement[];
  theme: Theme;
  canEdit: boolean;
  commenting: boolean;
  onCommand: (c: EngineCommand) => void;
  /** Comentar no elemento; ausente para quem abre por link. */
  onComment?: () => void;
  /** Troca o papel: quem pinta segue o modo de cor do quadro. */
  onRole: (ids: string[], role: Role) => void;
  /** Abre a janela do link do elemento selecionado. */
  onLink: () => void;
}) => {
  const first = selected[0];
  const ids = selected.map((e) => e.id);
  const paint = (color: string) => canvasColor(theme, color);
  const apply = (style: EngineStyle) => engine.setStyle(ids, style);
  const role = first ? roleOf(first) : null;
  const strokeWidth = first?.strokeWidth as 1 | 2 | 4 | undefined;
  const fillStyle = first?.fillStyle as (typeof FILL_STYLES)[number]["id"] | undefined;
  const strokeStyle = first?.strokeStyle as (typeof STROKE_STYLES)[number]["id"] | undefined;
  const rounded = !!first?.roundness;

  return (
    // Até 760 px vira folha embaixo, como a Biblioteca (#205): "Caber na tela" já reserva a folha (`data-fit-cover="sheet"`).
    <aside aria-label="Propriedades do elemento" data-fit-cover="sheet" className="flex max-h-[calc(100vh-8.5rem)] w-64 flex-col gap-5 overflow-y-auto rounded-4xl border border-border bg-card p-5 shadow-sm max-[760px]:fixed max-[760px]:inset-x-0 max-[760px]:bottom-0 max-[760px]:max-h-[55%] max-[760px]:w-auto max-[760px]:rounded-b-none max-[760px]:rounded-t-2xl max-[760px]:shadow-lg">
      <div>
        <h2 className="text-base font-medium">Propriedades</h2>
        <p className="text-xs text-muted-foreground">{selected.length === 1 ? "1 elemento" : `${selected.length} elementos`}</p>
      </div>

      <Section title="Papel">
        <div className="flex flex-wrap gap-1">
          {ROLES.map((r) => (
            <button
              key={r.id}
              type="button"
              disabled={!canEdit}
              aria-pressed={role === r.id}
              onClick={() => onRole(ids, r.id as Role)}
              className={cn(
                "flex h-8 basis-[calc(50%-0.125rem)] items-center gap-2 rounded-control px-2 text-sm transition disabled:opacity-40",
                role === r.id ? "border border-foreground/20 bg-background font-medium shadow-sm" : "border border-transparent text-muted-foreground hover:bg-accent hover:text-foreground",
              )}
            >
              <span className="size-2.5 rounded-full" style={{ background: paint(r.stroke) }} />
              {r.label}
            </button>
          ))}
        </div>
      </Section>

      <Section title="Traço livre">
        <Swatches label="Cor do traço" value={first?.strokeColor} paint={paint} swatches={STROKE_SWATCHES} disabled={!canEdit} onChange={(c) => apply({ strokeColor: c })} />
      </Section>

      <Section title="Fundo livre">
        <Swatches label="Cor de fundo" value={first?.backgroundColor} paint={paint} swatches={FILL_SWATCHES} disabled={!canEdit} onChange={(c) => apply({ backgroundColor: c })} />
      </Section>

      <Section title="Preenchimento">
        <Choice label="Preenchimento" value={fillStyle} options={FILL_STYLES} disabled={!canEdit} onChange={(v) => apply({ fillStyle: v })} />
      </Section>

      <Section title="Espessura">
        <Choice label="Espessura" value={strokeWidth} options={STROKE_WIDTHS} disabled={!canEdit} onChange={(v) => apply({ strokeWidth: v })} />
      </Section>

      <Section title="Estilo do traço">
        <Choice label="Estilo do traço" value={strokeStyle} options={STROKE_STYLES} disabled={!canEdit} onChange={(v) => apply({ strokeStyle: v })} />
      </Section>

      <Section title="Bordas">
        <Choice
          label="Bordas"
          value={rounded ? "round" : "sharp"}
          options={[
            { id: "sharp", label: "Retas" },
            { id: "round", label: "Arredondadas" },
          ]}
          disabled={!canEdit}
          onChange={(v) => apply({ roundness: v === "round" ? { type: 3 } : null })}
        />
      </Section>

      <Section title="Opacidade">
        <input
          type="range"
          min={0}
          max={100}
          step={1}
          aria-label="Opacidade"
          disabled={!canEdit}
          value={first?.opacity ?? 100}
          onChange={(e) => apply({ opacity: Number(e.target.value) })}
          className="w-full accent-foreground disabled:opacity-40"
        />
      </Section>

      <Arrange engine={engine} selected={selected} canEdit={canEdit} onCommand={onCommand} onLink={onLink} />

      <Section title="Camadas">
        <div className="flex gap-1">
          {(
            [
              ["bringToFront", ChevronsUp, "Trazer para o topo"],
              ["bringForward", ChevronUp, "Trazer para frente"],
              ["sendBackward", ChevronDown, "Enviar para trás"],
              ["sendToBack", ChevronsDown, "Enviar para o fundo"],
            ] as const
          ).map(([cmd, ico, label]) => (
            <button
              key={cmd}
              type="button"
              aria-label={label}
              title={label}
              disabled={!canEdit}
              onClick={() => onCommand(cmd)}
              className="inline-flex size-9 items-center justify-center rounded-control hover:bg-accent disabled:opacity-40"
            >
              <Icon icon={ico} />
            </button>
          ))}
        </div>
      </Section>

      <Section title="Ações">
        <div className="flex gap-1">
          <button type="button" aria-label="Duplicar" title="Duplicar (Ctrl+D)" disabled={!canEdit} onClick={() => onCommand("duplicate")} className="inline-flex size-9 items-center justify-center rounded-control hover:bg-accent disabled:opacity-40">
            <Icon icon={Copy} />
          </button>
          {onComment && (
            <button
              type="button"
              aria-label="Comentar"
              aria-pressed={commenting}
              title="Comentar neste ponto"
              onClick={onComment}
              className={cn("inline-flex size-9 items-center justify-center rounded-control hover:bg-accent", commenting && "bg-accent")}
            >
              <Icon icon={MessageSquare} />
            </button>
          )}
          <button
            type="button"
            aria-label="Excluir"
            title="Excluir (Delete)"
            disabled={!canEdit}
            onClick={() => onCommand("delete")}
            className="inline-flex size-9 items-center justify-center rounded-control bg-destructive/10 text-destructive-ink hover:bg-destructive/15 disabled:opacity-40"
          >
            <Icon icon={Trash} />
          </button>
        </div>
      </Section>
    </aside>
  );
};
