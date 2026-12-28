import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp, FileText, Play, Wand2, X } from "lucide-react";
import { useEffect, useMemo, useState, type ReactNode } from "react";

import { exportCanvas, type EngineAppState, type EngineElement, type EngineFiles } from "../engine";
import { Icon } from "../ui/components";
import { cn } from "../ui/cn";
import { IconButton } from "./Chrome";
import { Action } from "./controls";
import { PanelBody, PanelToolbar } from "./panel";
import { PAPER } from "./style";

export type Frame = EngineElement;

/**
 * The slides of a scene are its frames. The saved order comes first; frames not in
 * it yet (new ones) follow in reading order, top to bottom then left to right.
 */
export const slidesOf = (elements: readonly EngineElement[], order: string[]): Frame[] => {
  const frames = elements.filter((el) => el.type === "frame" && !el.isDeleted);
  const rank = new Map(order.map((id, i) => [id, i]));
  return [...frames].sort((a, b) => {
    const ra = rank.get(a.id);
    const rb = rank.get(b.id);
    if (ra !== undefined && rb !== undefined) return ra - rb;
    if (ra !== undefined) return -1;
    if (rb !== undefined) return 1;
    return Math.abs(a.y - b.y) > Math.min(a.height, b.height) / 2 ? a.y - b.y : a.x - b.x;
  });
};

export const slideName = (f: Frame, i: number) => f.name?.trim() || `Slide ${i + 1}`;

interface Source {
  elements: readonly EngineElement[];
  appState: EngineAppState;
  files: EngineFiles;
}

const renderSlide = (src: Source, frame: Frame, scale: number) =>
  exportCanvas({
    elements: src.elements.filter((el) => !el.isDeleted),
    appState: { ...src.appState, exportBackground: true, exportWithDarkMode: false },
    files: src.files,
    exportingFrame: frame,
    exportPadding: 0,
    getDimensions: (width: number, height: number) => ({ width: width * scale, height: height * scale, scale }),
  });

