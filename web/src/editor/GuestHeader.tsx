// Topo de quem abre um desenho por link (docs/design/draw-v1, prints 06-link-pode-ver e -editar).
import { Download, Lock, Pencil, Presentation as PresentationIcon } from "lucide-react";
import type { ReactNode } from "react";

import { Badge, Icon, Sakura } from "../ui/components";
import { cn } from "../ui/cn";
import { IconButton } from "./Chrome";
import type { Peer } from "./collab";
import { GUEST_AVATAR, peerLabel } from "./labels";

const initials = (name: string) =>
  name
    .replace(/\s*\(convidado\)$/, "")
    .split(" ")
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0])
    .join("")
    .toUpperCase();

const AVATAR = "-ml-1.5 flex size-7 shrink-0 items-center justify-center rounded-full border-2 border-background text-xs font-semibold first:ml-0";
const PEER_COLORS = ["bg-[var(--presence-blue)]", "bg-[var(--presence-sakura)]"];

export const GuestHeader = (p: {
  title: string;
  /** Para o convidado, o servidor manda aqui o nome de quem criou o link. */
  ownerName: string;
  canEdit: boolean;
  /** Problema a avisar (falha ao salvar, sem conexão); vazio quando está tudo bem. */
  status: string;
  failed: boolean;
  guestName: string;
  peers: Peer[];
  onPresent: () => void;
  onExport: () => void;
  /** Troca entre canvas e documento, nas telas largas. */
  tabs: ReactNode;
}) => (
  <header className="flex h-14 shrink-0 items-center gap-2.5 border-b border-border/50 bg-background px-4 max-sm:gap-1.5 max-sm:px-2">
    <Sakura className="size-[22px] shrink-0" />
    <div className="flex min-w-0 flex-col leading-tight">
      <strong className="truncate font-semibold tracking-tight">{p.title}</strong>
      <span role="status" className={cn("truncate text-xs", p.failed ? "text-destructive" : "text-muted-foreground")}>
        {p.status || (p.ownerName ? `Compartilhado por ${p.ownerName} · Draw` : "Draw")}
      </span>
    </div>
    <Badge variant={p.canEdit ? "default" : "secondary"} className="shrink-0" title={p.canEdit ? "Pode editar" : "Somente leitura"}>
      <Icon icon={p.canEdit ? Pencil : Lock} />
      <span className="max-sm:sr-only">{p.canEdit ? "Pode editar" : "Somente leitura"}</span>
    </Badge>
    {p.tabs}
    <span className="flex-1" />
    {p.canEdit && (
      <div className="mr-1 flex items-center max-sm:hidden">
        <span title={`Você (${p.guestName})`} className={cn(AVATAR, "bg-muted")}>
          {initials(p.guestName)}
        </span>
        {p.peers.slice(0, 4).map((peer, i) => (
          <span key={peer.id} title={peerLabel(peer)} data-guest={peer.guest === true || undefined} className={cn(AVATAR, "text-white", PEER_COLORS[i % PEER_COLORS.length], peer.guest === true && GUEST_AVATAR)}>
            {initials(peer.name)}
          </span>
        ))}
        {p.peers.length > 4 && <span className={cn(AVATAR, "bg-muted")}>+{p.peers.length - 4}</span>}
      </div>
    )}
    <IconButton label="Apresentar em tela cheia" title="Apresentar" onClick={p.onPresent} className="size-8 rounded-full">
      <Icon icon={PresentationIcon} />
    </IconButton>
    <IconButton label="Exportar imagem" onClick={p.onExport} className="size-8 rounded-full">
      <Icon icon={Download} />
    </IconButton>
    <a href="/login" className="inline-flex h-8 shrink-0 items-center rounded-control border border-border bg-input/30 px-3 font-medium no-underline hover:bg-input/50">
      <span className="text-foreground">
        Entrar<span className="max-sm:hidden"> no Draw</span>
      </span>
    </a>
  </header>
);
