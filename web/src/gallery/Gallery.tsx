// Galeria de modelos (#418): busca por nome e palavras (sem acento nem caixa), filtro por etapa e grade que rola.
// A busca e as etapas ficam fora da área que rola, então continuam à vista com a lista longa, a 390 px também.
// Teclado: ↓ na busca vai ao primeiro modelo; setas andam pela grade; Enter escolhe; Esc fecha a janela de fora.
import { Search } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";

import { STAGES, type Model, type StageId } from "../models/types.ts";
import { cn } from "../ui/cn";
import { Icon, Input, OptionChip } from "../ui/components";
import { filterModels, stageCounts } from "./search.ts";

export const Gallery = ({
  models,
  onPick,
  disabled,
  renderCard,
  autoFocus,
  listClass,
}: {
  models: readonly Model[];
  onPick: (m: Model) => void;
  disabled?: boolean;
  /** O corpo do cartão (miniatura, nome, frase); o botão em volta é da galeria. */
  renderCard: (m: Model) => ReactNode;
  autoFocus?: boolean;
  /** Classes da área que rola (altura máxima e colunas). */
  listClass?: string;
}) => {
  const [query, setQuery] = useState("");
  const [stage, setStage] = useState<StageId | undefined>(undefined);
  const [active, setActive] = useState(0);
  const found = useMemo(() => filterModels(models, query, stage), [models, query, stage]);
  const counts = useMemo(() => stageCounts(models, query), [models, query]);
  const grid = useRef<HTMLDivElement>(null);
  const searchBox = useRef<HTMLDivElement>(null);
  const listId = useId();

  // Uma busca ou etapa nova começa de novo no primeiro resultado.
  useEffect(() => setActive(0), [query, stage]);

  const cards = () => Array.from(grid.current?.querySelectorAll<HTMLButtonElement>("button[data-index]") ?? []);
  const focusAt = (i: number) => {
    const all = cards();
    const at = Math.max(0, Math.min(all.length - 1, i));
    setActive(at);
    all[at]?.focus();
  };

  const onGridKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const index = Number((e.target as HTMLElement).closest<HTMLElement>("[data-index]")?.dataset.index);
    if (Number.isNaN(index)) return;
    const all = cards();
    // Colunas: quantos cartões estão na mesma linha do primeiro.
    const cols = Math.max(1, all.filter((c) => c.offsetTop === all[0]?.offsetTop).length);
    const next: Record<string, number> = { ArrowRight: index + 1, ArrowLeft: index - 1, ArrowDown: index + cols, ArrowUp: index - cols, Home: 0, End: all.length - 1 };
    if (!(e.key in next)) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.key === "ArrowUp" && index - cols < 0) return searchBox.current?.querySelector("input")?.focus();
    focusAt(next[e.key]);
  };

  const onSearchKey = (e: KeyboardEvent<HTMLInputElement>) => {
    // Os atalhos do desenho atrás da janela não valem enquanto se digita.
    e.stopPropagation();
    if (e.key === "ArrowDown" && found.length) {
      e.preventDefault();
      focusAt(0);
    }
    if (e.key === "Enter" && found.length && !disabled) {
      e.preventDefault();
      onPick(found[0]);
    }
  };

  return (
    <div className="flex flex-col gap-2">
      <div ref={searchBox} className="relative">
        <Icon icon={Search} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
        <Input
          type="search"
          autoFocus={autoFocus}
          autoComplete="off"
          spellCheck={false}
          className="pl-9"
          aria-label="Buscar modelo"
          aria-controls={listId}
          placeholder="Buscar por nome ou palavra"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={onSearchKey}
        />
      </div>
      <div role="group" aria-label="Etapa" className="flex gap-1 overflow-x-auto pb-1">
        <OptionChip selected={stage === undefined} aria-pressed={stage === undefined} className="shrink-0" onClick={() => setStage(undefined)}>
          Todas
        </OptionChip>
        {STAGES.filter((s) => models.some((m) => m.stage === s.id)).map((s) => {
          const n = counts.get(s.id) ?? 0;
          return (
            <OptionChip key={s.id} selected={stage === s.id} aria-pressed={stage === s.id} disabled={n === 0 && stage !== s.id} className="shrink-0" onClick={() => setStage(stage === s.id ? undefined : s.id)}>
              {s.name} <span className="text-xs text-muted-foreground">{n}</span>
            </OptionChip>
          );
        })}
      </div>
      <p role="status" className="text-xs text-muted-foreground">
        {found.length === 0 ? "Nenhum modelo encontrado." : found.length === 1 ? "1 modelo." : `${found.length} modelos.`}
      </p>
      <div id={listId} ref={grid} role="group" aria-label="Modelos" onKeyDown={onGridKey} className={cn("grid gap-2 overflow-y-auto overscroll-contain p-1", listClass)}>
        {found.map((m, i) => (
          <button
            key={m.id}
            type="button"
            data-index={i}
            tabIndex={i === active ? 0 : -1}
            disabled={disabled}
            onFocus={() => setActive(i)}
            onClick={() => onPick(m)}
            className="overflow-hidden rounded-2xl text-left ring-1 ring-foreground/10 outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-focus-ring disabled:pointer-events-none disabled:opacity-50"
          >
            {renderCard(m)}
          </button>
        ))}
      </div>
    </div>
  );
};
