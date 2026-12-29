// Membros e convites do workspace. O papel é o da associação ("Dono" incluído); as ações aparecem conforme
// o papel de quem vê, e o servidor confere cada uma de novo.
import { Check, Copy, LogOut, Mail, Users, X } from "lucide-react";
import { useCallback, useEffect, useState, type FormEvent } from "react";

import { ApiError, api, timeAgo, type Invite, type Me, type Member, type MemberRole, type NewInvite, type Role } from "../../api";
import { Avatar } from "../../ui/Avatar";
import { Badge, Button, Card, Icon, Input, Label, Select, Skeleton } from "../../ui/components";
import { ConfirmDialog } from "../../ui/dialogs";
import { ROLE_LABEL, inviteLink } from "../../workspace";
import { swap } from "./autoRefresh";
import { ListTools, NoMatch, SearchField, ToolSelect } from "./ListTools";
import { pickMembers, type MemberSort } from "./search";
import { useAutoRefresh } from "./useAutoRefresh";

const RANK: Record<MemberRole, number> = { viewer: 1, editor: 2, admin: 3, owner: 4 };

const ROLE_OPTIONS = [["", "Todos"], ...(["owner", "admin", "editor", "viewer"] as const).map((r) => [r, ROLE_LABEL[r]] as const)] as const;
const SORT_OPTIONS = [["name", "Nome de A a Z"], ["joined", "Entrada mais recente"]] as const;

const message = (e: unknown) => (e instanceof ApiError ? e.message : "Não foi possível concluir. Tente de novo.");

/** Até quando o convite vale: "vence em 6 dias", "vence hoje", "vencido". */
export const expiresLabel = (iso: string, now = Date.now()): string => {
  const left = new Date(iso).getTime() - now;
  if (!(left > 0)) return "vencido";
  const days = Math.floor(left / 86400_000);
  return days === 0 ? "vence hoje" : days === 1 ? "vence em 1 dia" : `vence em ${days} dias`;
};

type Ask = { kind: "remove"; member: Member } | { kind: "leave" } | { kind: "cancel"; invite: Invite };

/** Sair do workspace: a pergunta e a chamada, iguais em Membros e em Configurações. */
export const LeaveDialog = ({ name, onLeft, onError, onClose }: { name: string; onLeft: () => void; onError: (text: string) => void; onClose: () => void }) => (
  <ConfirmDialog
    title={`Sair do workspace “${name}”?`}
    description="Você deixa de ver os desenhos dele. Para voltar, alguém precisa convidar você de novo."
    confirm="Sair do workspace"
    onConfirm={() => {
      api.leave().then(onLeft, (e: unknown) => onError(message(e)));
    }}
    onClose={onClose}
  />
);

