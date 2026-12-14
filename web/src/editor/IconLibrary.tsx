// Ícones do painel Biblioteca (issue #17): busca por nome e a inserção do nó-ícone com nome e
// legenda.
import { createElement, useId, useMemo, useState, type ReactNode } from "react";

import { ICONS } from "../dsl/icons";
import { brand } from "../dsl/packs";
import { searchIcons, type IconHit } from "../dsl/search";
import { Input } from "../ui/components";

/** O desenho do ícone na cor do texto. */
const Glyph = ({ icon }: { icon: string }) => {
  if (icon.startsWith("si:")) {
    return (
      <svg viewBox="0 0 24 24" className="size-6" fill="currentColor" aria-hidden="true">
        <path d={brand(icon.slice(3))?.[1]} />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 24 24" className="size-6" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {ICONS[icon].map(([tag, attrs], i) => createElement(tag, { key: i, ...attrs }))}
    </svg>
  );
};

const Grid = ({ title, hits, onPick }: { title: string; hits: IconHit[]; onPick: (hit: IconHit) => void }) => (
  <section className="flex flex-col gap-1.5" aria-label={title}>
    <h3 className="text-xs text-muted-foreground">{title}</h3>
    <ul className="grid grid-cols-4 gap-1">
      {hits.map((hit) => (
        <li key={hit.icon}>
          <button
            type="button"
            title={`Inserir ${hit.name}`}
            onClick={() => onPick(hit)}
            className="flex w-full flex-col items-center gap-1 rounded-xl px-1 py-2 outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            <Glyph icon={hit.icon} />
            <span className="w-full truncate text-[11px] text-muted-foreground">{hit.name}</span>
          </button>
        </li>
      ))}
    </ul>
  </section>
);

export const IconLibrary = ({
  query,
  onInsert,
  children,
}: {
  query: string;
  onInsert: (icon: string, name: string, caption: string) => void;
  /** Os elementos guardados pela pessoa, antes do catálogo. */
  children: ReactNode;
}) => {
  const [caption, setCaption] = useState("");
  const captionId = useId();
  const found = useMemo(() => searchIcons(query), [query]);
  const insert = (hit: IconHit) => {
    onInsert(hit.icon, hit.name, caption);
    setCaption("");
  };

  return (
    <>
      <div className="flex items-center gap-2">
        <label htmlFor={captionId} className="text-xs text-muted-foreground">
          Legenda
        </label>
        <Input id={captionId} placeholder="Opcional, do próximo ícone" value={caption} maxLength={80} onChange={(e) => setCaption(e.target.value)} />
      </div>
      {children}
      {found.generic.length > 0 && <Grid title="Ícones" hits={found.generic} onPick={insert} />}
      {found.brands.length > 0 && <Grid title="Marcas" hits={found.brands} onPick={insert} />}
      {found.more > 0 && <p className="text-xs text-muted-foreground">Mais {found.more} marcas. Escreva mais do nome.</p>}
      {!query.trim() && <p className="text-xs text-muted-foreground">Busque pelo nome para ver as marcas.</p>}
    </>
  );
};
