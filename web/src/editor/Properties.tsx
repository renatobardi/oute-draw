// Painel de propriedades do elemento selecionado (docs/design/draw-v1, seção 6): papel, traço,
// fundo, preenchimento, espessura, estilo do traço, bordas, opacidade, camadas e ações.
import { ChevronDown, ChevronUp, ChevronsDown, ChevronsUp, Copy, MessageSquare, Trash } from "lucide-react";
import type { ReactNode } from "react";

import { canvasColorFilter, type CanvasEngine, type EngineCommand, type EngineElement, type EngineStyle } from "../engine";
import { Icon } from "../ui/components";
import { cn } from "../ui/cn";
import { FILL_STYLES, FILL_SWATCHES, ROLES, STROKE_STYLES, STROKE_SWATCHES, STROKE_WIDTHS, roleOf, type Role, type Theme } from "./style";

const Section = ({ title, children }: { title: string; children: ReactNode }) => (
  <section className="space-y-2">
    <h3 className="text-xs font-medium text-muted-foreground">{title}</h3>
    {children}
  </section>
);

/** Botões de uma escolha só (Hachura · Cruzado · Sólido…). */
function Choice<T extends string | number>({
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

const Swatches = ({
  value,
  swatches,
  onChange,
  disabled,
  label,
  filter,
}: {
  value: string | undefined;
  swatches: { label: string; color: string }[];
  onChange: (c: string) => void;
  disabled?: boolean;
  label: string;
  filter: string | undefined;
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
          <span className="block size-full" style={{ background: s.color, filter }} />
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
}) => {
  const first = selected[0];
  const ids = selected.map((e) => e.id);
  const filter = canvasColorFilter(theme);
  const apply = (style: EngineStyle) => engine.setStyle(ids, style);
  const role = first ? roleOf(first) : null;
  const strokeWidth = first?.strokeWidth as 1 | 2 | 4 | undefined;
  const fillStyle = first?.fillStyle as (typeof FILL_STYLES)[number]["id"] | undefined;
  const strokeStyle = first?.strokeStyle as (typeof STROKE_STYLES)[number]["id"] | undefined;
  const rounded = !!first?.roundness;

  return (
    <aside aria-label="Propriedades do elemento" className="flex max-h-[calc(100vh-8.5rem)] w-64 flex-col gap-5 overflow-y-auto rounded-4xl border border-border bg-card p-5 shadow-sm">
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
              <span className="size-2.5 rounded-full" style={{ background: r.stroke, filter }} />
              {r.label}
            </button>
          ))}
        </div>
      </Section>

      <Section title="Traço livre">
        <Swatches label="Cor do traço" value={first?.strokeColor} filter={filter} swatches={STROKE_SWATCHES} disabled={!canEdit} onChange={(c) => apply({ strokeColor: c })} />
      </Section>

      <Section title="Fundo livre">
        <Swatches label="Cor de fundo" value={first?.backgroundColor} filter={filter} swatches={FILL_SWATCHES} disabled={!canEdit} onChange={(c) => apply({ backgroundColor: c })} />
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
            className="inline-flex size-9 items-center justify-center rounded-control bg-destructive/10 text-destructive hover:bg-destructive/15 disabled:opacity-40"
          >
            <Icon icon={Trash} />
          </button>
        </div>
      </Section>
    </aside>
  );
};
