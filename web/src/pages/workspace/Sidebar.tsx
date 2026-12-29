import { ChevronsUpDown, Folder, LogOut, Moon, Plus, ShieldCheck, Sun } from "lucide-react";
import { useState } from "react";

import type { Collection, Me } from "../../api";
import { Avatar } from "../../ui/Avatar";
import { cn } from "../../ui/cn";
import { Button, Icon, Logo } from "../../ui/components";
import { setTheme } from "../../ui/theme";
import { useTheme } from "../../ui/useTheme";
import { ROLE_LABEL, administers } from "../../workspace";
import { SearchField } from "./ListTools";
import { ActionsMenu } from "./Menu";
import { viewKey, type View } from "./model";
import { pickCollections } from "./search";

export interface Counts {
  all?: number;
  none?: number;
  trash?: number;
  members?: number;
}

/** A partir de quantas coleções a barra tem o campo de busca (#497). */
const SEARCH_FROM = 8;

export const Sidebar = ({
  me,
  view,
  collections,
  counts,
  canEdit,
  open,
  onView,
  onNewCollection,
  onWorkspace,
  onNewWorkspace,
  onPlatform,
}: {
  me: Me | null;
  view: View;
  collections: Collection[];
  counts: Counts;
  canEdit: boolean;
  open: boolean;
  onView: (v: View) => void;
  onNewCollection: () => void;
  /** Trocar de workspace: o slug escolhido no seletor. */
  onWorkspace: (slug: string) => void;
  onNewWorkspace: () => void;
  /** Abrir a administração da plataforma (só para quem a administra). */
  onPlatform: () => void;
}) => {
  // O tema também se troca no Perfil.
  const dark = useTheme() === "dark";
  const [query, setQuery] = useState("");
  const searchable = collections.length >= SEARCH_FROM;
  // Sem o campo na tela, o que sobrou nele não filtra.
  const shown = searchable ? pickCollections(collections, query) : collections;

  const item = (v: View, label: string, count?: number, folder = false) => {
    // "Tokens de API" se abre por Integrações, e é parte dela na barra.
    const active = viewKey(v) === viewKey(view.kind === "tokens" ? { kind: "integrations" } : view);
    return (
      <button
        type="button"
        aria-current={active ? "page" : undefined}
        className={cn(
          "flex h-9 w-full shrink-0 items-center gap-2 rounded-lg px-2 text-left outline-none focus-visible:ring-3 focus-visible:ring-focus-ring",
          // Receita do Kubo v3 (components/navigation/Sidebar): o item ativo é `--sidebar-accent`, não um botão primário.
          // A barra de 2 px é desvio decidido do Kubo (#235): o fundo sozinho tem 1,04:1 de contraste com a barra lateral.
          active ? "relative bg-sidebar-accent font-medium text-sidebar-accent-foreground before:absolute before:inset-y-2 before:left-0 before:w-0.5 before:rounded-full before:bg-sidebar-primary" : "hover:bg-sidebar-accent",
        )}
        onClick={() => onView(v)}
      >
        {folder && <Icon icon={Folder} size={14} />}
        <span className="grow truncate">{label}</span>
        {count !== undefined && <span className={cn("text-xs font-normal tabular-nums", active ? "text-sidebar-accent-foreground" : "text-muted-foreground")}>{count}</span>}
      </button>
    );
  };

  return (
    <aside
      aria-label="Navegação"
      className={cn(
        "w-64 shrink-0 flex-col gap-1 overflow-y-auto border-r border-sidebar-border bg-sidebar p-3 text-sidebar-foreground md:sticky md:top-0 md:flex md:h-dvh",
        open ? "fixed inset-y-0 left-0 z-10 flex shadow-lg" : "hidden",
      )}
    >
      <Logo className="px-2 pb-3 pt-1" />
      {/* O seletor: o workspace aberto, os outros da pessoa e "Criar workspace". O nome é texto de usuário: sai truncado. */}
      {me?.workspace && (
        <div className="shrink-0 pb-2">
          <ActionsMenu
            label={`Workspace: ${me.workspace.name}. Trocar de workspace`}
            items={[
              ...me.workspaces.map((w, i) => ({
                label: w.name,
                heading: i === 0 ? "Workspaces" : undefined,
                current: w.slug === me.workspace?.slug,
                onSelect: () => onWorkspace(w.slug),
              })),
              { label: "Criar workspace", icon: Plus, separated: true, onSelect: onNewWorkspace },
              ...(me.platformAdmin ? [{ label: "Administrar a plataforma", icon: ShieldCheck, onSelect: onPlatform }] : []),
            ]}
          >
            <span className="min-w-0 grow truncate">{me.workspace.name}</span>
            <Icon icon={ChevronsUpDown} className="text-muted-foreground" />
          </ActionsMenu>
        </div>
      )}
      {item({ kind: "all" }, "Todos os desenhos", counts.all)}
      {item({ kind: "none" }, "Sem coleção", counts.none)}
      <div className="flex items-center justify-between px-2 pb-1 pt-3">
        <span className="text-xs font-medium text-muted-foreground">Coleções</span>
        {canEdit && (
          <Button variant="ghost" size="icon-xs" aria-label="Nova coleção" title="Nova coleção" onClick={onNewCollection}>
            <Icon icon={Plus} />
          </Button>
        )}
      </div>
      {searchable && <SearchField className="shrink-0 pb-1" label="Buscar coleção" value={query} onChange={setQuery} />}
      {shown.map((c) => (
        <div key={c.id}>{item({ kind: "collection", id: c.id }, c.name, c.sceneCount, true)}</div>
      ))}
      {collections.length === 0 && <p className="px-2 text-xs text-muted-foreground">Nenhuma coleção ainda.</p>}
      {collections.length > 0 && shown.length === 0 && (
        <div className="flex shrink-0 flex-col items-start gap-1.5 px-2 text-xs">
          <span className="text-muted-foreground">Nada encontrado</span>
          <Button variant="outline" size="xs" onClick={() => setQuery("")}>
            Limpar busca
          </Button>
        </div>
      )}
      <div className="h-3 shrink-0" />
      {item({ kind: "trash" }, "Lixeira", counts.trash)}
      {item({ kind: "members" }, "Membros", counts.members)}
      <div className="min-h-4 grow" />
      {/* Os dois itens da conta ficam no pé da barra, junto do bloco da pessoa. */}
      {administers(me?.workspace) && item({ kind: "audit" }, "Auditoria")}
      {item({ kind: "integrations" }, "Integrações")}
      {item({ kind: "settings" }, "Configurações")}
      <div className="h-2 shrink-0" />
      <div className="flex items-center gap-2 border-t border-sidebar-border px-1 pt-3">
        {me && (
          <button
            type="button"
            aria-current={view.kind === "profile" ? "page" : undefined}
            aria-label={`Perfil de ${me.user.name || me.user.email}`}
            title={`Perfil de ${me.user.name} · ${me.user.email}`}
            className={cn(
              "flex min-w-0 grow items-center gap-2 rounded-lg p-1 text-left outline-none focus-visible:ring-3 focus-visible:ring-focus-ring",
              view.kind === "profile" ? "bg-sidebar-accent text-sidebar-accent-foreground" : "hover:bg-sidebar-accent",
            )}
            onClick={() => onView({ kind: "profile" })}
          >
            <Avatar user={me.user} className="size-8 text-xs" />
            <span className="flex min-w-0 grow flex-col leading-tight">
              <span className="truncate text-sm font-medium">{me.user.name || me.user.email}</span>
              <span className="truncate text-xs text-muted-foreground">{me.user.title || (me.workspace ? ROLE_LABEL[me.workspace.role] : "")}</span>
            </span>
          </button>
        )}
        <Button
          variant="ghost"
          size="icon-sm"
          className="ml-auto"
          aria-label={dark ? "Tema claro" : "Tema escuro"}
          title={dark ? "Tema claro" : "Tema escuro"}
          onClick={() => {
            setTheme(dark ? "light" : "dark");
          }}
        >
          <Icon icon={dark ? Sun : Moon} />
        </Button>
        <a
          href="/oauth2/sign_out?rd=%2F"
          aria-label="Sair"
          title="Sair"
          className="inline-flex size-8 shrink-0 items-center justify-center rounded-full text-muted-foreground outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-focus-ring"
        >
          <Icon icon={LogOut} />
        </a>
      </div>
    </aside>
  );
};
