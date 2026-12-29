// Workspace no DS do Kubo. Aqui ficam o estado e as chamadas da API; as telas estão em ./workspace.
import { ArchiveRestore, Copy, Download, FilePen, LayoutGrid, List, Lock, Menu as MenuIcon, Pencil, Plus, Trash2, TriangleAlert, Type, X, FolderOpen, Upload } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

import { ApiError, api, type Collection, type Me, type Member, type SceneMeta } from "../api";
import { queuePending } from "../dsl/pending";
import type { Origin } from "../backTarget";
import { navigate, openScene, pagePath } from "../nav";
import { Button, Icon, Segmented, SegmentedItem } from "../ui/components";
import { pageTitle } from "../ui/title";
import { ADMIN_PATH, NEW_WORKSPACE_PATH, SCENE_SORTS, administers, aiWorks, appPath, daysLabel, layoutKey, readChoice, type ListChoice, type SceneSort } from "../workspace";
import { swap } from "./workspace/autoRefresh";
import { useAutoRefresh } from "./workspace/useAutoRefresh";
import { ConfirmDialog, ExportDialog, ImportDialog, NameDialog, type ExportFormat } from "./workspace/dialogs";
import { exportScene, importFiles } from "./workspace/files";
import { Empty, ListTools, NoMatch, SearchField, ToolSelect } from "./workspace/ListTools";
import { Audit } from "./workspace/Audit";
import { Members } from "./workspace/Members";
import type { MenuEntry } from "./workspace/Menu";
import { viewKey, type View } from "./workspace/model";
import { NewDrawingDialog } from "./workspace/NewDrawing";
import { SceneGrid, SceneSkeleton, SceneTable } from "./workspace/Scenes";
import { Bell } from "./workspace/Bell";
import { Sidebar } from "./workspace/Sidebar";
import { Trail } from "./workspace/Trail";
import { Profile } from "./workspace/Profile";
import { Settings } from "./workspace/Settings";
import { Integrations } from "./workspace/Integrations";
import { Tokens } from "./workspace/Tokens";
import type { Model } from "../models/index.ts";

type Modal =
  | { kind: "new" }
  | { kind: "import" }
  | { kind: "newCollection" }
  | { kind: "renameCollection"; id: string; name: string }
  | { kind: "deleteCollection"; id: string; name: string }
  | { kind: "rename"; scene: SceneMeta }
  | { kind: "export"; scene: SceneMeta }
  | { kind: "purge"; scene: SceneMeta }
  | { kind: "emptyTrash" };

type Layout = "grid" | "list";

// Grade ou lista é escolha de cada workspace: a de um não muda a do outro.
const savedLayout = (slug: string): Layout => {
  try {
    return localStorage.getItem(layoutKey(slug)) === "list" ? "list" : "grid";
  } catch {
    return "grid";
  }
};

/** O nome de cada ordem, como o menu a oferece; no título da lista ela vem no meio da frase. */
const SORT_LABEL: Record<SceneSort, string> = {
  updated: "Edição recente",
  name: "Nome de A a Z",
  "name-desc": "Nome de Z a A",
  created: "Criação mais recente",
  "created-asc": "Criação mais antiga",
};

/**
 * As telas de um workspace. `me` já vem com o workspace aberto e o papel da pessoa nele; `view` vem do
 * endereço. Quem monta dá uma `key` por workspace: ao trocar, nada do anterior fica na tela.
 */
