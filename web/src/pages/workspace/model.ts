import type { Role } from "../../api";

export type View = { kind: "all" } | { kind: "none" } | { kind: "collection"; id: string } | { kind: "trash" } | { kind: "members" } | { kind: "tokens" } | { kind: "settings" } | { kind: "profile" };

export const viewKey = (v: View) => (v.kind === "collection" ? v.id : v.kind);

export const roleLabel: Record<Role, string> = { admin: "Admin", editor: "Editor", viewer: "Leitor" };

export const initials = (name: string) =>
  name
    .split(/[\s.@_-]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0].toUpperCase())
    .join("");
