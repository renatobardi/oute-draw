// Administração da plataforma (`/admin`): os workspaces, quem é dono de cada um e quanto guardam. Só aparece para
// quem o servidor diz que administra; ele confere de novo em cada pedido. Nada aqui abre o conteúdo de um workspace.
import { ArchiveRestore, Ban, LayoutGrid, Search, Trash2, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

import { ApiError, api, type PlatformAction, type PlatformWorkspace } from "../api";
import { navigate } from "../nav";
import { loginPath, useSession } from "../session";
import { Badge, Button, Card, Icon, Input, Label, Logo, Skeleton } from "../ui/components";
import { Footer, Modal, TypedConfirmDialog } from "../ui/dialogs";
import { Loading } from "../ui/Loading";
import { pageTitle } from "../ui/title";
import { ADMIN_PATH, bytesLabel } from "../workspace";
import { ActionsMenu, type MenuEntry } from "./workspace/Menu";
import { NotFound } from "./WorkspaceRoute";

const REASON_MAX = 300;
const count = (n: number) => n.toLocaleString("pt-BR");
const day = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString("pt-BR") : "—");
const moment = (iso: string | null) => (iso ? new Date(iso).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" }) : "—");
const use = (used: number, max: number | null, format: (n: number) => string) => (max === null ? format(used) : `${format(used)} de ${format(max)}`);

const DONE: Record<PlatformAction, string> = { suspend: "foi suspenso", reactivate: "foi reativado", delete: "foi marcado para exclusão" };

const Reason = ({ value, onChange, autoFocus }: { value: string; onChange: (v: string) => void; autoFocus?: boolean }) => (
  <Label className="flex flex-col gap-2">
    Motivo (opcional)
    <Input autoFocus={autoFocus} maxLength={REASON_MAX} autoComplete="off" value={value} onChange={(e) => onChange(e.target.value)} />
    <span className="text-xs font-normal leading-normal text-muted-foreground">Fica no registro da plataforma. Os donos veem a ação na auditoria do workspace, sem o motivo e sem o seu nome.</span>
  </Label>
);

const Ask = ({ action, workspace, onConfirm, onClose }: { action: PlatformAction; workspace: PlatformWorkspace; onConfirm: (reason: string, typed: string) => void; onClose: () => void }) => {
  const [reason, setReason] = useState("");
  if (action === "delete")
    return (
      <TypedConfirmDialog
        title={`Marcar “${workspace.name}” para exclusão?`}
        description="Todos os membros perdem o acesso agora, e os links e tokens param. Por 7 dias um dono ainda pode manter o workspace; depois tudo o que é dele é excluído de vez."
        label="Digite o endereço do workspace para confirmar"
        expected={workspace.slug}
        confirm="Marcar para exclusão"
        onConfirm={(typed) => onConfirm(reason, typed)}
        onClose={onClose}
      >
        <Reason value={reason} onChange={setReason} />
      </TypedConfirmDialog>
    );
  const suspend = action === "suspend";
  return (
    <Modal
      title={suspend ? `Suspender “${workspace.name}”?` : `Reativar “${workspace.name}”?`}
      description={
        suspend
          ? "Os membros só leem e exportam. Os links, as incorporações, a API e a IA param agora, e quem está editando é desconectado."
          : "Os membros voltam a editar, e os links, as incorporações e a API voltam a funcionar."
      }
      onClose={onClose}
    >
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          onClose();
          onConfirm(reason, "");
        }}
      >
        <Reason autoFocus value={reason} onChange={setReason} />
        <Footer onClose={onClose}>
          <Button type="submit" variant={suspend ? "destructive" : "primary"}>
            {suspend ? "Suspender" : "Reativar"}
          </Button>
        </Footer>
      </form>
    </Modal>
  );
};

const Status = ({ w }: { w: PlatformWorkspace }) =>
  w.status === "suspended" ? (
    <>
      <Badge variant="secondary">Suspenso</Badge>
      {w.suspendedAt && <span className="block pt-0.5 text-xs text-muted-foreground">desde {day(w.suspendedAt)}</span>}
    </>
  ) : w.status === "deleting" ? (
    <>
      <Badge variant="destructive">Em exclusão</Badge>
      {w.deletingAt && <span className="block pt-0.5 text-xs text-muted-foreground">desde {day(w.deletingAt)}</span>}
    </>
  ) : (
    <Badge variant="outline">Ativo</Badge>
  );

