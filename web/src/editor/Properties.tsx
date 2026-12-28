// Painel de propriedades do elemento selecionado (docs/design/draw-v1, seção 6): papel, traço,
// fundo, preenchimento, espessura, estilo do traço, bordas, opacidade, organizar (`Arrange.tsx`),
// camadas e ações.
import { ChevronDown, ChevronUp, ChevronsDown, ChevronsUp, Copy, MessageSquare, Trash } from "lucide-react";
import type { KeyboardEvent } from "react";
import { FOCUSABLE, wrapTab } from "../ui/keys";
import { canvasColor, type CanvasEngine, type EngineCommand, type EngineElement, type EngineStyle } from "../engine";
import { Button, Icon, OptionChip } from "../ui/components";
import { cn } from "../ui/cn";
import { Arrange } from "./Arrange";
import { editsDrawing } from "./panelKeys";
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

  // Com o foco na folha, o teclado é dela (#512): apagar e mover não chegam ao desenho, como no painel lateral; Tab e
  // Shift+Tab giram dentro (para fora, o foco cairia em controles cujas teclas chegam ao canvas); e Esc, a saída pelo
  // teclado, desfaz a seleção, o que fecha a folha sem deixar nada que um Delete apague.
  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key === "Escape") {
      e.stopPropagation();
      engine.select([]);
    } else if (e.key === "Tab" && !e.altKey && !e.ctrlKey && !e.metaKey) {
      const items = Array.from(e.currentTarget.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => el.getClientRects().length > 0);
      const wrap = wrapTab(items, document.activeElement as HTMLElement | null, e.shiftKey);
      if (!wrap) return;
      e.preventDefault();
      (wrap.to === "dialog" ? e.currentTarget : wrap.to).focus();
    } else if (editsDrawing(e.key)) e.stopPropagation();
  };

  return (
    // Até 760 px vira folha embaixo, como a Biblioteca (#205): "Caber na tela" já reserva a folha (`data-fit-cover="sheet"`).
    // `tabIndex={-1}`: no
    // WebKit o clique não dá foco a botão, e sem um ancestral que o receba o foco ficaria fora da folha.
    <aside aria-label="Propriedades do elemento" data-fit-cover="sheet" tabIndex={-1} onKeyDown={onKeyDown} className="flex max-h-[calc(100vh-8.5rem)] w-64 outline-none flex-col gap-5 overflow-y-auto rounded-4xl border border-border bg-card p-5 shadow-sm max-[760px]:fixed max-[760px]:inset-x-0 max-[760px]:bottom-0 max-[760px]:max-h-[55%] max-[760px]:w-auto max-[760px]:rounded-b-none max-[760px]:rounded-t-2xl max-[760px]:shadow-lg">
      <div>
        <h2 className="text-base font-medium">Propriedades</h2>
        <p className="text-xs text-muted-foreground">{selected.length === 1 ? "1 elemento" : `${selected.length} elementos`}</p>
      </div>

      <Section title="Papel">
        <div className="flex flex-wrap gap-1">
          {ROLES.map((r) => (
            <OptionChip key={r.id} selected={role === r.id} disabled={!canEdit} aria-pressed={role === r.id} onClick={() => onRole(ids, r.id as Role)} className="basis-[calc(50%-0.125rem)]">
              <span className="size-2.5 rounded-full" style={{ background: paint(r.stroke) }} />
              {r.label}
            </OptionChip>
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
            <Button key={cmd} type="button" variant="ghost" size="icon" aria-label={label} title={label} disabled={!canEdit} onClick={() => onCommand(cmd)}>
              <Icon icon={ico} />
            </Button>
          ))}
        </div>
      </Section>

      <Section title="Ações">
        <div className="flex gap-1">
          <Button type="button" variant="ghost" size="icon" aria-label="Duplicar" title="Duplicar (Ctrl+D)" disabled={!canEdit} onClick={() => onCommand("duplicate")}>
            <Icon icon={Copy} />
          </Button>
          {onComment && (
            <Button type="button" variant="ghost" size="icon" aria-label="Comentar" aria-pressed={commenting} title="Comentar neste ponto" onClick={onComment} className={cn(commenting && "bg-accent")}>
              <Icon icon={MessageSquare} />
            </Button>
          )}
          <Button type="button" variant="destructive" size="icon" aria-label="Excluir" title="Excluir (Delete)" disabled={!canEdit} onClick={() => onCommand("delete")}>
            <Icon icon={Trash} />
          </Button>
        </div>
      </Section>
    </aside>
  );
};
