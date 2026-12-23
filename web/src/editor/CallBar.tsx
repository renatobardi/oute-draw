// Barra flutuante da chamada (print 05-editor-chamada): quem está, há quanto tempo,
// microfone, tela e sair.
import { Mic, MicOff, MonitorUp, PhoneOff } from "lucide-react";
import { useEffect, useState } from "react";

import { Button, Icon } from "../ui/components";
import { cn } from "../ui/cn";
import { IconButton } from "./Chrome";
import { callClock, initials, people } from "./labels";

export const CallBar = (p: {
  since: number;
  count: number;
  /** Com quem há conexão de mídia aberta: quem recebe o microfone e a tela desta pessoa. */
  linked: { id: string; name: string }[];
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
      <span className="whitespace-nowrap text-sm tabular-nums">
        <span className="@max-[36rem]:hidden">Em chamada · </span>
        {/* Na faixa estreita os círculos de quem está conectado tomam o lugar da contagem. */}
        <span className={cn(p.linked.length > 0 && "@max-[28rem]:hidden")}>{people(p.count)} · </span>
        {callClock(now - p.since)}
      </span>
      {p.linked.length > 0 && (
        <span role="list" aria-label="Recebem o seu áudio" title={`Recebem o seu áudio: ${p.linked.map((l) => l.name).join(", ")}`} className="flex shrink-0 items-center">
          {p.linked.slice(0, 3).map((l) => (
            <span
              key={l.id}
              role="listitem"
              aria-label={l.name}
              className="-ml-1.5 flex size-6 items-center justify-center rounded-full border-2 border-card bg-secondary text-2xs font-semibold first:ml-0"
            >
              {initials(l.name).slice(0, 1) || "?"}
            </span>
          ))}
          {p.linked.length > 3 && (
            <span role="listitem" aria-label={`e mais ${p.linked.length - 3}`} className="-ml-1.5 flex size-6 items-center justify-center rounded-full border-2 border-card bg-muted text-2xs">
              +{p.linked.length - 3}
            </span>
          )}
        </span>
      )}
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
      <Button type="button" variant="destructive" size="sm" aria-label="Sair da chamada" onClick={p.onLeave}>
        <Icon icon={PhoneOff} />
        Sair
      </Button>
    </div>
  );
};