export const Dashboard = ({ me, view, onAccount }: { me: Me; view: View; onAccount: () => void }) => {
  const slug = me.workspace?.slug ?? "";
  const suspended = !!me.workspace && me.workspace.status !== "active";
  const [collections, setCollections] = useState<Collection[]>([]);
  const [scenes, setScenes] = useState<SceneMeta[] | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [everything, setEverything] = useState<SceneMeta[] | null>(null);
  const [trashed, setTrashed] = useState<SceneMeta[] | null>(null);
  const [users, setUsers] = useState<Member[] | null>(null);
  const [query, setQuery] = useState("");
  const [error, setError] = useState("");
  const [modal, setModal] = useState<Modal | null>(null);
  const [layout, setLayout] = useState<Layout>(() => savedLayout(slug));
  const [navOpen, setNavOpen] = useState(false);
  const [busy, setBusy] = useState<"create" | "import" | "trash" | null>(null);
  const request = useRef(0);

  const canEdit = me.user.role !== "viewer";
  const fail = useCallback(
    (e: unknown) => {
      setError(e instanceof ApiError ? e.message : "Não foi possível concluir. Recarregue a página e tente de novo.");
      // "Não encontrado" também é a resposta para quem deixou de ser membro: a associação é conferida de novo.
      // Suspenso enquanto a tela estava aberta: relida a conta, aparece o aviso e somem os botões de alterar.
      if (e instanceof ApiError && (e.status === 404 || e.detail === "this workspace is suspended")) onAccount();
    },
    [onAccount],
  );
  const close = () => setModal(null);

  const loadCollections = useCallback(() => api.collections().then(setCollections).catch(fail), [fail]);
  const loadUsers = useCallback(() => api.users().then(setUsers).catch(fail), [fail]);
  // Contadores da barra lateral: a lista inteira e a lixeira.
  const loadCounts = useCallback(() => {
    api.scenes({}).then(setEverything).catch(fail);
    api.scenes({ trash: true }).then(setTrashed).catch(fail);
  }, [fail]);
  const listsScenes = view.kind !== "members" && view.kind !== "integrations" && view.kind !== "tokens" && view.kind !== "settings" && view.kind !== "profile" && view.kind !== "audit";
  // A ordem e o filtro vêm do endereço, junto com a tela (#497).
  const choice = "choice" in view ? view.choice : undefined;
  const sceneFilter = useCallback(
    () => ({
      collection: view.kind === "collection" ? view.id : view.kind === "none" ? "none" : choice?.collection,
      q: query.trim(),
      trash: view.kind === "trash",
      owner: choice?.owner,
      sort: choice?.sort,
    }),
    [view, choice, query],
  );
  const loadScenes = useCallback(() => {
    if (!listsScenes) return;
    // A resposta de um filtro antigo que chega atrasada é ignorada.
    const mine = ++request.current;
    setLoadFailed(false);
    api
      .scenes(sceneFilter())
      .then((list) => mine === request.current && setScenes(list))
      .catch((e) => {
        if (mine !== request.current) return;
        setLoadFailed(true);
        fail(e);
      });
  }, [listsScenes, sceneFilter, fail]);

  useEffect(() => {
    document.title = pageTitle(me.workspace?.name);
    loadCollections();
    loadCounts();
    loadUsers();
  }, [me.workspace?.name, loadCollections, loadCounts, loadUsers]);

  // Typing in the search box must not fire a request per keystroke.
  useEffect(() => {
    const t = setTimeout(loadScenes, query ? 250 : 0);
    return () => clearTimeout(t);
  }, [loadScenes, query]);

  // A atualização que ninguém pediu (#496). Só o que já está na tela é pedido de novo, e falha de rede
  // não aparece: o ciclo seguinte tenta outra vez.
  useAutoRefresh(() => {
    const quiet = (e: unknown) => {
      if (e instanceof ApiError && (e.status === 404 || e.detail === "this workspace is suspended")) fail(e);
    };
    const again = <T,>(had: T | null, ask: (had: T) => Promise<T>, set: (change: (current: T | null) => T | null) => void) =>
      had === null ? undefined : ask(had).then((next) => set(swap<T | null>(had, next)), quiet);
    return Promise.all([
      listsScenes ? again(scenes, (had) => api.scenes(sceneFilter(), had), setScenes) : undefined,
      again(everything, (had) => api.scenes({}, had), setEverything),
      again(trashed, (had) => api.scenes({ trash: true }, had), setTrashed),
      api.collections(collections).then((next) => setCollections(swap(collections, next)), quiet),
      again(users, (had) => api.users(had), setUsers),
    ]);
  });

  const refresh = () => {
    loadScenes();
    loadCollections();
    loadCounts();
  };

  // A tela é o endereço: trocar de tela é navegar, e o botão de voltar do navegador desfaz.
  const go = (next: View) => {
    setNavOpen(false);
    navigate(pagePath(next));
  };
  const origin: Origin | undefined = view.kind === "all" || view.kind === "none" || view.kind === "trash" || view.kind === "collection" ? view : undefined;
  // Outra tela, ou a mesma com outra ordem ou outro filtro: a lista que estava na tela já não vale.
  const at = `${viewKey(view)}?${new URLSearchParams({ ...choice })}`;
  const shown = useRef(at);
  useEffect(() => {
    if (shown.current === at) return;
    shown.current = at;
    setScenes(null);
    if (view.kind === "members") loadUsers();
  }, [at, view.kind, loadUsers]);

  // Escolher é navegar: o voltar do navegador desfaz.
  const choose = (part: ListChoice) => {
    if (origin) navigate(pagePath({ ...origin, choice: readChoice({ ...choice, ...part }, origin.kind) }));
  };
  const people = (users ?? []).map((u): [string, string] => [u.id, u.name || u.email]).sort((a, b) => a[1].localeCompare(b[1], "pt-BR"));
  /** As opções, mais a que veio no endereço e já não existe, para o campo não ficar em branco. */
  const withChosen = (options: [string, string][], value: string | undefined, gone: string): [string, string][] =>
    value && !options.some(([v]) => v === value) ? [...options, [value, gone]] : options;

  const act = async (fn: () => Promise<unknown>) => {
    try {
      await fn();
      refresh();
    } catch (e) {
      fail(e);
    }
  };

  const createScene = async (template?: Model, pasted?: string) => {
    // O modelo com código segue o caminho do código colado.
    const code = pasted ?? template?.code;
    if (busy) return;
    setBusy("create");
    try {
      const elements = template?.elements ? (await import("../engine")).restoreScene(template.elements()) : undefined;
      const { id } = await api.createScene({
        title: template?.name ?? "Sem título",
        collectionId: view.kind === "collection" ? view.id : null,
        elements,
      });
      // O editor do desenho novo abre o painel de código e desenha.
      if (code !== undefined) queuePending(id, code);
      openScene(id, origin);
    } catch (e) {
      close();
      fail(e);
    } finally {
      setBusy(null);
    }
  };

  const newCollection = async (name: string) => {
    try {
      const c = await api.createCollection(name);
      await loadCollections();
      go({ kind: "collection", id: c.id });
    } catch (e) {
      fail(e);
    }
  };

  const deleteCollection = async (id: string) => {
    try {
      await api.deleteCollection(id);
      go({ kind: "all" });
      loadCollections();
      loadCounts();
    } catch (e) {
      fail(e);
    }
  };

  const runImport = async (files: File[], collectionId: string | null) => {
    setBusy("import");
    const { ok, failed, notices } = await importFiles(files, collectionId);
    setBusy(null);
    const problems = failed.length ? `Não foi possível importar: ${failed.join(", ")}. ` : "";
    setError(problems + (notices.length ? `Importado com ressalvas: ${notices.slice(0, 6).join("; ")}${notices.length > 6 ? ` e mais ${notices.length - 6}` : ""}.` : ""));
    if (ok) refresh();
  };

  // Não há rota para esvaziar: exclui um por um e para no primeiro erro, mostrando o que sobrou.
  const emptyTrash = async () => {
    setBusy("trash");
    try {
      for (const s of await api.scenes({ trash: true })) await api.purgeScene(s.id);
    } catch (e) {
      fail(e);
    }
    setBusy(null);
    refresh();
  };

  const runExport = (scene: SceneMeta, format: ExportFormat) => {
    exportScene(scene.id, scene.title, format).catch((e) => setError(e instanceof ApiError ? e.message : "Não foi possível exportar o desenho."));
  };

  const pickLayout = (next: Layout) => {
    setLayout(next);
    try {
      localStorage.setItem(layoutKey(slug), next);
    } catch {
      // Sem armazenamento a escolha vale só nesta página.
    }
  };

  const menuFor = (s: SceneMeta): MenuEntry[] => {
    if (view.kind === "trash") {
      if (!canEdit) return [];
      return [
        { label: "Restaurar", icon: ArchiveRestore, onSelect: () => void act(() => api.restoreScene(s.id)) },
        { label: "Excluir de vez", icon: Trash2, destructive: true, onSelect: () => setModal({ kind: "purge", scene: s }) },
      ];
    }
    const open: MenuEntry = { label: "Abrir", icon: FilePen, onSelect: () => openScene(s.id, origin) };
    const download: MenuEntry = { label: "Exportar…", icon: Download, onSelect: () => setModal({ kind: "export", scene: s }) };
    if (!canEdit) return [open, download];
    const targets = [
      ...collections.filter((c) => c.id !== s.collectionId).map((c) => ({ id: c.id as string | null, name: c.name })),
      ...(s.collectionId ? [{ id: null, name: "Sem coleção" }] : []),
    ];
    return [
      open,
      { label: "Renomear", icon: Type, onSelect: () => setModal({ kind: "rename", scene: s }) },
      { label: "Duplicar", icon: Copy, onSelect: () => void act(() => api.duplicateScene(s.id, `${s.title} (cópia)`)) },
      download,
      ...targets.map((t, i) => ({
        label: t.name,
        indent: true,
        heading: i === 0 ? "Mover para coleção" : undefined,
        onSelect: () => void act(() => api.patchScene(s.id, { collectionId: t.id })),
      })),
      { label: "Mover para a lixeira", icon: Trash2, destructive: true, separated: true, onSelect: () => void act(() => api.trashScene(s.id)) },
    ];
  };

  const title =
    view.kind === "all"
      ? "Todos os desenhos"
      : view.kind === "none"
        ? "Sem coleção"
        : view.kind === "trash"
          ? "Lixeira"
          : view.kind === "members"
            ? "Membros"
            : view.kind === "integrations"
              ? "Integrações"
            : view.kind === "tokens"
              ? "Tokens de API"
              : view.kind === "settings"
                ? "Configurações"
                : view.kind === "profile"
                  ? "Perfil"
                : view.kind === "audit"
                  ? "Auditoria"
                : (collections.find((c) => c.id === view.id)?.name ?? "Coleção");

  const count = scenes?.length;
  const subtitle =
    view.kind === "members"
      ? "Pessoas com acesso ao workspace, o papel de cada uma e os convites à espera."
      : view.kind === "integrations"
        ? "Conecte um agente ao Draw, passo a passo, e confira se deu certo."
      : view.kind === "tokens"
        ? "Chaves com que agentes usam o Draw em seu nome."
        : view.kind === "settings"
          ? "O uso do plano, a IA do Draw, o estilo do time e os dados do workspace."
          : view.kind === "profile"
            ? "Como você aparece para as outras pessoas, as suas preferências e os seus dados."
          : view.kind === "audit"
            ? "Quem fez o quê neste workspace, nos últimos 6 meses. Só quem administra vê."
          : view.kind === "trash"
          ? me.retention.trashDays
            ? `Desenhos removidos. Cada um é excluído de vez ${daysLabel(me.retention.trashDays)} depois de vir para cá.`
            : "Desenhos removidos. Ficam aqui até você excluir de vez."
          : count === undefined
            ? " "
            : `${count} ${count === 1 ? "desenho" : "desenhos"} · ordenados por ${SORT_LABEL[choice?.sort ?? "updated"].replace(/^./, (c) => c.toLowerCase())}`;

  const sceneTools = listsScenes && view.kind !== "trash";

  return (
    <div
      className="ui-theme flex min-h-dvh bg-background font-sans text-sm leading-normal text-foreground"
      onKeyDown={(e) => e.key === "Escape" && setNavOpen(false)}
    >
      <Sidebar
        me={me}
        view={view}
        collections={collections}
        counts={{
          all: everything?.length,
          none: everything?.filter((s) => !s.collectionId).length,
          trash: trashed?.length,
          members: users?.length,
        }}
        canEdit={canEdit}
        open={navOpen}
        onView={go}
        onNewCollection={() => setModal({ kind: "newCollection" })}
        onWorkspace={(to) => {
          setNavOpen(false);
          if (to !== slug) navigate(appPath(to));
        }}
        onNewWorkspace={() => navigate(NEW_WORKSPACE_PATH)}
        onPlatform={() => navigate(ADMIN_PATH)}
      />
      {navOpen && <div className="fixed inset-0 z-[9] bg-black/35 md:hidden" onClick={() => setNavOpen(false)} />}

      <div className="flex min-w-0 grow flex-col">
        <header className="flex min-h-18 flex-wrap items-center gap-3 border-b border-border/50 px-4 py-3 md:flex-nowrap md:px-6">
          <Button variant="ghost" size="icon-sm" className="md:!hidden" aria-label="Navegação" title="Navegação" aria-expanded={navOpen} onClick={() => setNavOpen((o) => !o)}>
            <Icon icon={MenuIcon} />
          </Button>
          <Trail workspace={me.workspace?.name} title={title} />
          <div className="grow" />
          {/* No celular o sino fica na linha do menu e a busca desce; no desktop o sino é o último. */}
          <div className="md:order-2">
            <Bell />
          </div>
          {listsScenes && (
            <SearchField
              className="w-[340px] max-w-full md:order-1 md:min-w-40 md:shrink-[100]"
              label="Buscar desenhos"
              placeholder="Buscar no título e no texto dos desenhos"
              value={query}
              onChange={setQuery}
            />
          )}
        </header>

        <main className="flex flex-col gap-6 p-4 md:p-6">
          <div className="flex flex-wrap items-end gap-3 border-b border-border pb-4">
            {/* `basis-48`: o bloco do título encolhe até 12rem antes de os botões descerem; o subtítulo quebra dentro dele. */}
            <div className="flex min-w-0 grow basis-40 flex-col gap-1">
              <h1 className="truncate text-xl font-semibold tracking-tight">{title}</h1>
              <p className="text-muted-foreground">{subtitle}</p>
            </div>
            {view.kind === "collection" && canEdit && (
              <>
                <Button variant="ghost" size="sm" onClick={() => setModal({ kind: "renameCollection", id: view.id, name: title })}>
                  <Icon icon={Pencil} />
                  Renomear coleção
                </Button>
                <Button variant="destructive" size="sm" onClick={() => setModal({ kind: "deleteCollection", id: view.id, name: title })}>
                  <Icon icon={Trash2} />
                  Excluir coleção
                </Button>
              </>
            )}
            {origin && (
              <ListTools active={Object.keys(choice ?? {}).length}>
                <ToolSelect label="Ordenar por" value={choice?.sort ?? "updated"} options={SCENE_SORTS.map((v) => [v, SORT_LABEL[v]] as const)} onChange={(v) => choose({ sort: v as SceneSort })} />
                <ToolSelect
                  label="Criado por"
                  value={choice?.owner ?? ""}
                  options={withChosen([["", "Qualquer pessoa"], ...people], choice?.owner, "Pessoa fora do workspace")}
                  onChange={(owner) => choose({ owner })}
                />
                {view.kind === "all" && (
                  <ToolSelect
                    label="Coleção"
                    value={choice?.collection ?? ""}
                    options={withChosen([["", "Todas"], ["none", "Sem coleção"], ...collections.map((c): [string, string] => [c.id, c.name])], choice?.collection, "Coleção que não existe mais")}
                    onChange={(collection) => choose({ collection })}
                  />
                )}
              </ListTools>
            )}
            {listsScenes && (
              <Segmented aria-label="Visualização">
                {(
                  [
                    ["grid", "Grade", LayoutGrid],
                    ["list", "Lista", List],
                  ] as const
                ).map(([id, label, icon]) => (
                  <SegmentedItem key={id} icon selected={layout === id} aria-label={label} aria-pressed={layout === id} onClick={() => pickLayout(id)}>
                    <Icon icon={icon} />
                  </SegmentedItem>
                ))}
              </Segmented>
            )}
            {canEdit && sceneTools && (
              <Button variant="outline" size="sm" disabled={!!busy} title="Importar" className="md:max-lg:!w-8 md:max-lg:!px-0" onClick={() => setModal({ kind: "import" })}>
                {/* Entre 768 e 1024 px a linha do título não comporta o texto: fica o ícone, com o mesmo nome (#236). */}
                <Icon icon={Upload} className="hidden md:max-lg:block" />
                <span className="md:max-lg:sr-only">{busy === "import" ? "Importando…" : "Importar"}</span>
              </Button>
            )}
            {/* O único primário do workspace (#235). Fica em todas as telas: a barra lateral não tem mais o botão. */}
            {canEdit && (
              <Button size="sm" onClick={() => setModal({ kind: "new" })}>
                <Icon icon={Plus} />
                Novo desenho
              </Button>
            )}
          </div>

          {suspended && (
            <div role="status" className="flex items-center gap-2.5 rounded-xl bg-muted px-3.5 py-2.5 text-muted-foreground">
              <Icon icon={TriangleAlert} className="shrink-0" />
              <span>Este workspace foi suspenso pela plataforma: dá para ver e exportar, mas não para alterar. Os links, as incorporações, a API e a IA estão fora do ar.</span>
            </div>
          )}

          {error && (
            <div role="alert" className="flex items-center gap-3 rounded-xl bg-destructive/10 px-3.5 py-2 text-destructive-ink">
              <span className="grow [overflow-wrap:anywhere]">{error}</span>
              <Button variant="ghost" size="icon-xs" aria-label="Fechar" onClick={() => setError("")}>
                <Icon icon={X} />
              </Button>
            </div>
          )}

          {view.kind === "trash" && !!scenes?.length && (
            <div className="flex flex-wrap items-center gap-2.5 rounded-xl bg-muted px-3.5 py-2.5 text-muted-foreground">
              <Icon icon={TriangleAlert} />
              <span className="grow">Desenhos na lixeira saem da busca e dos links. Restaure ou exclua de vez.</span>
              {canEdit && (
                <Button variant="destructive" size="sm" disabled={!!busy} onClick={() => setModal({ kind: "emptyTrash" })}>
                  {busy === "trash" ? "Excluindo…" : "Esvaziar lixeira"}
                </Button>
              )}
            </div>
          )}

          {view.kind === "members" ? (
            <Members
              me={me}
              users={users}
              onChanged={() => {
                loadUsers();
                onAccount();
              }}
              onLeft={() => navigate("/")}
            />
          ) : view.kind === "integrations" ? (
            <Integrations me={me} onTokens={() => go({ kind: "tokens" })} />
          ) : view.kind === "tokens" ? (
            <Tokens me={me} onGuide={() => go({ kind: "integrations" })} />
          ) : view.kind === "settings" ? (
            <Settings me={me} onLeft={() => navigate("/")} onAccount={onAccount} />
          ) : view.kind === "profile" ? (
            <Profile
              me={me}
              onChanged={() => {
                onAccount();
                loadUsers();
              }}
            />
          ) : view.kind === "audit" ? (
            administers(me.workspace) ? (
              <Audit users={users} />
            ) : (
              <Empty icon={Lock} title="Só quem administra o workspace vê a auditoria" action={{ label: "Ver todos os desenhos", onClick: () => go({ kind: "all" }) }} />
            )
          ) : loadFailed ? (
            <Empty icon={TriangleAlert} title="Não foi possível carregar os desenhos" action={{ label: "Tentar de novo", onClick: () => { setError(""); refresh(); } }} />
          ) : scenes === null ? (
            <SceneSkeleton />
          ) : scenes.length === 0 ? (
            query.trim() || choice?.owner || choice?.collection ? (
              <NoMatch
                query={query}
                text={query.trim() ? `Nenhum título ou texto de desenho tem “${query}”.` : "Nenhum desenho passa por esses filtros."}
                onClearQuery={() => setQuery("")}
                onClearFilters={() => choose({ owner: undefined, collection: undefined })}
              />
            ) : view.kind === "trash" ? (
              <Empty icon={Trash2} title="A lixeira está vazia" action={{ label: "Ver todos os desenhos", onClick: () => go({ kind: "all" }) }} />
            ) : (
              <Empty
                icon={FolderOpen}
                title="Nenhum desenho aqui ainda"
                text={canEdit ? "Crie um novo ou importe seus arquivos .draw ou de outros quadros." : undefined}
                action={canEdit ? { label: "Novo desenho", onClick: () => setModal({ kind: "new" }) } : undefined}
              />
            )
          ) : layout === "grid" ? (
            <SceneGrid scenes={scenes} collections={collections} trash={view.kind === "trash"} from={origin} menuFor={menuFor} />
          ) : (
            <SceneTable scenes={scenes} collections={collections} trash={view.kind === "trash"} from={origin} menuFor={menuFor} />
          )}
        </main>
      </div>

      {modal?.kind === "new" && (
        <NewDrawingDialog ai={!me.features.ai ? "missing" : aiWorks(me) ? "on" : "off"} busy={!!busy} onBlank={() => void createScene()} onTemplate={(t, code) => void createScene(t, code)} onCode={(code) => void createScene(undefined, code)} onClose={close} />
      )}
      {modal?.kind === "import" && (
        <ImportDialog
          collections={collections}
          initialCollection={view.kind === "collection" ? view.id : null}
          onImport={(files, collectionId) => void runImport(files, collectionId)}
          onClose={close}
        />
      )}
      {modal?.kind === "newCollection" && (
        <NameDialog
          title="Nova coleção"
          description="Agrupe desenhos por assunto. Um desenho fica em uma coleção."
          label="Nome"
          placeholder="Ex.: Arquitetura"
          confirm="Criar coleção"
          onSubmit={(name) => void newCollection(name)}
          onClose={close}
        />
      )}
      {modal?.kind === "renameCollection" && (
        <NameDialog title="Renomear coleção" label="Novo nome da coleção" initial={modal.name} confirm="Renomear" onSubmit={(name) => void act(() => api.renameCollection(modal.id, name))} onClose={close} />
      )}
      {modal?.kind === "deleteCollection" && (
        <ConfirmDialog
          title={`Excluir a coleção "${modal.name}"?`}
          description='Os desenhos dela ficam em "Sem coleção".'
          confirm="Excluir coleção"
          onConfirm={() => void deleteCollection(modal.id)}
          onClose={close}
        />
      )}
      {modal?.kind === "rename" && (
        <NameDialog title="Renomear desenho" label="Título" initial={modal.scene.title} confirm="Renomear" onSubmit={(t) => void act(() => api.patchScene(modal.scene.id, { title: t }))} onClose={close} />
      )}
      {modal?.kind === "export" && <ExportDialog name={modal.scene.title} onPick={(f) => runExport(modal.scene, f)} onClose={close} />}
      {modal?.kind === "purge" && (
        <ConfirmDialog
          title={`Excluir "${modal.scene.title}" para sempre?`}
          description="Isso não pode ser desfeito."
          confirm="Excluir de vez"
          onConfirm={() => void act(() => api.purgeScene(modal.scene.id))}
          onClose={close}
        />
      )}
      {modal?.kind === "emptyTrash" && (
        <ConfirmDialog
          title="Esvaziar a lixeira?"
          description="Todos os desenhos da lixeira são excluídos para sempre. Isso não pode ser desfeito."
          confirm="Esvaziar lixeira"
          onConfirm={() => void emptyTrash()}
          onClose={close}
        />
      )}
    </div>
  );
};
