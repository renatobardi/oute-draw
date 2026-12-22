import { cn } from "../ui/cn";

export type View = "canvas" | "document";

const VIEWS: [View, string][] = [
  ["canvas", "Desenho"],
  ["document", "Documento"],
];

/** Troca entre o canvas e o documento do mesmo desenho. */
export const ViewTabs = ({ view, onView, className }: { view: View; onView: (view: View) => void; className?: string }) => (
  <div role="group" aria-label="Parte do desenho" className={cn("flex shrink-0 gap-0.5 rounded-control bg-muted p-0.5", className)}>
    {VIEWS.map(([id, label]) => (
      <button
        key={id}
        type="button"
        aria-pressed={view === id}
        onClick={() => onView(id)}
        className={cn(
          "h-7 rounded-control px-3 text-sm transition focus-visible:outline-3 focus-visible:outline-ring max-md:flex-1",
          view === id ? "bg-background font-medium text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
        )}
      >
        {label}
      </button>
    ))}
  </div>
);
