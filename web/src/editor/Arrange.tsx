// Seções do painel de propriedades que dependem do que está selecionado: organizar (grupo, trava,
// link, inverter), alinhar e distribuir, pontas de seta e texto. Todas funcionam com mouse e toque.
import {
  AlignCenter,
  AlignCenterHorizontal,
  AlignCenterVertical,
  AlignEndHorizontal,
  AlignVerticalJustifyCenter,
  AlignVerticalJustifyEnd,
  AlignVerticalJustifyStart,
  AlignEndVertical,
  AlignHorizontalDistributeCenter,
  AlignLeft,
  AlignRight,
  AlignStartHorizontal,
  AlignStartVertical,
  AlignVerticalDistributeCenter,
  FlipHorizontal2,
  FlipVertical2,
  Group,
  Link,
  Lock,
  LockOpen,
  Ungroup,
  type LucideIcon,
} from "lucide-react";

import { arrangement, type CanvasEngine, type EngineArrowhead, type EngineCommand, type EngineElement, type EngineTextStyle } from "../engine";
import { Icon } from "../ui/components";
import { cn } from "../ui/cn";
import { Choice, Section } from "./panelParts";
import { ARROWHEADS, FONT_FAMILIES, FONT_SIZES } from "./style";

const IconAction = ({ label, icon, onClick, disabled, pressed }: { label: string; icon: LucideIcon; onClick: () => void; disabled?: boolean; pressed?: boolean }) => (
  <button
    type="button"
    aria-label={label}
    title={label}
    aria-pressed={pressed}
    disabled={disabled}
    onClick={onClick}
    className={cn("inline-flex size-9 items-center justify-center rounded-control hover:bg-accent disabled:pointer-events-none disabled:opacity-40", pressed && "bg-accent")}
  >
    <Icon icon={icon} />
  </button>
);

/** Botões com ícone, uma escolha só. */
function IconChoice<T extends string>({ label, value, options, onChange, disabled }: { label: string; value: string; options: readonly { id: T; label: string; icon: LucideIcon }[]; onChange: (v: T) => void; disabled?: boolean }) {
  return (
    <div role="radiogroup" aria-label={label} className="flex gap-1">
      {options.map((o) => (
        <button
          key={o.id}
          type="button"
          role="radio"
          aria-checked={value === o.id}
          aria-label={o.label}
          title={o.label}
          disabled={disabled}
          onClick={() => onChange(o.id)}
          className={cn("inline-flex size-9 items-center justify-center rounded-control hover:bg-accent disabled:opacity-40", value === o.id && "bg-accent")}
        >
          <Icon icon={o.icon} />
        </button>
      ))}
    </div>
  );
}

const ALIGN: [EngineCommand, LucideIcon, string][] = [
  ["alignLeft", AlignStartVertical, "Alinhar à esquerda"],
  ["alignCenterX", AlignCenterVertical, "Centralizar na horizontal"],
  ["alignRight", AlignEndVertical, "Alinhar à direita"],
  ["alignTop", AlignStartHorizontal, "Alinhar no topo"],
  ["alignCenterY", AlignCenterHorizontal, "Centralizar na vertical"],
  ["alignBottom", AlignEndHorizontal, "Alinhar na base"],
];

const TEXT_ALIGN = [
  { id: "left", label: "Alinhar o texto à esquerda", icon: AlignLeft },
  { id: "center", label: "Centralizar o texto", icon: AlignCenter },
  { id: "right", label: "Alinhar o texto à direita", icon: AlignRight },
] as const;

const VERTICAL_ALIGN = [
  { id: "top", label: "Texto no topo da forma", icon: AlignVerticalJustifyStart },
  { id: "middle", label: "Texto no meio da forma", icon: AlignVerticalJustifyCenter },
  { id: "bottom", label: "Texto na base da forma", icon: AlignVerticalJustifyEnd },
] as const;

