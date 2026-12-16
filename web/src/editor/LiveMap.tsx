// Painel "Mapa vivo" (issue #26): o drill-down host → LXC → containers, que leva o canvas junto,
// e o histórico das coletas. A leitura do desenho e dos comentários está em `livemap.ts`.
import { Box, ChevronRight, Server } from "lucide-react";
import { useMemo, useState } from "react";

import type { Comment } from "../api";
import type { CanvasEngine } from "../engine";
import { Icon } from "../ui/components";
import { cn } from "../ui/cn";
import { drillTo, historyOf, type Change, type MapGroup, type MapItem } from "./livemap";
import { PanelBody, PanelToolbar } from "./panel";

interface Props {
  engine: CanvasEngine;
  map: MapGroup | null;
  comments: Comment[];
}

/** Parte de baixo do canvas coberta pelo painel, que na tela estreita abre por cima dele. */
const covered = () => (matchMedia("(max-width: 760px)").matches ? document.querySelector<HTMLElement>("[data-panel]")?.offsetHeight ?? 0 : 0);

const row = "flex w-full items-center gap-2.5 rounded-xl p-3 text-left ring-1 ring-foreground/10 transition hover:bg-accent focus-visible:outline-3 focus-visible:outline-ring";

export const LiveMapPanel = ({ engine, map, comments }: Props) => {
  const [tab, setTab] = useState<"map" | "history">("map");
  const [at, setAt] = useState<string | null>(null);
  const history = useMemo(() => historyOf(comments), [comments]);
  const path = map ? drillTo(map, at) : [];
  const here = path.at(-1);

  const open = (g: MapGroup) => {
    setAt(g.key);
    engine.select([]);
    engine.fitElement(g.elementId, true, { factor: 0.85, bottom: covered() });
  };
  const show = (item: MapItem) => {
    const el = engine.elements().find((e) => e.id === item.elementId && !e.isDeleted);
    if (!el) return;
    engine.select([el.id]);
    engine.centerOn(el.x + el.width / 2, el.y + el.height / 2 + covered() / 2 / engine.appState().zoom.value);
  };

  const tabButton = (id: typeof tab, label: string) => (
    <button
      type="button"
      aria-pressed={tab === id}
      onClick={() => setTab(id)}
      className={cn("h-7 rounded-full px-3 text-[13px]", tab === id ? "bg-background font-medium shadow-sm" : "text-muted-foreground hover:text-foreground")}
    >
      {label}
    </button>
  );

  return (
    <>
      <PanelToolbar>
        <div role="group" aria-label="Parte do mapa vivo" className="flex gap-0.5 rounded-full bg-muted p-0.5">
          {tabButton("map", "Mapa")}
          {tabButton("history", `Mudanças · ${history.length}`)}
        </div>
      </PanelToolbar>
      {tab === "map" ? (
        <PanelBody>
          {!here && <p className="text-muted-foreground">Este desenho não tem mais o mapa do host.</p>}
          {here && (
            <>
              <nav aria-label="Caminho no mapa" className="flex flex-wrap items-center gap-0.5 text-[13px]">
                {path.map((g, i) => (
                  <span key={g.key} className="flex min-w-0 items-center gap-0.5">
                    {i > 0 && <Icon icon={ChevronRight} className="text-muted-foreground" />}
                    <button
                      type="button"
                      aria-current={g === here ? "location" : undefined}
                      onClick={() => open(g)}
                      className={cn("min-w-0 rounded-lg px-1.5 py-1 text-left [overflow-wrap:anywhere] hover:bg-accent", g === here ? "font-medium" : "text-muted-foreground")}
                    >
                      {g.name}
                    </button>
                  </span>
                ))}
              </nav>
              {!here.groups.length && !here.items.length && <p className="text-muted-foreground">Nada dentro deste grupo.</p>}
              <ul className="flex flex-col gap-2">
                {here.groups.map((g) => (
                  <li key={g.key}>
                    <button type="button" className={row} onClick={() => open(g)}>
                      <Icon icon={Server} className="shrink-0 text-muted-foreground" />
                      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                        <span className="text-[13px] font-medium [overflow-wrap:anywhere]">{g.name}</span>
                        <span className="text-xs text-muted-foreground">{count(g)}</span>
                      </span>
                      <Icon icon={ChevronRight} className="shrink-0 text-muted-foreground" />
                    </button>
                  </li>
                ))}
                {here.items.map((item, i) => (
                  <li key={item.elementId || i}>
                    <button type="button" className={row} title="Ver no desenho" onClick={() => show(item)}>
                      <Icon icon={Box} className="shrink-0 text-muted-foreground" />
                      <span className="min-w-0 text-[13px] [overflow-wrap:anywhere]">{item.label}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )}
        </PanelBody>
      ) : (
        <PanelBody>
          {!history.length && <p className="text-muted-foreground">Nenhuma mudança registrada. Cada coleta que encontra diferença aparece aqui.</p>}
          {history.map((entry) => (
            <article key={entry.id} className="flex shrink-0 flex-col gap-2.5 rounded-xl p-3 ring-1 ring-foreground/10">
              <header className="flex flex-col gap-0.5">
                <h3 className="text-[13px] font-semibold">
                  <time dateTime={entry.at.toISOString()}>{when(entry.at)}</time>
                </h3>
                <span className="text-xs text-muted-foreground [overflow-wrap:anywhere]">
                  {plural(entry.changes.length + entry.omitted, "mudança", "mudanças")} · {entry.author}
                </span>
              </header>
              <ul className="flex flex-col gap-2">
                {entry.changes.map((c, i) => (
                  <li key={i} className="flex flex-col gap-0.5 text-[13px] leading-snug [overflow-wrap:anywhere]">
                    <span>
                      <span className="text-muted-foreground">{LABELS[c.kind]}</span> <span className="font-medium">{c.target}</span>
                    </span>
                    {(c.before || c.after) && <span className="font-mono text-xs text-muted-foreground">{detail(c)}</span>}
                  </li>
                ))}
              </ul>
              {entry.omitted > 0 && <p className="text-xs text-muted-foreground">E mais {entry.omitted} que não couberam no registro.</p>}
            </article>
          ))}
        </PanelBody>
      )}
    </>
  );
};

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

const count = (g: MapGroup) => {
  const n = g.groups.length + g.items.length;
  return n ? plural(n, "item", "itens") : "vazio";
};

const when = (d: Date) => d.toLocaleString("pt-BR", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });

const detail = (c: Change) => (c.before && c.after ? `${c.before} → ${c.after}` : c.before ? `era ${c.before}` : c.after);

const LABELS: Record<Change["kind"], string> = {
  "lxc criado": "LXC criado",
  "lxc removido": "LXC removido",
  "lxc estado": "Estado do LXC",
  "lxc recriado": "LXC recriado",
  "container criado": "Container criado",
  "container removido": "Container removido",
  "container estado": "Estado do container",
  "container portas": "Portas do container",
  "vhost criado": "Vhost criado",
  "vhost removido": "Vhost removido",
  "vhost presença": "Presença do vhost",
  "vhost LXC": "LXC do vhost",
};
