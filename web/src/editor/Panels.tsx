// Painéis do editor no DS: biblioteca de elementos guardados e busca pelo texto do desenho.
import { Search } from "lucide-react";
import { useMemo, useState } from "react";

import type { EngineElement } from "../engine";
import { Button, Icon, Input } from "../ui/components";
import { IconLibrary } from "./IconLibrary";

export interface LibItem {
  id: string;
  status: "published" | "unpublished";
  elements: EngineElement[];
  created: number;
  name?: string;
}

export const LibraryPanel = (p: {
  items: LibItem[];
  selectedCount: number;
  /** Editor ou admin: envia e exclui ícones do time. */
  canManageIcons: boolean;
  onSave: () => void;
  onInsert: (item: LibItem) => void;
  onRemove: (id: string) => void;
  onInsertIcon: (icon: string, name: string, caption: string) => void;
}) => {
  const [query, setQuery] = useState("");
  const q = query.trim().toLowerCase();
  const items = p.items.filter((i) => !q || (i.name || "Sem nome").toLowerCase().includes(q));
  return (
    <div className="flex flex-col gap-3">
      <div className="relative">
        <Icon icon={Search} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted-foreground" />
        <Input className="pl-9" aria-label="Buscar formas e ícones" placeholder="Buscar formas e ícones" value={query} onChange={(e) => setQuery(e.target.value)} />
      </div>
      <IconLibrary query={query} canManage={p.canManageIcons} onInsert={p.onInsertIcon}>
        <section className="flex flex-col gap-2" aria-label="Minha biblioteca">
          <h3 className="text-xs text-muted-foreground">Minha biblioteca · salva no servidor</h3>
          {p.selectedCount > 0 && (
            <Button size="sm" onClick={p.onSave}>
              <span className="text-primary-foreground">Guardar seleção ({p.selectedCount})</span>
            </Button>
          )}
          {!p.items.length && <p className="text-sm text-muted-foreground">Nada guardado ainda. Selecione elementos e guarde-os aqui.</p>}
          <ul className="flex flex-col gap-2">
            {items.map((item) => (
              <li key={item.id} className="flex items-center gap-2 rounded-xl border border-border p-2">
                <span className="min-w-0 flex-1 truncate text-sm">{item.name || "Sem nome"}</span>
                <span className="text-xs text-muted-foreground">{item.elements.length}</span>
                <Button size="xs" variant="outline" onClick={() => p.onInsert(item)}>
                  Inserir
                </Button>
                <Button size="xs" variant="ghost" aria-label="Excluir da biblioteca" onClick={() => p.onRemove(item.id)}>
                  ×
                </Button>
              </li>
            ))}
          </ul>
        </section>
      </IconLibrary>
    </div>
  );
};

export const SearchPanel = ({ elements, onPick }: { elements: readonly EngineElement[]; onPick: (el: EngineElement) => void }) => {
  const [query, setQuery] = useState("");
  const hits = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    return elements.filter((e) => !e.isDeleted && e.type === "text" && String(e.text ?? "").toLowerCase().includes(q));
  }, [elements, query]);

  return (
    <div className="flex flex-col gap-3">
      <Input autoFocus aria-label="Buscar no desenho" placeholder="Texto do desenho" value={query} onChange={(e) => setQuery(e.target.value)} />
      <p className="text-xs text-muted-foreground">{query.trim() ? `${hits.length} resultado(s)` : "Busca pelo texto dos elementos."}</p>
      <ul className="flex flex-col gap-1">
        {hits.map((hit) => (
          <li key={hit.id}>
            <button type="button" onClick={() => onPick(hit)} className="w-full truncate rounded-xl px-3 py-2 text-left text-sm hover:bg-accent">
              {String(hit.text)}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
};
