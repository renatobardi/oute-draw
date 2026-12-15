import { sceneToViewport, viewportToScene } from "../engine";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

import { Check, Plus, RotateCcw, X } from "lucide-react";
import { ApiError, timeAgo, type Comment, type SceneApi } from "../api";
import { Badge, Icon, Textarea } from "../ui/components";
import { cn } from "../ui/cn";
import { guardCanvas } from "../ui/keys";
import { IconButton } from "./Chrome";
import { Action } from "./controls";
import { popoverTop } from "./labels";
import { PanelBody, PanelFooter, PanelToolbar } from "./panel";

/** The part of the canvas state that decides where a scene point is on screen. */
export interface Viewport {
  scrollX: number;
  scrollY: number;
  zoom: { value: number };
  offsetLeft: number;
  offsetTop: number;
}

interface Props {
  comments: Comment[];
  sceneApi: SceneApi;
  viewport: Viewport;
  /** While true, a click on the canvas drops a new comment there. */
  placing: boolean;
  onPlaced: () => void;
  onChanged: () => void;
  onError: (message: string) => void;
  /** Member id, or null for a guest; decides which comments can be deleted. */
  userId: string | null;
  isAdmin: boolean;
  openThread: string | null;
  setOpenThread: (id: string | null) => void;
}

const initials = (name: string) =>
  name
    .split(/\s+/)
    .map((p) => p[0])
    .slice(0, 2)
    .join("")
    .toUpperCase() || "?";

export const threadsOf = (comments: Comment[]) => {
  const roots = comments.filter((c) => !c.threadId);
  // O número é o do pino: a ordem de criação, contando as conversas resolvidas.
  return roots.map((root, i) => ({ root, n: i + 1, replies: comments.filter((c) => c.threadId === root.id) }));
};

/** Pins over the canvas, the composer for a new comment and the open thread. */
export const CommentLayer = (p: Props) => {
  const [draft, setDraft] = useState<{ x: number; y: number } | null>(null);
  const threads = useMemo(() => threadsOf(p.comments), [p.comments]);
  const vp = p.viewport;

  const toScreen = (x: number, y: number) => sceneToViewport(x, y, vp);
  const run = async (fn: () => Promise<unknown>) => {
    try {
      await fn();
      p.onChanged();
    } catch (e) {
      p.onError(e instanceof ApiError ? e.message : "Não foi possível salvar o comentário.");
    }
  };

  useEffect(() => {
    if (!p.placing) setDraft(null);
  }, [p.placing]);

  const open = threads.find((t) => t.root.id === p.openThread);

  // Com o balão aberto, o teclado e a área de transferência não mudam o desenho.
  const balloon = !!draft || !!open;
  useEffect(() => {
    if (balloon) return guardCanvas(window);
  }, [balloon]);

  return (
    <>
      {p.placing && !draft && (
        <div
          className="absolute inset-0 z-30 cursor-crosshair"
          title="Clique onde quer comentar"
          onClick={(e) => {
            const pt = viewportToScene(e.clientX, e.clientY, vp);
            p.setOpenThread(null);
            setDraft(pt);
          }}
        />
      )}
      {threads
        .filter((t) => !t.root.resolvedAt || t.root.id === p.openThread)
        .map((t) => {
          const at = toScreen(t.root.x, t.root.y);
          return (
            <button
              key={t.root.id}
              type="button"
              className={cn(
                "absolute z-[25] flex size-[26px] -translate-x-1 -translate-y-[26px] items-center justify-center rounded-[13px_13px_13px_2px] border-2 border-background shadow-md",
                t.root.resolvedAt ? "bg-muted-foreground" : "bg-primary",
                t.root.id === p.openThread && "outline-2 outline-offset-2 outline-ring",
              )}
              style={{ left: at.x - p.viewport.offsetLeft, top: at.y - p.viewport.offsetTop }}
              title={`${t.root.authorName}: ${t.root.body}`}
              aria-label={`Comentário ${t.n} de ${t.root.authorName}`}
              onClick={() => {
                setDraft(null);
                p.setOpenThread(t.root.id === p.openThread ? null : t.root.id);
              }}
            >
              <span className="text-xs font-semibold text-primary-foreground">{t.n}</span>
            </button>
          );
        })}
      {draft && (
        <Popover at={toScreen(draft.x, draft.y)}>
          <Composer
            placeholder="Escreva um comentário"
            submit="Comentar"
            autoFocus
            onCancel={() => {
              setDraft(null);
              p.onPlaced();
            }}
            onSubmit={(body) =>
              run(async () => {
                const c = await p.sceneApi.addComment({ body, x: draft.x, y: draft.y });
                setDraft(null);
                p.onPlaced();
                p.setOpenThread(c.id);
              })
            }
          />
        </Popover>
      )}
      {open && (
        <Popover at={toScreen(open.root.x, open.root.y)}>
          <div className="flex max-h-60 flex-col gap-2 overflow-y-auto">
            {[open.root, ...open.replies].map((c) => (
              <div key={c.id}>
                <div className="flex items-center gap-1.5">
                  <strong className="min-w-0 truncate">{c.authorName}</strong>
                  <span className="text-xs text-muted-foreground">{timeAgo(c.createdAt)}</span>
                  <span className="flex-1" />
                  {(p.isAdmin || (p.userId && c.authorId === p.userId)) && (
                    <IconButton
                      label="Excluir comentário"
                      className="size-6"
                      onClick={() => {
                        if (confirm(c.threadId ? "Excluir esta resposta?" : "Excluir a conversa inteira?")) {
                          void run(() => p.sceneApi.deleteComment(c.id));
                          if (!c.threadId) p.setOpenThread(null);
                        }
                      }}
                    >
                      <Icon icon={X} />
                    </IconButton>
                  )}
                </div>
                <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{c.body}</p>
              </div>
            ))}
          </div>
          <Composer
            placeholder="Responder"
            submit="Responder"
            onSubmit={(body) => run(() => p.sceneApi.addComment({ body, threadId: open.root.id }))}
          />
          <div className="flex min-w-0 items-center gap-2">
            <Action
              variant="ghost"
              onClick={() => {
                void run(() => p.sceneApi.patchComment(open.root.id, { resolved: !open.root.resolvedAt }));
                if (!open.root.resolvedAt) p.setOpenThread(null);
              }}
            >
              {open.root.resolvedAt ? "Reabrir" : "Resolver"}
            </Action>
            <span className="flex-1" />
            <Action variant="ghost" onClick={() => p.setOpenThread(null)}>
              Fechar
            </Action>
          </div>
        </Popover>
      )}
    </>
  );
};