export const Arrange = ({
  engine,
  selected,
  canEdit,
  onCommand,
  onLink,
}: {
  engine: CanvasEngine;
  selected: EngineElement[];
  canEdit: boolean;
  onCommand: (c: EngineCommand) => void;
  onLink: () => void;
}) => {
  const state = arrangement(selected);
  const ids = new Set(selected.map((e) => e.id));
  const arrows = selected.filter((e) => e.type === "arrow");
  // Os textos da seleção e os presos às formas e setas dela.
  const texts = engine.elements().filter((e) => !e.isDeleted && e.type === "text" && (ids.has(e.id) || ids.has(e.containerId as string)));
  const text = texts[0];
  // Alinhar na vertical só faz sentido com o texto dentro de uma forma (rótulo de seta fica no meio dela).
  const inShape = texts.find((t) => t.containerId && engine.elements().find((e) => e.id === t.containerId)?.type !== "arrow");
  const arrowIds = arrows.map((e) => e.id);
  const head = (end: "startArrowhead" | "endArrowhead") => (arrows[0]?.[end] ?? "none") as string;
  const setHead = (end: "startArrowhead" | "endArrowhead", value: string) =>
    engine.setStyle(arrowIds, { [end]: (value === "none" ? null : value) as EngineArrowhead });
  const setText = (style: EngineTextStyle) => void engine.setTextStyle([...ids], style);

  return (
    <>
      <Section title="Organizar">
        <div className="grid w-fit grid-cols-3 gap-1">
          <IconAction label="Agrupar" icon={Group} disabled={!canEdit || !state.canGroup} onClick={() => onCommand("group")} />
          <IconAction label="Desagrupar" icon={Ungroup} disabled={!canEdit || !state.canUngroup} onClick={() => onCommand("ungroup")} />
          <IconAction label={state.locked ? "Destravar" : "Travar"} icon={state.locked ? LockOpen : Lock} pressed={state.locked} disabled={!canEdit} onClick={() => onCommand("toggleLock")} />
          <IconAction label="Link" icon={Link} pressed={!!selected[0]?.link} disabled={!canEdit || selected.length !== 1} onClick={onLink} />
          {/* No lucide, o desenho de cada um destes dois é o do outro nome. */}
          <IconAction label="Inverter na horizontal" icon={FlipVertical2} disabled={!canEdit} onClick={() => onCommand("flipHorizontal")} />
          <IconAction label="Inverter na vertical" icon={FlipHorizontal2} disabled={!canEdit} onClick={() => onCommand("flipVertical")} />
        </div>
      </Section>

      {state.units > 1 && !state.hasSlide && (
        <Section title="Alinhar">
          <div className="grid w-fit grid-cols-3 gap-1">
            {ALIGN.map(([cmd, icon, label]) => (
              <IconAction key={cmd} label={label} icon={icon} disabled={!canEdit} onClick={() => onCommand(cmd)} />
            ))}
          </div>
        </Section>
      )}

      {state.units > 2 && !state.hasSlide && (
        <Section title="Distribuir">
          <div className="flex gap-1">
            <IconAction label="Distribuir na horizontal" icon={AlignHorizontalDistributeCenter} disabled={!canEdit} onClick={() => onCommand("distributeX")} />
            <IconAction label="Distribuir na vertical" icon={AlignVerticalDistributeCenter} disabled={!canEdit} onClick={() => onCommand("distributeY")} />
          </div>
        </Section>
      )}

      {arrows.length > 0 && (
        <>
          <Section title="Ponta no começo">
            <Choice label="Ponta no começo" value={head("startArrowhead")} options={ARROWHEADS} disabled={!canEdit} onChange={(v) => setHead("startArrowhead", v)} />
          </Section>
          <Section title="Ponta no fim">
            <Choice label="Ponta no fim" value={head("endArrowhead")} options={ARROWHEADS} disabled={!canEdit} onChange={(v) => setHead("endArrowhead", v)} />
          </Section>
        </>
      )}

      {text && (
        <>
          <Section title="Fonte">
            <Choice label="Fonte" value={text.fontFamily as 6 | 5 | 3} options={FONT_FAMILIES} disabled={!canEdit} onChange={(v) => setText({ fontFamily: v })} />
          </Section>
          <Section title="Tamanho do texto">
            <Choice label="Tamanho do texto" value={text.fontSize as number} options={FONT_SIZES} disabled={!canEdit} onChange={(v) => setText({ fontSize: v })} />
          </Section>
          <Section title="Alinhamento do texto">
            <IconChoice label="Alinhamento do texto" value={text.textAlign as string} options={TEXT_ALIGN} disabled={!canEdit} onChange={(v) => setText({ textAlign: v })} />
          </Section>
          {inShape && (
            <Section title="Texto na forma">
              <IconChoice label="Texto na forma" value={inShape.verticalAlign as string} options={VERTICAL_ALIGN} disabled={!canEdit} onChange={(v) => setText({ verticalAlign: v })} />
            </Section>
          )}
        </>
      )}
    </>
  );
};