const safeName = (title: string) => title.replace(/[\\/:*?"<>|]+/g, " ").trim() || "apresentacao";

/** One PDF page per slide, each page the size of its frame. */
export const exportPdf = async (src: Source, slides: Frame[], title: string) => {
  const { jsPDF } = await import("jspdf");
  let doc: InstanceType<typeof jsPDF> | null = null;
  for (const frame of slides) {
    const canvas = await renderSlide(src, frame, 2);
    const size: [number, number] = [frame.width, frame.height];
    const orientation = frame.width >= frame.height ? "landscape" : "portrait";
    if (!doc) {
      doc = new jsPDF({ unit: "px", format: size, orientation, hotfixes: ["px_scaling"], compress: true });
    } else {
      doc.addPage(size, orientation);
    }
    doc.addImage(canvas.toDataURL("image/jpeg", 0.92), "JPEG", 0, 0, frame.width, frame.height);
  }
  doc?.save(`${safeName(title)}.pdf`);
};

/** One 16:9 slide per frame, the drawing centred and scaled to fit. */
export const exportPptx = async (src: Source, slides: Frame[], title: string) => {
  const { default: Pptx } = await import("pptxgenjs");
  const deck = new Pptx();
  const W = 13.333;
  const H = 7.5;
  deck.defineLayout({ name: "WIDE", width: W, height: H });
  deck.layout = "WIDE";
  deck.title = title;
  for (const [i, frame] of slides.entries()) {
    const canvas = await renderSlide(src, frame, 2);
    const fit = Math.min(W / frame.width, H / frame.height);
    const w = frame.width * fit;
    const h = frame.height * fit;
    const slide = deck.addSlide();
    slide.background = { color: (src.appState.viewBackgroundColor || "#ffffff").replace("#", "").slice(0, 6) };
    slide.addImage({ data: canvas.toDataURL("image/png"), x: (W - w) / 2, y: (H - h) / 2, w, h });
    slide.addNotes(slideName(frame, i));
  }
  await deck.writeFile({ fileName: `${safeName(title)}.pptx` });
};

interface PanelProps {
  source: () => Source;
  slides: Frame[];
  title: string;
  canEdit: boolean;
  onReorder: (ids: string[]) => void;
  onPresent: (index: number) => void;
  onError: (message: string) => void;
}

export const SlidesPanel = (p: PanelProps) => {
  const [thumbs, setThumbs] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState("");
  // Redraw the previews only when a frame itself changes, not on every stroke.
  const key = useMemo(() => p.slides.map((f) => `${f.id}:${f.version}`).join(","), [p.slides]);

  useEffect(() => {
    let live = true;
    const t = setTimeout(async () => {
      const src = p.source();
      const next: Record<string, string> = {};
      for (const frame of p.slides) {
        try {
          const scale = Math.min(1, 320 / Math.max(frame.width, 1));
          next[frame.id] = (await renderSlide(src, frame, scale)).toDataURL("image/jpeg", 0.8);
        } catch {
          /* a slide without preview still lists by name */
        }
        if (!live) return;
      }
      setThumbs(next);
    }, 150);
    return () => {
      live = false;
      clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const move = (i: number, by: number) => {
    const ids = p.slides.map((f) => f.id);
    const j = i + by;
    if (j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    p.onReorder(ids);
  };

  const run = async (kind: "pdf" | "pptx") => {
    setBusy(kind);
    try {
      await (kind === "pdf" ? exportPdf : exportPptx)(p.source(), p.slides, p.title);
    } catch {
      p.onError("Não foi possível exportar a apresentação.");
    }
    setBusy("");
  };

  if (!p.slides.length) {
    return (
      <PanelBody>
        <p className="text-muted-foreground">
          Cada slide é uma área do papel. Use a ferramenta Slide (tecla <kbd className="rounded border border-border px-1 font-mono text-xs">F</kbd>) para enquadrar o que entra em cada um.
        </p>
      </PanelBody>
    );
  }
  return (
    <>
      <PanelToolbar>
        <Action variant="primary" onClick={() => p.onPresent(0)}>
          <Icon icon={Play} />
          Apresentar
        </Action>
        <Action disabled={!!busy} onClick={() => void run("pdf")}>
          <Icon icon={FileText} />
          {busy === "pdf" ? "Gerando…" : "PDF"}
        </Action>
        <Action disabled={!!busy} onClick={() => void run("pptx")}>
          <Icon icon={FileText} />
          {busy === "pptx" ? "Gerando…" : "PPTX"}
        </Action>
      </PanelToolbar>
      <PanelBody className="gap-2.5">
        <p className="text-xs font-medium text-muted-foreground">Cada slide é uma área do quadro.</p>
        {p.slides.map((f, i) => (
          <div key={f.id} className="flex shrink-0 items-center gap-2.5 rounded-xl p-2 ring-1 ring-foreground/10">
            <span className="w-4 text-xs tabular-nums text-muted-foreground">{i + 1}</span>
            <button
              type="button"
              className="flex h-[42px] w-[72px] shrink-0 items-center justify-center overflow-hidden rounded-md border border-border hover:border-ring"
              style={{ background: PAPER }}
              onClick={() => p.onPresent(i)}
              aria-label={`Apresentar a partir do slide ${i + 1}`}
              title="Apresentar a partir daqui"
            >
              {thumbs[f.id] ? <img src={thumbs[f.id]} alt="" className="size-full object-contain" /> : <span className="text-xs text-neutral-500">…</span>}
            </button>
            <span className="min-w-0 flex-1 truncate text-sm font-medium">{slideName(f, i)}</span>
            {p.canEdit && (
              <span className="flex">
                <IconButton label="Mover para cima" className="size-7" disabled={i === 0} onClick={() => move(i, -1)}>
                  <Icon icon={ChevronUp} />
                </IconButton>
                <IconButton label="Mover para baixo" className="size-7" disabled={i === p.slides.length - 1} onClick={() => move(i, 1)}>
                  <Icon icon={ChevronDown} />
                </IconButton>
              </span>
            )}
          </div>
        ))}
      </PanelBody>
    </>
  );
};

const PILL = "fixed z-[45] flex items-center gap-1 rounded-full border border-border bg-card p-1 text-foreground";

/** Controles da apresentação: laser, fluxo animado, pulso e sair no alto, setas e contador embaixo (print 05-editor-apresentando). */
export const PresentBar = (p: {
  index: number;
  total: number;
  name: string;
  laser: boolean;
  onGo: (index: number) => void;
  onLaser: () => void;
  onExit: () => void;
  /** Os botões do fluxo animado. */
  extra?: ReactNode;
}) => (
  <>
    <div className={cn(PILL, "right-4 top-4")}>
      <IconButton label="Laser" pressed={p.laser} onClick={p.onLaser} className="size-8 rounded-full">
        <Icon icon={Wand2} />
      </IconButton>
      {p.extra}
      <Action variant="ghost" onClick={p.onExit}>
        <X size={16} aria-hidden="true" className="mr-1.5 inline align-[-3px]" />
        Sair · Esc
      </Action>
    </div>
    <div className={cn(PILL, "bottom-3.5 left-1/2 -translate-x-1/2")}>
      <IconButton label="Slide anterior" className="size-8 rounded-full" disabled={p.index === 0} onClick={() => p.onGo(p.index - 1)}>
        <Icon icon={ChevronLeft} />
      </IconButton>
      <span className="min-w-14 text-center tabular-nums" title={p.name}>
        {p.index + 1} / {p.total}
      </span>
      <IconButton label="Próximo slide" className="size-8 rounded-full" disabled={p.index >= p.total - 1} onClick={() => p.onGo(p.index + 1)}>
        <Icon icon={ChevronRight} />
      </IconButton>
    </div>
  </>
);
