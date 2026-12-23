import type { Role } from "../../api";
import type { Page } from "../../workspace";

/** As telas do workspace, fora o editor. Cada uma tem endereço (`appPath`). */
export type View = Exclude<Page, { kind: "scene" }>;

export const viewKey = (v: View) => (v.kind === "collection" ? v.id : v.kind);

export const roleLabel: Record<Role, string> = { admin: "Admin", editor: "Editor", viewer: "Leitor" };

export const initials = (name: string) =>
  name
    .split(/[\s.@_-]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0].toUpperCase())
    .join("");