const Workspaces = () => {
  const [query, setQuery] = useState("");
  const [list, setList] = useState<PlatformWorkspace[] | null>(null);
  const [next, setNext] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [asking, setAsking] = useState<{ action: PlatformAction; workspace: PlatformWorkspace } | null>(null);
  const [acting, setActing] = useState("");
  const request = useRef(0);

  const load = useCallback(async (q: string, before: string) => {
    // A resposta de uma busca antiga que chega atrasada é ignorada.
    const mine = ++request.current;
    setBusy(true);
    setError("");
    try {
      const page = await api.platformWorkspaces(q, before);
      if (mine !== request.current) return;
      setList((had) => (before && had ? [...had, ...page.workspaces] : page.workspaces));
      setNext(page.next);
    } catch (e) {
      if (mine === request.current) setError(e instanceof ApiError ? e.message : "Não foi possível carregar os workspaces.");
    }
    if (mine === request.current) setBusy(false);
  }, []);
  const q = query.trim();
  useEffect(() => {
    if (!q) return void load("", "");
    const t = setTimeout(() => void load(q, ""), 250);
    return () => clearTimeout(t);
  }, [load, q]);
  useEffect(() => () => void request.current++, []);

  const act = async (action: PlatformAction, w: PlatformWorkspace, reason: string, typed: string) => {
    if (acting) return;
    setActing(w.id);
    setError("");
    setNote("");
    try {
      await api.platformAct(w.id, action, reason, typed);
      const now = new Date().toISOString();
      const change: Partial<PlatformWorkspace> =
        action === "suspend" ? { status: "suspended", suspendedAt: now } : action === "reactivate" ? { status: "active", suspendedAt: null } : { status: "deleting", deletingAt: now };
      setList((had) => had?.map((o) => (o.id === w.id ? { ...o, ...change } : o)) ?? null);
      setNote(`O workspace “${w.name}” ${DONE[action]}.`);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Não foi possível concluir. Tente de novo.");
    }
    setActing("");
  };

  const menu = (w: PlatformWorkspace): MenuEntry[] => {
    const ask = (action: PlatformAction) => () => setAsking({ action, workspace: w });
    if (w.status === "deleting") return [];
    return [
      w.status === "suspended" ? { label: "Reativar…", icon: ArchiveRestore, onSelect: ask("reactivate") } : { label: "Suspender…", icon: Ban, onSelect: ask("suspend") },
      // O workspace da própria instalação não é excluído por aqui; o servidor também recusa.
      ...(w.first ? [] : [{ label: "Marcar para exclusão…", icon: Trash2, destructive: true, separated: true, onSelect: ask("delete") }]),
    ];
  };

  return (
    <main className="flex flex-col gap-6 p-4 md:p-6">
      <div className="flex flex-wrap items-end gap-3 border-b border-border pb-4">
        <div className="flex min-w-0 grow basis-60 flex-col gap-1">
          <h1 className="text-xl font-semibold tracking-tight">Workspaces da plataforma</h1>
          <p className="text-muted-foreground">Quem é dono e quanto cada um guarda. O conteúdo não aparece aqui.</p>
        </div>
        <div className="relative w-[340px] max-w-full">
          <Icon icon={Search} className="pointer-events-none absolute left-3 top-2.5 text-muted-foreground" />
          <Input type="search" className="!pl-9" maxLength={100} placeholder="Buscar por nome, endereço ou dono" aria-label="Buscar workspaces" value={query} onChange={(e) => setQuery(e.target.value)} />
        </div>
      </div>

      {error && (
        <div role="alert" className="flex flex-wrap items-center gap-3 rounded-xl bg-destructive/10 px-3.5 py-2 text-destructive-ink">
          <span className="grow [overflow-wrap:anywhere]">{error}</span>
          <Button variant="outline" size="sm" disabled={busy} onClick={() => void load(q, "")}>
            Recarregar a lista
          </Button>
        </div>
      )}
      {note && (
        <div role="status" className="flex items-center gap-3 rounded-xl bg-muted px-3.5 py-2">
          <span className="grow [overflow-wrap:anywhere]">{note}</span>
          <Button variant="ghost" size="icon-xs" aria-label="Fechar" onClick={() => setNote("")}>
            <Icon icon={X} />
          </Button>
        </div>
      )}

      {!list ? (
        !error && <Skeleton className="h-64" />
      ) : list.length === 0 ? (
        <p className="py-16 text-center text-muted-foreground [overflow-wrap:anywhere]">{q ? `Nenhum workspace com “${q}” no nome, no endereço ou no e-mail do dono.` : "Nenhum workspace ainda."}</p>
      ) : (
        <Card className="overflow-x-auto">
          <table className="w-full min-w-[1140px] table-fixed border-collapse text-left">
            <thead className="text-xs text-muted-foreground">
              <tr>
                <th className="px-4 py-2.5 font-medium">Workspace</th>
                {/* Logo depois do nome: a 390 px é o que cabe na tela ao lado das ações. */}
                <th className="w-40 px-4 py-2.5 font-medium">Estado</th>
                <th className="px-4 py-2.5 font-medium">Dono</th>
                <th className="w-28 px-4 py-2.5 font-medium">Pessoas</th>
                <th className="w-52 px-4 py-2.5 font-medium">Uso</th>
                <th className="w-28 px-4 py-2.5 font-medium">Criado em</th>
                <th className="w-48 px-4 py-2.5 font-medium" title="A última vez que alguém do workspace usou o Draw, nele ou em outro">
                  Último acesso
                </th>
                <th className="sticky right-0 w-14 bg-card px-2 py-2.5">
                  <span className="sr-only">Ações</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {/* Nomes e e-mails são texto de usuário: saem como texto, truncados e inteiros no `title`. */}
              {list.map((w) => {
                const items = menu(w);
                return (
                  <tr key={w.id} className="border-t border-border align-top">
                    <td className="px-4 py-2.5">
                      <span className="block truncate font-medium" title={w.name}>
                        {w.name}
                      </span>
                      <span className="block truncate text-xs text-muted-foreground" title={`/w/${w.slug}`}>
                        /w/{w.slug} · plano {w.plan}
                      </span>
                    </td>
                    <td className="px-4 py-2.5">
                      <Status w={w} />
                    </td>
                    <td className="px-4 py-2.5">
                      <span className="block truncate" title={w.ownerName}>
                        {w.ownerName || "Sem dono"}
                        {w.owners > 1 && ` e mais ${count(w.owners - 1)}`}
                      </span>
                      <span className="block truncate text-xs text-muted-foreground" title={w.ownerEmail}>
                        {w.ownerEmail}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 tabular-nums">{use(w.members, w.maxMembers, count)}</td>
                    <td className="px-4 py-2.5 tabular-nums">
                      <span className="block">
                        {use(w.scenes, w.maxScenes, count)} {(w.maxScenes ?? w.scenes) === 1 ? "desenho" : "desenhos"}
                      </span>
                      <span className="block text-xs text-muted-foreground">{use(w.fileBytes, w.maxFileBytes, bytesLabel)} de imagens</span>
                    </td>
                    <td className="px-4 py-2.5 tabular-nums text-muted-foreground">{day(w.createdAt)}</td>
                    <td className="px-4 py-2.5 tabular-nums text-muted-foreground">{moment(w.lastSeenAt)}</td>
                    <td className="sticky right-0 bg-card px-2 py-2">{items.length > 0 && <ActionsMenu label={`Ações de ${w.name}`} items={items} />}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </Card>
      )}
      {list && next && (
        <Button variant="outline" size="sm" className="self-center" disabled={busy} onClick={() => void load(q, next)}>
          {busy ? "Carregando…" : "Carregar mais"}
        </Button>
      )}
      {asking && <Ask {...asking} onConfirm={(reason, typed) => void act(asking.action, asking.workspace, reason, typed)} onClose={() => setAsking(null)} />}
    </main>
  );
};

export const Admin = () => {
  const session = useSession();
  const admin = session.state === "in" && session.me.platformAdmin;
  useEffect(() => {
    if (session.state === "out") navigate(loginPath(ADMIN_PATH), true);
  }, [session.state]);
  useEffect(() => {
    if (admin) document.title = pageTitle("Workspaces da plataforma");
  }, [admin]);
  if (session.state === "loading" || session.state === "out") return <Loading />;
  // Para quem não administra, a página é a de um endereço que não existe.
  if (!admin) return <NotFound title="Endereço não encontrado" lead="Este endereço não existe no Draw. Confira o link, ou volte aos seus desenhos." />;
  return (
    <div className="ui-theme min-h-dvh bg-background font-sans text-sm leading-normal text-foreground">
      <header className="flex min-h-18 items-center gap-3 border-b border-border/50 px-4 py-3 md:px-6">
        <Logo />
        <span className="grow" />
        <Button variant="outline" size="sm" onClick={() => navigate("/")}>
          <Icon icon={LayoutGrid} />
          Meus desenhos
        </Button>
      </header>
      <Workspaces />
    </div>
  );
};

export default Admin;