/** Keeps a floating box next to a screen point without letting it leave the window. */
const Popover = ({ at, children }: { at: { x: number; y: number }; children: React.ReactNode }) => {
  const box = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState(0);
  // A altura muda com o tamanho da conversa: sem ela, os botões saem pela borda de baixo.
  useLayoutEffect(() => {
    setHeight(box.current?.offsetHeight ?? 0);
  });
  const width = Math.min(300, window.innerWidth - 24);
  const left = Math.max(12, Math.min(at.x + 18, window.innerWidth - width - 12));
  const top = popoverTop(at.y - 10, height, window.innerHeight);
  return (
    <div ref={box} className="fixed z-40 flex max-h-[calc(100dvh-24px)] flex-col gap-2 overflow-y-auto rounded-2xl border border-border bg-popover p-3 text-popover-foreground shadow-lg" style={{ left, top, width }} onPointerDown={(e) => e.stopPropagation()}>
      {children}
    </div>
  );
};

const Composer = (props: {
  placeholder: string;
  submit: string;
  autoFocus?: boolean;
  onSubmit: (body: string) => Promise<void> | void;
  onCancel?: () => void;
}) => {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const send = async () => {
    const body = text.trim();
    if (!body || busy) return;
    setBusy(true);
    await props.onSubmit(body);
    setBusy(false);
    setText("");
  };
  return (
    <div className="flex flex-col gap-1.5">
      <Textarea
        className="min-h-0"
        autoFocus={props.autoFocus}
        rows={2}
        value={text}
        placeholder={props.placeholder}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          // The canvas listens for keys globally; typing here must not draw.
          e.stopPropagation();
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) void send();
          if (e.key === "Escape") props.onCancel?.();
        }}
      />
      <div className="flex min-w-0 items-center gap-2">
        {props.onCancel && (
          <Action variant="ghost" onClick={props.onCancel}>
            Cancelar
          </Action>
        )}
        <span className="flex-1" />
        <Action variant="primary" disabled={!text.trim() || busy} onClick={() => void send()}>
          {props.submit}
        </Action>
      </div>
    </div>
  );
};

