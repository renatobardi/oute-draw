// Interface do editor desenhada no DS: barra de ferramentas, zoom e histórico, menu e ajuda.
// Tudo fala com o motor pelo `CanvasEngine`; nenhum componente aqui conhece a biblioteca de desenho.
import {
  ArrowRight,
  Circle,
  CircleQuestionMark,
  Diamond,
  Eraser,
  Frame,
  Hand,
  Library,
  ShieldCheck,
  Sparkles,
  Image as ImageIcon,
  Lock,
  LockOpen,
  Menu as MenuIcon,
  Minus,
  MousePointer2,
  Pencil,
  Redo2,
  Square,
  Type,
  Undo2,
  Wand2,
  ZoomIn,
  ZoomOut,
  Maximize,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";

import type { EngineTool } from "../engine";
import { Dialog, Icon } from "../ui/components";
import { cn } from "../ui/cn";
import { guardCanvas } from "../ui/keys";
import { SHORTCUTS } from "./style";

interface ToolDef {
  tool: EngineTool;
  label: string;
  key: string;
  icon: LucideIcon;
}

export const TOOLS: ToolDef[] = [
  { tool: "selection", label: "Seleção", key: "V", icon: MousePointer2 },
  { tool: "hand", label: "Mover a tela", key: "H", icon: Hand },
  { tool: "rectangle", label: "Retângulo", key: "R", icon: Square },
  { tool: "diamond", label: "Losango", key: "D", icon: Diamond },
  { tool: "ellipse", label: "Elipse", key: "O", icon: Circle },
  { tool: "arrow", label: "Seta", key: "A", icon: ArrowRight },
  { tool: "line", label: "Linha", key: "L", icon: Minus },
  { tool: "freedraw", label: "Traço livre", key: "P", icon: Pencil },
  { tool: "text", label: "Texto", key: "T", icon: Type },
  { tool: "image", label: "Imagem", key: "I", icon: ImageIcon },
  { tool: "eraser", label: "Borracha", key: "E", icon: Eraser },
  { tool: "frame", label: "Slide", key: "F", icon: Frame },
  { tool: "laser", label: "Laser", key: "K", icon: Wand2 },
];

/** Ferramentas que mudam o desenho; quem só vê fica com seleção e mão. */
const EDITING: EngineTool[] = ["rectangle", "diamond", "ellipse", "arrow", "line", "freedraw", "text", "image", "eraser", "frame"];

const tip = (label: string, key?: string) => (key ? `${label} (${key})` : label);

export const IconButton = ({
  label,
  onClick,
  pressed,
  disabled,
  children,
  className,
  title,
}: {
  label: string;
  onClick: () => void;
  pressed?: boolean;
  disabled?: boolean;
  children: ReactNode;
  className?: string;
  title?: string;
}) => (
  <button
    type="button"
    aria-label={label}
    title={title ?? label}
    aria-pressed={pressed}
    disabled={disabled}
    onClick={onClick}
    className={cn(
      "inline-flex size-9 shrink-0 items-center justify-center rounded-xl border-0 transition active:translate-y-px focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-40",
      pressed ? "bg-primary text-primary-foreground hover:opacity-90" : "bg-transparent text-foreground hover:bg-accent",
      className,
    )}
  >
    {children}
  </button>
);

export const Toolbar = ({
  tool,
  locked,
  canEdit,
  onTool,
  onLock,
  onAi,
  onReview,
  reviewing,
  onLibrary,
  libraryOpen,
}: {
  tool: EngineTool;
  locked: boolean;
  canEdit: boolean;
  onTool: (t: EngineTool) => void;
  onLock: () => void;
  /** Texto para diagrama; ausente quando a IA não está ligada para o usuário. */
  onAi?: () => void;
  /** Revisão de arquitetura e segurança (#27); ausente quando a IA não está ligada ou quem vê não edita. */
  onReview?: () => void;
  reviewing?: boolean;
  /** Biblioteca de elementos; ausente quando não há onde guardar. */
  onLibrary?: () => void;
  libraryOpen: boolean;
}) => (
  <nav aria-label="Ferramentas" className="flex max-h-[calc(100dvh-8.5rem)] w-14 flex-col items-center gap-1 overflow-y-auto [scrollbar-width:none] rounded-4xl border border-border bg-card p-2 shadow-sm">
    <IconButton label={locked ? "Desbloquear ferramenta" : "Manter ferramenta ativa"} pressed={locked} onClick={onLock} title={tip(locked ? "Ferramenta fixa" : "Manter ferramenta ativa")}>
      <Icon icon={locked ? Lock : LockOpen} />
    </IconButton>
    <span role="separator" className="my-1 h-px w-7 bg-border" />
    {TOOLS.map((t) => {
      const blocked = !canEdit && EDITING.includes(t.tool);
      return (
        <IconButton
          key={t.tool}
          label={t.label}
          title={tip(t.label, t.key)}
          pressed={tool === t.tool}
          disabled={blocked}
          onClick={() => onTool(t.tool)}
        >
          <Icon icon={t.icon} />
        </IconButton>
      );
    })}
    {(onAi || onReview || onLibrary) && <span role="separator" className="my-1 h-px w-7 bg-border" />}
    {onAi && (
      <IconButton label="Texto para diagrama (IA)" onClick={onAi} disabled={!canEdit}>
        <Icon icon={Sparkles} />
      </IconButton>
    )}
    {onReview && (
      <IconButton label="Revisar" title={tip("Revisar arquitetura e segurança")} onClick={onReview} disabled={!canEdit || reviewing}>
        <Icon icon={ShieldCheck} />
      </IconButton>
    )}
    {onLibrary && (
      <IconButton label="Biblioteca" pressed={libraryOpen} onClick={onLibrary}>
        <Icon icon={Library} />
      </IconButton>
    )}
  </nav>
);

/** Ferramentas de quem edita por link, na ordem do mockup: menos que as de um membro. */
const GUEST_TOOLS: EngineTool[] = ["selection", "hand", "rectangle", "ellipse", "arrow", "freedraw", "text", "eraser"];

/** Barra reduzida e horizontal da edição por convidado. */
export const GuestToolbar = ({ tool, onTool }: { tool: EngineTool; onTool: (t: EngineTool) => void }) => (
  <div role="toolbar" aria-label="Ferramentas" className="pointer-events-auto flex max-w-full gap-0.5 overflow-x-auto rounded-xl border border-border bg-card p-1 shadow-sm">
    {TOOLS.filter((t) => GUEST_TOOLS.includes(t.tool)).map((t) => (
      <IconButton key={t.tool} label={t.label} title={tip(t.label, t.key)} pressed={tool === t.tool} onClick={() => onTool(t.tool)}>
        <Icon icon={t.icon} />
      </IconButton>
    ))}
  </div>
);

export const ZoomDock = ({
  zoom,
  canEdit,
  onZoom,
  onFit,
  onReset,
  onCommand,
  zoomOnly,
}: {
  zoom: number;
  canEdit: boolean;
  onZoom: (delta: 1 | -1) => void;
  onFit: () => void;
  onReset: () => void;
  onCommand: (c: "undo" | "redo") => void;
  /** Link compartilhado: só diminuir, valor e aumentar. */
  zoomOnly?: boolean;
}) => (
  <div className="pointer-events-auto flex items-center gap-1 rounded-4xl border border-border bg-card p-1 shadow-sm">
    <IconButton label="Afastar" onClick={() => onZoom(-1)}>
      <Icon icon={ZoomOut} />
    </IconButton>
    <button type="button" onClick={onReset} title="Zoom 100%" className="min-w-14 rounded-xl border-0 bg-transparent px-2 text-sm tabular-nums text-foreground hover:bg-accent">
      {Math.round(zoom * 100)}%
    </button>
    <IconButton label="Aproximar" onClick={() => onZoom(1)}>
      <Icon icon={ZoomIn} />
    </IconButton>
    {!zoomOnly && (
      <>
        <IconButton label="Caber na tela" onClick={onFit}>
          <Icon icon={Maximize} />
        </IconButton>
        <span role="separator" className="mx-1 h-5 w-px bg-border" />
        <IconButton label="Desfazer" disabled={!canEdit} onClick={() => onCommand("undo")} title={tip("Desfazer", "Ctrl+Z")}>
          <Icon icon={Undo2} />
        </IconButton>
        <IconButton label="Refazer" disabled={!canEdit} onClick={() => onCommand("redo")} title={tip("Refazer", "Ctrl+Shift+Z")}>
          <Icon icon={Redo2} />
        </IconButton>
      </>
    )}
  </div>
);

export interface MenuItem {
  label: string;
  onSelect: () => void;
  disabled?: boolean;
  destructive?: boolean;
  separatorBefore?: boolean;
}

/** Menu principal: uma lista de ações do editor, aberta pelo botão do cabeçalho. */
export const MainMenu = ({ items }: { items: MenuItem[] }) => {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    const unguard = guardCanvas(window);
    return () => {
      unguard();
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div ref={rootRef} className="relative">
      <IconButton label="Menu" pressed={open} onClick={() => setOpen((v) => !v)}>
        <Icon icon={MenuIcon} />
      </IconButton>
      {open && (
        <div role="menu" className="absolute right-0 top-11 z-40 min-w-56 rounded-2xl border border-border bg-popover p-1.5 text-popover-foreground shadow-lg">
          {items.map((item, i) => (
            <div key={item.label + i}>
              {item.separatorBefore && <div role="separator" className="my-1 h-px bg-border" />}
              <button
                type="button"
                role="menuitem"
                disabled={item.disabled}
                onClick={() => {
                  setOpen(false);
                  item.onSelect();
                }}
                className={cn(
                  "flex w-full items-center rounded-xl px-3 py-2 text-left text-sm hover:bg-accent disabled:pointer-events-none disabled:opacity-40",
                  item.destructive && "text-destructive hover:bg-destructive/10",
                )}
              >
                {item.label}
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

/**
 * Fecha um diálogo com Esc. The canvas library cancels Escape on the document before a native
 * dialog can close, so this listener takes Escape first (capture, on the window).
 */
export const useEscape = (open: boolean, onClose: () => void) => {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      onClose();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [open, onClose]);
};

export const HelpDialog = ({ open, onClose }: { open: boolean; onClose: () => void }) => {
  useEscape(open, onClose);

  return (
  <Dialog open={open} onOpenChange={(o) => !o && onClose()} title="Atalhos" description="Ctrl no Windows e Linux, ⌘ no Mac.">
    <div className="flex max-h-[70vh] flex-wrap gap-x-8 gap-y-5 overflow-y-auto">
      {SHORTCUTS.map((g) => (
        <section key={g.group} className="w-full sm:w-64">
          <h3 className="mb-2 font-mono text-[10px] font-medium uppercase tracking-[0.08em] text-muted-foreground">{g.group}</h3>
          <dl className="space-y-1.5 text-sm">
            {g.items.map(([keys, what]) => (
              <div key={keys} className="flex items-center justify-between gap-3">
                <dt className="text-muted-foreground">{what}</dt>
                <dd className="rounded-md bg-muted px-1.5 py-0.5 font-mono text-xs">{keys}</dd>
              </div>
            ))}
          </dl>
        </section>
      ))}
    </div>
    <div className="mt-5 flex justify-end">
      <button type="button" onClick={onClose} className="inline-flex h-8 items-center rounded-control bg-primary px-3.5 text-sm font-medium text-primary-foreground hover:opacity-80">
        Fechar
      </button>
    </div>
  </Dialog>
  );
};

export const HelpButton = ({ onClick }: { onClick: () => void }) => (
  <IconButton label="Atalhos de teclado" onClick={onClick} className="pointer-events-auto rounded-full border border-border bg-card shadow-sm">
    <Icon icon={CircleQuestionMark} />
  </IconButton>
);

/** Aviso curto no canto, no lugar do aviso da biblioteca. */
export const Toast = ({ message, onClose }: { message: string; onClose: () => void }) => (
  <div role="status" className="pointer-events-auto flex max-w-sm items-start gap-3 rounded-2xl border border-border bg-popover px-4 py-3 text-sm text-popover-foreground shadow-lg">
    <span className="flex-1">{message}</span>
    <button type="button" aria-label="Fechar aviso" onClick={onClose} className="-m-1 rounded-md px-1.5 text-muted-foreground hover:bg-accent">
      ×
    </button>
  </div>
);
