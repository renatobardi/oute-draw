// O avatar de uma pessoa: a figura guardada no servidor, o desenho gerado ou as iniciais.
import { useState } from "react";

import type { User } from "../api";
import { GRID, avatarColorCss, avatarUrl, generated, hasPicture } from "./avatar";
import { cn } from "./cn";

export type AvatarOf = Pick<User, "id" | "name" | "email" | "avatarKind" | "avatarColor" | "avatarVersion">;

const initials = (name: string) =>
  name
    .split(/[\s.@_-]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => Array.from(w)[0].toUpperCase())
    .join("");

/** Decorativo: o nome da pessoa está sempre escrito ao lado. `size` é uma classe de tamanho (`size-8`). */
export function Avatar({ user, className }: { user: AvatarOf; className?: string }) {
  // A figura que não carrega (apagada, sem rede) cai nas iniciais, sem ícone quebrado.
  const [failed, setFailed] = useState(0);
  const base = cn("flex shrink-0 select-none items-center justify-center overflow-hidden rounded-full font-semibold", className);
  if (hasPicture(user.avatarKind) && failed !== user.avatarVersion) {
    return (
      <span className={cn(base, "bg-muted")} aria-hidden="true">
        <img src={avatarUrl(user.id, user.avatarVersion)} alt="" className="size-full object-cover" draggable={false} onError={() => setFailed(user.avatarVersion)} />
      </span>
    );
  }
  if (user.avatarKind === "generated") {
    const g = generated(user.id);
    return (
      <span className={cn(base, "bg-muted")} aria-hidden="true">
        <svg viewBox="0 0 7 7" className="size-full" fill={avatarColorCss(user.avatarColor || g.color)}>
          {g.cells.map((on, i) => on && <rect key={i} x={1 + (i % GRID)} y={1 + Math.floor(i / GRID)} width="1.02" height="1.02" />)}
        </svg>
      </span>
    );
  }
  const color = avatarColorCss(user.avatarColor);
  return (
    <span className={cn(base, color ? "text-white" : "bg-muted")} style={color ? { backgroundColor: color } : undefined} aria-hidden="true">
      {initials(user.name || user.email)}
    </span>
  );
}
