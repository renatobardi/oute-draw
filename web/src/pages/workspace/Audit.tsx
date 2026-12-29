// A auditoria do workspace, para quem administra: quem fez o quê, em que alvo, de que IP e quando.
import { ScrollText } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

import { ApiError, api, type Member } from "../../api";
import { Button, Card, Icon, Input, Skeleton } from "../../ui/components";
import { ACTION_OPTIONS, NO_AUDIT_FILTER, actionText, auditQuery, detailText, targetText, type AuditEvent, type AuditFilter, type AuditPage } from "./auditText";
import { ListTools, NoMatch, ToolField, ToolSelect } from "./ListTools";
import { useAutoRefresh } from "./useAutoRefresh";

const when = (iso: string): string => new Date(iso).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "medium" });

type Person = { name: string; email: string };

/** O registro já filtrado. Quem monta dá uma `key` por filtro: a resposta de um filtro antigo não chega aqui. */
const AuditList = ({ filter, onSeen, onClear }: { filter: string; onSeen: (events: AuditEvent[]) => void; onClear: () => void }) => {
  const [events, setEvents] = useState<AuditEvent[] | null>(null);
  const [next, setNext] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const alive = useRef(true);
  /** A primeira página como chegou: é o que o ciclo manda de volta. */
  const first = useRef<AuditPage | null>(null);
  /** Uma carga pedida pela pessoa no ar: a página seguinte vai ser colada à que está na tela. */
  const loading = useRef(false);

  /** A primeira página (`before` vazio) ou a seguinte às que já estão na tela. */
  const load = useCallback(async (before: string) => {
    loading.current = true;
    setBusy(true);
    setError("");
    try {
      const page = await api.audit(before, undefined, filter);
      if (!alive.current) return;
      if (!before) first.current = page;
      setEvents((had) => (before && had ? [...had, ...page.events] : page.events));
      setNext(page.next);
    } catch (e) {
      if (alive.current) setError(e instanceof ApiError ? e.message : "Verifique a conexão.");
    } finally {
      loading.current = false;
      if (alive.current) setBusy(false);
    }
  }, [filter]);
  useEffect(() => {
    if (events) onSeen(events);
  }, [events, onSeen]);
  useEffect(() => {
    alive.current = true;
    void load("");
    return () => {
      alive.current = false;
    };
  }, [load]);

  // Só a primeira página se atualiza sozinha (#496): com outras carregadas, a lista fica como está.
  useAutoRefresh(async () => {
    const had = first.current;
    if (!had || events !== had.events || loading.current) return;
    const page = await api.audit("", had, filter).catch(() => had);
    // "Carregar mais" clicado com este pedido no ar: trocar a primeira página agora deixaria um buraco
    // entre ela e a seguinte, que sai com o cursor antigo.
    if (!alive.current || loading.current || page === had) return;
    setEvents((current) => {
      if (current !== had.events) return current;
      first.current = page;
      setNext(page.next);
      return page.events;
    });
  });

  const failed = error && (
    <div role="alert" className="flex flex-wrap items-center gap-3 rounded-xl bg-destructive/10 px-3.5 py-2 text-destructive-ink">
      <span className="grow [overflow-wrap:anywhere]">Não foi possível carregar a auditoria. {error}</span>
      <Button variant="outline" size="sm" disabled={busy} onClick={() => void load(events ? next : "")}>
        Tentar de novo
      </Button>
    </div>
  );

  if (!events) return failed || <Skeleton className="h-64" />;
  if (events.length === 0 && filter) return <NoMatch query="" onClearQuery={onClear} onClearFilters={onClear} />;
  if (events.length === 0)
    return (
      <div className="flex flex-col items-center gap-2.5 px-6 py-16 text-center">
        <span className="flex size-12 items-center justify-center rounded-full bg-muted">
          <Icon icon={ScrollText} size={20} />
        </span>
        <span className="font-semibold">Nada registrado ainda</span>
        <span className="text-muted-foreground">Exclusões, links, convites, papéis, tokens e chaves de IA aparecem aqui.</span>
      </div>
    );
  return (
    <div className="flex flex-col gap-4">
      <Card className="overflow-x-auto">
        <table className="w-full min-w-[960px] table-fixed border-collapse text-left">
          <thead className="text-xs text-muted-foreground">
            <tr>
              <th className="w-52 px-4 py-2.5 font-medium">Quem</th>
              <th className="px-4 py-2.5 font-medium">O que fez</th>
              <th className="w-52 px-4 py-2.5 font-medium">Alvo</th>
              <th className="w-40 px-4 py-2.5 font-medium">IP</th>
              <th className="w-48 px-4 py-2.5 font-medium">Quando</th>
            </tr>
          </thead>
          <tbody>
            {/* Nome, e-mail, alvo e detalhe são texto de usuário: saem como texto, truncados e inteiros no `title`. */}
            {events.map((e) => {
              const detail = detailText(e);
              const target = targetText(e);
              return (
                <tr key={e.id} className="border-t border-border align-top">
                  <td className="px-4 py-2.5">
                    <span className="block truncate" title={e.actor}>
                      {e.actor}
                    </span>
                    {e.actorEmail && (
                      <span className="block truncate text-xs text-muted-foreground" title={e.actorEmail}>
                        {e.actorEmail}
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-2.5 [overflow-wrap:anywhere]">
                    {actionText(e)}
                    {detail && <span className="block text-xs text-muted-foreground">{detail}</span>}
                  </td>
                  <td className="truncate px-4 py-2.5" title={target || undefined}>
                    {target || "—"}
                  </td>
                  <td className="px-4 py-2.5 font-mono text-xs leading-5 text-muted-foreground [overflow-wrap:anywhere]">{e.ip || "—"}</td>
                  <td className="px-4 py-2.5 tabular-nums text-muted-foreground">
                    <time dateTime={e.at}>{when(e.at)}</time>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </Card>
      {failed}
      {next && !error && (
        <Button variant="outline" size="sm" className="self-center" disabled={busy} onClick={() => void load(next)}>
          {busy ? "Carregando…" : "Carregar mais"}
        </Button>
      )}
    </div>
  );
};

/** Quem se pode escolher no filtro por pessoa: os membros e quem já apareceu no registro, mesmo tendo saído. */
const people = (users: Member[], seen: Record<string, Person>): [string, string][] => {
  const all = new Map<string, Person>(Object.entries(seen));
  for (const u of users) all.set(u.id, u);
  return [...all]
    .map(([id, p]): [string, string] => [id, p.name && p.email ? `${p.name} (${p.email})` : p.name || p.email])
    .sort((a, b) => a[1].localeCompare(b[1], "pt-BR"));
};

export const Audit = ({ users }: { users?: Member[] | null }) => {
  const [filter, setFilter] = useState<AuditFilter>(NO_AUDIT_FILTER);
  const [seen, setSeen] = useState<Record<string, Person>>({});
  const note = useCallback((events: AuditEvent[]) => {
    setSeen((had) => {
      const fresh = events.filter((e) => e.actorId && !had[e.actorId]);
      return fresh.length ? { ...had, ...Object.fromEntries(fresh.map((e) => [e.actorId!, { name: e.actor, email: e.actorEmail }])) } : had;
    });
  }, []);
  const query = auditQuery(filter);
  const pick = (part: Partial<AuditFilter>) => setFilter((had) => ({ ...had, ...part }));
  const clear = () => setFilter(NO_AUDIT_FILTER);
  return (
    <div className="flex flex-col gap-4">
      <div className="flex justify-end">
        <ListTools label="Filtrar" active={[...new URLSearchParams(query)].length}>
          <ToolSelect label="Ação" value={filter.action} options={ACTION_OPTIONS} onChange={(action) => pick({ action })} />
          <ToolSelect label="Pessoa" value={filter.actor} options={[["", "Qualquer pessoa"], ...people(users ?? [], seen)]} onChange={(actor) => pick({ actor })} />
          <ToolField label="De">
            <Input type="date" min="2000-01-01" value={filter.from} onChange={(e) => pick({ from: e.target.value })} />
          </ToolField>
          <ToolField label="Até">
            <Input type="date" min="2000-01-01" value={filter.to} onChange={(e) => pick({ to: e.target.value })} />
          </ToolField>
          {query && (
            <Button type="button" variant="outline" size="sm" onClick={clear}>
              Limpar filtros
            </Button>
          )}
        </ListTools>
      </div>
      <AuditList key={query} filter={query} onSeen={note} onClear={clear} />
    </div>
  );
};