/** The side panel: every conversation of the scene, open or resolved. */
export const CommentsPanel = (props: {
  comments: Comment[];
  sceneApi: SceneApi;
  canComment: boolean;
  placing: boolean;
  onPlace: () => void;
  onFocus: (c: Comment) => void;
  onChanged: () => void;
  onError: (message: string) => void;
}) => {
  const [resolvedTab, setResolvedTab] = useState(false);
  const threads = threadsOf(props.comments);
  const open = threads.filter((t) => !t.root.resolvedAt);
  const visible = resolvedTab ? threads.filter((t) => t.root.resolvedAt) : open;

  const toggleResolved = async (c: Comment) => {
    try {
      await props.sceneApi.patchComment(c.id, { resolved: !c.resolvedAt });
      props.onChanged();
    } catch (e) {
      props.onError(e instanceof ApiError ? e.message : "Não foi possível salvar o comentário.");
    }
  };

  const tab = (resolved: boolean, label: string) => (
    <button
      type="button"
      aria-pressed={resolvedTab === resolved}
      onClick={() => setResolvedTab(resolved)}
      className={cn("h-7 rounded-full px-3 text-[13px]", resolvedTab === resolved ? "bg-background font-medium shadow-sm" : "text-muted-foreground hover:text-foreground")}
    >
      {label}
    </button>
  );

  return (
    <>
      <PanelToolbar>
        <div role="group" aria-label="Filtro" className="flex gap-0.5 rounded-full bg-muted p-0.5">
          {tab(false, `Abertos · ${open.length}`)}
          {tab(true, `Resolvidos · ${threads.length - open.length}`)}
        </div>
      </PanelToolbar>
      <PanelBody>
        {visible.length === 0 && <p className="text-muted-foreground">{resolvedTab ? "Nenhum comentário resolvido." : "Nenhum comentário aberto."}</p>}
        {visible.map((t) => (
          <article key={t.root.id} className="flex shrink-0 flex-col gap-2.5 rounded-xl p-3 ring-1 ring-foreground/10">
            <button type="button" className="flex w-full flex-col gap-2.5 rounded-lg text-left" title="Ver no desenho" onClick={() => props.onFocus(t.root)}>
              <span className="flex w-full items-center gap-2">
                <span className="flex size-[22px] items-center justify-center rounded-[11px_11px_11px_2px] bg-primary text-[11px] font-semibold text-primary-foreground">{t.n}</span>
                <span className="flex-1" />
                {t.root.resolvedAt && (
                  <Badge variant="secondary">
                    <Icon icon={Check} />
                    Resolvido
                  </Badge>
                )}
              </span>
              {[t.root, ...t.replies].map((c) => (
                <span key={c.id} className="flex w-full gap-2">
                  <span aria-hidden="true" className="flex size-6 shrink-0 items-center justify-center rounded-full bg-muted text-[10px] font-semibold">
                    {initials(c.authorName)}
                  </span>
                  <span className="flex min-w-0 flex-col gap-0.5">
                    <span className="text-xs">
                      <strong className="font-semibold">{c.authorName}</strong> <span className="text-muted-foreground">· {timeAgo(c.createdAt)}</span>
                    </span>
                    <span className="whitespace-pre-wrap text-[13px] leading-snug [overflow-wrap:anywhere]">{c.body}</span>
                  </span>
                </span>
              ))}
            </button>
            <div className="flex gap-1.5">
              <Action variant="ghost" size="xs" onClick={() => props.onFocus(t.root)}>
                Responder
              </Action>
              {props.canComment && (
                <Action size="xs" onClick={() => void toggleResolved(t.root)}>
                  <Icon icon={t.root.resolvedAt ? RotateCcw : Check} />
                  {t.root.resolvedAt ? "Reabrir" : "Resolver"}
                </Action>
              )}
            </div>
          </article>
        ))}
      </PanelBody>
      {props.canComment && (
        <PanelFooter>
          <Action variant={props.placing ? "secondary" : "primary"} onClick={props.onPlace}>
            <Icon icon={Plus} />
            {props.placing ? "Clique no desenho…" : "Novo comentário"}
          </Action>
        </PanelFooter>
      )}
    </>
  );
};
