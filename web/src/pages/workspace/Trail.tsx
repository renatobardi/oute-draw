import { ChevronRight } from "lucide-react";

import { Icon } from "../../ui/components";

/** A trilha do cabeçalho: o workspace aberto e a tela. O nome do workspace é texto de usuário: sai truncado, e inteiro no `title`. */
export const Trail = ({ workspace, title }: { workspace?: string; title: string }) => (
  <nav aria-label="Trilha" className="flex min-w-0 flex-1 items-center gap-1.5 text-muted-foreground">
    <span className="min-w-0 max-w-[45%] truncate" title={workspace}>
      {workspace ?? "Desenhos"}
    </span>
    <Icon icon={ChevronRight} size={14} className="shrink-0" />
    <span className="min-w-0 truncate text-foreground">{title}</span>
  </nav>
);