export const Members = ({ me, users, onChanged, onLeft }: { me: Me; users: Member[] | null; onChanged: () => void; onLeft: () => void }) => {
  const mine: MemberRole = me.workspace?.role ?? "viewer";
  const active = me.workspace?.status === "active";
  const manages = active && RANK[mine] >= RANK.admin;
  const owner = active && mine === "owner";

  const [invites, setInvites] = useState<Invite[] | null>(null);
  const [error, setError] = useState("");
  const [ask, setAsk] = useState<Ask | null>(null);
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<Role>("editor");
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState<NewInvite | null>(null);
  const [copied, setCopied] = useState(false);
  const [query, setQuery] = useState("");
  const [only, setOnly] = useState<MemberRole | "">("");
  const [sort, setSort] = useState<MemberSort>("name");

  const fail = useCallback((e: unknown) => setError(message(e)), []);
  const loadInvites = useCallback(() => {
    if (manages) api.invites().then(setInvites).catch(fail);
  }, [manages, fail]);
  useEffect(loadInvites, [loadInvites]);
  // Sem pedido da pessoa, falha não aparece: o ciclo seguinte tenta outra vez (#496).
  useAutoRefresh(async () => {
    if (manages && invites) await api.invites(invites).then((next) => setInvites(swap<Invite[] | null>(invites, next)), () => undefined);
  });

  const run = (call: Promise<unknown>) => {
    setError("");
    call.then(() => {
      onChanged();
      loadInvites();
    }, fail);
  };

  const invite = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || !email.trim()) return;
    setBusy(true);
    setError("");
    try {
      const made = await api.createInvite(email.trim(), role);
      setCreated({ ...made, link: inviteLink(made.link, location.origin) });
      setCopied(false);
      setEmail("");
      loadInvites();
    } catch (err) {
      fail(err);
    } finally {
      setBusy(false);
    }
  };

  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
    } catch {
      // Sem a área de transferência, o link fica no campo, que se seleciona ao receber o foco.
      setCopied(false);
    }
  };

  // Só um dono mexe num dono; ninguém muda o próprio papel nem remove a si (isso é sair).
  const canChange = (u: Member) => manages && u.id !== me.user.id && (u.role !== "owner" || owner);

  if (!users) return <Skeleton className="h-40" />;
  const shown = pickMembers(users, { query, role: only, sort });
  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-2.5 rounded-xl bg-muted px-3.5 py-2.5 text-muted-foreground">
        <Icon icon={Users} />
        <span>
          {manages
            ? "Convide pelo e-mail: a pessoa entra com a conta Google desse endereço. Aqui você também define o que cada pessoa pode fazer."
            : "Quem administra o workspace convida as pessoas e define o que cada uma pode fazer."}
        </span>
      </div>

      {error && (
        <div role="alert" className="flex items-center gap-3 rounded-xl bg-destructive/10 px-3.5 py-2 text-destructive-ink">
          <span className="grow [overflow-wrap:anywhere]">{error}</span>
          <Button variant="ghost" size="icon-xs" aria-label="Fechar" onClick={() => setError("")}>
            <Icon icon={X} />
          </Button>
        </div>
      )}

      {manages && (
        <Card className="flex flex-col gap-3 p-5">
          <h2 className="text-base font-semibold">Convidar</h2>
          <form className="flex flex-wrap items-end gap-3" noValidate onSubmit={(e) => void invite(e)}>
            <Label className="flex min-w-0 grow basis-64 flex-col gap-2">
              E-mail
              <Input type="email" autoComplete="off" placeholder="pessoa@exemplo.com" maxLength={254} value={email} onChange={(e) => setEmail(e.target.value)} />
            </Label>
            <Label className="flex w-36 flex-col gap-2">
              Papel
              <Select value={role} onChange={(e) => setRole(e.target.value as Role)}>
                <option value="viewer">Leitor</option>
                <option value="editor">Editor</option>
                <option value="admin">Admin</option>
              </Select>
            </Label>
            <Button type="submit" disabled={busy || !email.trim()}>
              <Icon icon={Mail} />
              {busy ? "Convidando…" : "Convidar"}
            </Button>
          </form>
          {created && (
            <div role="status" className="flex flex-col gap-2 rounded-xl bg-muted px-3.5 py-3">
              <p className="[overflow-wrap:anywhere]">
                Convite criado para <strong className="font-medium">{created.invite.email}</strong>.{" "}
                {created.emailed ? "O e-mail com o link foi enviado. " : "Nenhum e-mail foi enviado: copie o link e mande para a pessoa. "}
                O link só aparece agora, vale por 7 dias e funciona uma vez.
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <Input readOnly aria-label="Link do convite" value={created.link} className="min-w-0 grow basis-64 font-mono text-xs" onFocus={(e) => e.target.select()} />
                <Button type="button" variant="outline" size="sm" onClick={() => void copy(created.link)}>
                  <Icon icon={copied ? Check : Copy} />
                  {copied ? "Copiado" : "Copiar link"}
                </Button>
                <Button type="button" variant="ghost" size="sm" onClick={() => setCreated(null)}>
                  Dispensar
                </Button>
              </div>
            </div>
          )}
        </Card>
      )}

      <div className="flex items-center gap-2">
        <SearchField className="min-w-0 grow md:max-w-80" label="Buscar por nome ou e-mail" value={query} onChange={setQuery} />
        <ListTools active={(only ? 1 : 0) + (sort === "name" ? 0 : 1)}>
          <ToolSelect label="Papel" value={only} options={ROLE_OPTIONS} onChange={(v) => setOnly(v as MemberRole | "")} />
          <ToolSelect label="Ordenar por" value={sort} options={SORT_OPTIONS} onChange={(v) => setSort(v as MemberSort)} />
        </ListTools>
      </div>

      {shown.length === 0 ? (
        <NoMatch query={query} onClearQuery={() => setQuery("")} onClearFilters={() => setOnly("")} />
      ) : (
      <Card className="overflow-x-auto">
        <table className="w-full min-w-[760px] table-fixed border-collapse text-left">
          <thead className="text-xs text-muted-foreground">
            <tr>
              <th className="px-4 py-2.5 font-medium">Pessoa</th>
              <th className="w-40 px-4 py-2.5 font-medium">Papel</th>
              <th className="w-32 px-4 py-2.5 font-medium">Último acesso</th>
              {/* Sem `sr-only` aqui: o texto fora do fluxo alargaria a página no celular. */}
              <th className="w-52 px-4 py-2.5 font-medium" aria-label="Ações" />
            </tr>
          </thead>
          <tbody>
            {shown.map((u) => (
              <tr key={u.id} className="border-t border-border">
                <td className="px-4 py-2.5">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <Avatar user={u} className="size-7 text-xs" />
                    {/* Nome, cargo e time são texto de usuário: saem como texto, truncados. */}
                    <span className="flex min-w-0 flex-col leading-tight">
                      <span className="truncate" title={u.name}>
                        {u.name}
                      </span>
                      <span className="truncate text-xs text-muted-foreground">{[u.title, u.team].filter(Boolean).join(" · ") || u.email}</span>
                      {(u.title || u.team) && <span className="truncate text-xs text-muted-foreground">{u.email}</span>}
                    </span>
                    {u.id === me.user.id && <Badge variant="secondary">você</Badge>}
                  </div>
                </td>
                <td className="px-4 py-1.5">
                  {canChange(u) ? (
                    <Select className="!w-32" value={u.role} aria-label={`Papel de ${u.email}`} onChange={(e) => run(api.setRole(u.id, e.target.value as MemberRole))}>
                      {(owner || u.role === "owner") && <option value="owner">Dono</option>}
                      <option value="admin">Admin</option>
                      <option value="editor">Editor</option>
                      <option value="viewer">Leitor</option>
                    </Select>
                  ) : (
                    ROLE_LABEL[u.role] ?? u.role
                  )}
                </td>
                <td className="px-4 py-2.5 text-muted-foreground">{timeAgo(u.lastSeenAt)}</td>
                <td className="px-4 py-1.5 text-right">
                  {u.id === me.user.id ? (
                    <Button variant="ghost" size="sm" onClick={() => setAsk({ kind: "leave" })}>
                      <Icon icon={LogOut} />
                      Sair do workspace
                    </Button>
                  ) : (
                    canChange(u) && (
                      <Button variant="destructive" size="sm" aria-label={`Remover ${u.email}`} onClick={() => setAsk({ kind: "remove", member: u })}>
                        Remover
                      </Button>
                    )
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
      )}

      {manages && (
        <section aria-label="Convites à espera" className="flex flex-col gap-2">
          <h2 className="text-base font-semibold">Convites à espera</h2>
          {invites === null ? (
            <Skeleton className="h-16" />
          ) : invites.length === 0 ? (
            <p className="text-muted-foreground">Nenhum convite à espera.</p>
          ) : (
            <Card className="overflow-x-auto">
              <table className="w-full min-w-[760px] table-fixed border-collapse text-left">
                <thead className="text-xs text-muted-foreground">
                  <tr>
                    <th className="px-4 py-2.5 font-medium">E-mail</th>
                    <th className="w-28 px-4 py-2.5 font-medium">Papel</th>
                    <th className="w-40 px-4 py-2.5 font-medium">Convidado por</th>
                    <th className="w-36 px-4 py-2.5 font-medium">Validade</th>
                    {/* Sem `sr-only` aqui: o texto fora do fluxo alargaria a página no celular. */}
              <th className="w-44 px-4 py-2.5 font-medium" aria-label="Ações" />
                  </tr>
                </thead>
                <tbody>
                  {invites.map((i) => (
                    <tr key={i.id} className="border-t border-border">
                      <td className="truncate px-4 py-2.5" title={i.email}>
                        {i.email}
                      </td>
                      <td className="px-4 py-2.5">{ROLE_LABEL[i.role] ?? i.role}</td>
                      <td className="truncate px-4 py-2.5 text-muted-foreground" title={i.invitedBy}>
                        {i.invitedBy || "—"}
                      </td>
                      <td className="px-4 py-2.5 text-muted-foreground" title={new Date(i.expiresAt).toLocaleString("pt-BR")}>
                        {expiresLabel(i.expiresAt)}
                      </td>
                      <td className="px-4 py-1.5 text-right">
                        <Button variant="destructive" size="sm" aria-label={`Cancelar o convite de ${i.email}`} onClick={() => setAsk({ kind: "cancel", invite: i })}>
                          Cancelar convite
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
          )}
        </section>
      )}

      {ask?.kind === "remove" && (
        <ConfirmDialog
          title={`Remover ${ask.member.name || ask.member.email} do workspace?`}
          description="A pessoa perde o acesso aos desenhos na hora. O que ela criou continua no workspace."
          confirm="Remover"
          onConfirm={() => run(api.removeMember(ask.member.id))}
          onClose={() => setAsk(null)}
        />
      )}
      {ask?.kind === "cancel" && (
        <ConfirmDialog
          title={`Cancelar o convite de ${ask.invite.email}?`}
          description="O link enviado deixa de funcionar."
          confirm="Cancelar convite"
          onConfirm={() => run(api.deleteInvite(ask.invite.id))}
          onClose={() => setAsk(null)}
        />
      )}
      {ask?.kind === "leave" && <LeaveDialog name={me.workspace?.name ?? ""} onLeft={onLeft} onError={setError} onClose={() => setAsk(null)} />}
    </div>
  );
};
