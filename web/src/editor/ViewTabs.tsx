import { Segmented, SegmentedItem } from "../ui/components";

export type View = "canvas" | "document";

const VIEWS: [View, string][] = [
  ["canvas", "Desenho"],
  ["document", "Documento"],
];

/** Troca entre o canvas e o documento do mesmo desenho. */
export const ViewTabs = ({ view, onView, className }: { view: View; onView: (view: View) => void; className?: string }) => (
  <Segmented aria-label="Parte do desenho" className={className}>
    {VIEWS.map(([id, label]) => (
      <SegmentedItem key={id} selected={view === id} aria-pressed={view === id} onClick={() => onView(id)} className="max-md:flex-1">
        {label}
      </SegmentedItem>
    ))}
  </Segmented>
);
