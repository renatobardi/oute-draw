// Barra flutuante da chamada (print 05-editor-chamada): quem está, há quanto tempo,
// microfone, tela e sair.
import { Mic, MicOff, MonitorUp, PhoneOff } from "lucide-react";
import { useEffect, useState } from "react";

import { Icon } from "../ui/components";
import { cn } from "../ui/cn";
import { IconButton } from "./Chrome";
import { callClock, people } from "./labels";

export const CallBar = (p: {
  since: number;
  count: number;
  muted: boolean;
  sharing: boolean;
  onMute: () => void;
  onScreen: () => void;
  onLeave: () => void;
}) => {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  return (
    <div
      role="group"
      aria-label="Chamada em andamento"
      className="pointer-events-auto absolute bottom-16 left-1/2 flex w-max -translate-x-1/2 items-center gap-2 rounded-full border border-border bg-card py-1.5 pl-3.5 pr-1.5 shadow-lg @min-[62rem]:bottom-3 @max-[28rem]:left-[calc(50%+1.25rem)]"
    >
      <span aria-hidden="true" className="size-2 shrink-0 rounded-full bg-[var(--role-data)]" />
      <span className="whitespace-nowrap text-[13px] tabular-nums">
        <span className="@max-[36rem]:hidden">Em chamada · </span>
        {people(p.count)} · {callClock(now - p.since)}
      </span>
      <IconButton
        label={p.muted ? "Ativar microfone" : "Silenciar microfone"}
        pressed={p.muted}
        onClick={p.onMute}
        className={cn("size-8 rounded-full", p.muted && "bg-destructive/10! text-destructive-ink!")}
      >
        <Icon icon={p.muted ? MicOff : Mic} />
      </IconButton>
      <IconButton label={p.sharing ? "Parar de compartilhar tela" : "Compartilhar tela"} pressed={p.sharing} onClick={p.onScreen} className="size-8 rounded-full">
        <Icon icon={MonitorUp} />
      </IconButton>
      <button
        type="button"
        aria-label="Sair da chamada"
        onClick={p.onLeave}
        className="inline-flex h-8 items-center gap-1.5 rounded-full bg-destructive/10 px-3 text-sm font-medium text-destructive-ink hover:bg-destructive/20 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-ring"
      >
        <Icon icon={PhoneOff} />
        Sair
      </button>
    </div>
  );
};
