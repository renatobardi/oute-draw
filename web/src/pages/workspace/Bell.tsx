// O sino do workspace: as menções em comentários, com o que ainda não foi lido (#150).
import { Bell as BellIcon } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

import { api, timeAgo, type Notice } from "../../api";
import { navigate } from "../../nav";
import { cn } from "../../ui/cn";
import { Button, Icon } from "../../ui/components";

/** De quanto em quanto tempo o sino confere se há menção nova. */
const REFRESH_MS = 60_000;

export const Bell = () => {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<Notice[]>([]);
  const [unread, setUnread] = useState(0);
  const [failed, setFailed] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const button = useRef<HTMLButtonElement>(null);

  const load = useCallback(() => {
    api
      .notices()
      .then((r) => {
        setItems(r.items);
        setUnread(r.unread);
        setFailed(false);
        setLoaded(true);
      })
      .catch(() => setFailed(true));
  }, []);

  useEffect(() => {
    load();
    const timer = setInterval(load, REFRESH_MS);
    window.addEventListener("focus", load);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", load);
    };
  }, [load]);

  const close = useCallback(() => {
    setOpen(false);
    button.current?.focus();
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, close]);

  const read = async (n: Notice) => {
    setOpen(false);
    // Marcar como lida não pode impedir de abrir o desenho.
    await api.markNoticesRead(n.commentId).catch(() => undefined);
    navigate(`/scene/${n.sceneId}`);
  };

  const readAll = async () => {
    await api.markNoticesRead().catch(() => undefined);
    load();
  };

  const label = unread > 0 ? `Menções: ${unread} ${unread === 1 ? "não lida" : "não lidas"}` : "Menções";
  return (
    <div className="relative">
      <Button ref={button} variant="ghost" size="sm" className="relative !size-8 !px-0" aria-label={label} aria-expanded={open} title="Menções" onClick={() => setOpen((o) => !o)}>
        <Icon icon={BellIcon} />
        {unread > 0 && (
          <span aria-hidden="true" className="absolute -right-1 -top-1 flex min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-semibold leading-4 text-primary-foreground">
            {unread > 9 ? "9+" : unread}
          </span>
        )}
      </Button>
      {open && (
        <>
          <div className="fixed inset-0 z-20" onClick={close} />
          <div
            role="region"
            aria-label="Menções"
            className="fixed inset-x-3 top-16 z-30 flex max-h-[min(28rem,calc(100dvh-5rem))] flex-col overflow-hidden rounded-2xl border border-border bg-popover text-popover-foreground shadow-lg sm:absolute sm:inset-x-auto sm:right-0 sm:top-full sm:mt-2 sm:w-[22rem]"
          >
            <div className="flex items-center gap-2 border-b border-border px-3 py-2">
              <h2 className="grow text-sm font-semibold">Menções</h2>
              <Button variant="ghost" size="xs" disabled={unread === 0} onClick={() => void readAll()}>
                Marcar todas como lidas
              </Button>
            </div>
            <ul className="flex flex-col overflow-y-auto p-1">
              {failed && !loaded && <li className="px-3 py-6 text-center text-destructive">Não foi possível carregar as menções.</li>}
              {loaded && items.length === 0 && <li className="px-3 py-6 text-center text-muted-foreground">Nenhuma menção ainda. Quando alguém escrever @ com o seu nome num comentário, aparece aqui.</li>}
              {items.map((n) => (
                <li key={n.commentId}>
                  <button type="button" className={cn("flex w-full flex-col gap-0.5 rounded-xl px-3 py-2 text-left outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50", !n.readAt && "bg-primary/5")} onClick={() => void read(n)}>
                    <span className="flex items-center gap-2 text-xs text-muted-foreground">
                      {!n.readAt && <span aria-label="Não lida" className="size-2 shrink-0 rounded-full bg-primary" />}
                      <span className="truncate">
                        <strong className="font-semibold text-foreground">{n.authorName}</strong> mencionou você em {n.sceneTitle}
                      </span>
                      <span className="ml-auto shrink-0">{timeAgo(n.createdAt)}</span>
                    </span>
                    <span className="line-clamp-2 text-[13px] [overflow-wrap:anywhere]">{n.excerpt}</span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        </>
      )}
    </div>
  );
};
