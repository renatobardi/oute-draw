// Tokens de API: a chave com que um agente usa a API e o MCP em nome da pessoa.
import { Copy, KeyRound, Plus } from "lucide-react";
import { useCallback, useEffect, useState, type FormEvent } from "react";

import { ApiError, api, timeAgo, type ApiCall, type ApiToken, type Me, type NewToken, type Scope } from "../../api";
import { SCOPES, scopeLabel } from "../../scopes";
import { Badge, Button, Card, Icon, Input, Label, Select, Skeleton } from "../../ui/components";
import { swap } from "./autoRefresh";
import { ConfirmDialog, Modal } from "./dialogs";
import { ListTools, NoMatch, SearchField, ToolSelect } from "./ListTools";
import { pickTokens, tokenState, type TokenSort, type TokenState } from "./search";
import { useAutoRefresh } from "./useAutoRefresh";

const DAYS = [
  [7, "7 dias"],
  [30, "30 dias"],
  [90, "90 dias"],
  [365, "1 ano"],
] as const;

const date = (iso: string) => new Date(iso).toLocaleDateString("pt-BR");
const message = (e: unknown) => (e instanceof ApiError ? e.message : "Não foi possível atualizar os tokens. Tente de novo.");

export const Copyable = ({ label, value, hideLabel }: { label: string; value: string; /** O rótulo fica só no nome do botão. */ hideLabel?: boolean }) => {
  const [state, setState] = useState<"" | "ok" | "fail">("");
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setState("ok");
    } catch {
      setState("fail");
    }
  };
  return (
    <div className="flex flex-col gap-2">
      {!hideLabel && <span className="text-sm font-medium">{label}</span>}
      <div className="flex items-start gap-2">
        <code className="min-w-0 grow select-all whitespace-pre-wrap rounded-xl bg-muted px-3 py-2 font-mono text-xs [overflow-wrap:anywhere]">{value}</code>
        <Button type="button" variant="outline" size="sm" aria-label={`Copiar: ${label}`} onClick={() => void copy()}>
          <Icon icon={Copy} />
          Copiar
        </Button>
      </div>
      <span role="status" className="text-xs text-muted-foreground">
        {state === "ok" ? "Copiado." : state === "fail" ? "Não foi possível copiar: selecione o texto." : ""}
      </span>
    </div>
  );
};

export const CreateDialog = ({ canEdit, onCreated, onClose }: { canEdit: boolean; onCreated: (token: ApiToken) => void; onClose: () => void }) => {
  const [name, setName] = useState("");
  const [scopes, setScopes] = useState<Scope[]>(["read"]);
  const [days, setDays] = useState(90);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [made, setMade] = useState<NewToken | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const token = await api.createToken({ name, scopes, days });
      setMade(token);
      onCreated(token.token);
    } catch (err) {
      setError(err instanceof ApiError && err.status === 409 ? "Você já tem 20 tokens ativos. Revogue um antes de criar outro." : message(err));
    }
    setBusy(false);
  };

  if (made)
    return (
      <Modal title="Token criado" description="Copie agora: ele não aparece de novo." onClose={onClose}>
        <div className="flex flex-col gap-4">
          <Copyable label="Token" value={made.secret} />
          <Copyable label="Endereço do MCP" value={`${location.origin}/mcp`} />
          <p className="text-muted-foreground">O agente manda o token no cabeçalho Authorization: Bearer. Não o cole em desenhos, conversas nem repositórios.</p>
          <div className="flex justify-end">
            <Button type="button" onClick={onClose}>
              Já copiei
            </Button>
          </div>
        </div>
      </Modal>
    );
  return (
    <Modal title="Novo token de API" description="O agente age em seu nome, dentro do que você marcar aqui." onClose={onClose}>
      <form className="flex flex-col gap-4" onSubmit={(e) => void submit(e)}>
        <Label className="flex flex-col gap-2">
          Nome
          <Input autoFocus value={name} maxLength={200} placeholder="Ex.: Kubo" onChange={(e) => setName(e.target.value)} />
        </Label>
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-2 text-sm font-medium">O que ele pode fazer</legend>
          {SCOPES.filter((s) => canEdit || (s.id !== "write" && s.id !== "delete")).map((s) => (
            <label key={s.id} className="flex min-h-6 items-start gap-2.5">
              <input
                type="checkbox"
                className="mt-1"
                checked={scopes.includes(s.id)}
                onChange={(e) => setScopes((list) => (e.target.checked ? [...list, s.id] : list.filter((x) => x !== s.id)))}
              />
              <span className="flex flex-col">
                <span>{s.label}</span>
                <span className="text-xs text-muted-foreground">{s.hint}</span>
              </span>
            </label>
          ))}
        </fieldset>
        <Label className="flex flex-col gap-2">
          Validade
          <Select value={days} onChange={(e) => setDays(Number(e.target.value))}>
            {DAYS.map(([n, label]) => (
              <option key={n} value={n}>
                {label}
              </option>
            ))}
          </Select>
        </Label>
        {error && (
          <p role="alert" className="text-destructive">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose}>
            Cancelar
          </Button>
          <Button type="submit" disabled={busy || !name.trim() || !scopes.length}>
            Criar token
          </Button>
        </div>
      </form>
    </Modal>
  );
};

const STATE_OPTIONS = [["", "Todas"], ["ativo", "Ativo"], ["revogado", "Revogado"], ["vencido", "Vencido"]] as const;
const SORT_OPTIONS = [["created", "Criação mais recente"], ["used", "Último uso"]] as const;

const th = "px-4 py-2.5 font-medium";
const td = "px-4 py-2.5";

export const Tokens = ({ me, onGuide }: { me: Me | null; onGuide: () => void }) => {
  const [all, setAll] = useState(false);
  const [tokens, setTokens] = useState<ApiToken[] | null>(null);
  const [calls, setCalls] = useState<ApiCall[] | null>(null);
  const [error, setError] = useState("");
  const [creating, setCreating] = useState(false);
  const [revoking, setRevoking] = useState<ApiToken | null>(null);
  const [query, setQuery] = useState("");
  const [state, setState] = useState<TokenState | "">("");
  const [sort, setSort] = useState<TokenSort>("created");
  const shown = tokens && pickTokens(tokens, { query, state, sort });
  const isAdmin = me?.user.role === "admin";

  const load = useCallback(async () => {
    try {
      const [t, c] = await Promise.all([api.tokens(all), api.tokenCalls(all)]);
      setTokens(t);
      setCalls(c);
    } catch (e) {
      setError(message(e));
    }
  }, [all]);
  useEffect(() => void load(), [load]);
  // Sem pedido da pessoa, falha não aparece: o ciclo seguinte tenta outra vez (#496).
  useAutoRefresh(async () => {
    if (!tokens || !calls) return;
    await Promise.all([
      api.tokens(all, tokens).then((next) => setTokens(swap<ApiToken[] | null>(tokens, next))),
      api.tokenCalls(all, calls).then((next) => setCalls(swap<ApiCall[] | null>(calls, next))),
    ]).catch(() => undefined);
  });

  const revoke = async (t: ApiToken) => {
    setError("");
    try {
      await api.revokeToken(t.id);
    } catch (e) {
      setError(message(e));
    }
    void load();
  };

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center gap-2.5 rounded-xl bg-muted px-3.5 py-2.5 text-muted-foreground">
        <Icon icon={KeyRound} />
        <span className="grow basis-60">Com um token, um agente cria e muda desenhos pela API ou pelo MCP, sem passar pelo login. Um aplicativo que você autorizou a se conectar também aparece aqui. Revogar vale na hora.</span>
        {isAdmin && (
          <label className="flex min-h-6 items-center gap-2">
            <input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} />
            Tokens de todos
          </label>
        )}
        <Button size="sm" variant="outline" onClick={onGuide}>
          Como conectar
        </Button>
        <Button size="sm" onClick={() => setCreating(true)}>
          <Icon icon={Plus} />
          Novo token
        </Button>
      </div>
      {error && (
        <p role="alert" className="rounded-xl bg-destructive/10 px-3.5 py-2 text-destructive-ink">
          {error}
        </p>
      )}
      {!!tokens?.length && (
        <div className="flex items-center gap-2">
          <SearchField className="min-w-0 grow md:max-w-80" label="Buscar token" placeholder="Buscar token pelo nome" value={query} onChange={setQuery} />
          <ListTools active={(state ? 1 : 0) + (sort === "created" ? 0 : 1)}>
            <ToolSelect label="Situação" value={state} options={STATE_OPTIONS} onChange={(v) => setState(v as TokenState | "")} />
            <ToolSelect label="Ordenar por" value={sort} options={SORT_OPTIONS} onChange={(v) => setSort(v as TokenSort)} />
          </ListTools>
        </div>
      )}
      {shown === null ? (
        !error && <Skeleton className="h-40" />
      ) : tokens!.length === 0 ? (
        <p className="py-8 text-center text-muted-foreground">Nenhum token ainda.</p>
      ) : shown.length === 0 ? (
        <NoMatch query={query} onClearQuery={() => setQuery("")} onClearFilters={() => setState("")} />
      ) : (
        <Card className="overflow-x-auto">
          <table className="w-full min-w-[720px] border-collapse text-left">
            <thead className="text-xs text-muted-foreground">
              <tr>
                <th className={th}>Token</th>
                <th className={th}>Pode</th>
                <th className={th}>Último uso</th>
                <th className={th}>Vence em</th>
                <th className={th}>Situação</th>
                <th className={th} aria-label="Ações" />
              </tr>
            </thead>
            <tbody>
              {shown.map((t) => (
                <tr key={t.id} className="border-t border-border">
                  <td className={td}>
                    <span className="flex flex-col leading-tight">
                      <span className="[overflow-wrap:anywhere]">{t.name}</span>
                      <span className="text-xs text-muted-foreground">
                        {t.client ? "conexão de aplicativo, sem token colado" : `…${t.hint}`}
                        {all && ` · ${t.userEmail}`}
                      </span>
                    </span>
                  </td>
                  <td className={td}>{t.scopes.map(scopeLabel).join(", ")}</td>
                  <td className={`${td} text-muted-foreground`}>{t.lastUsedAt ? timeAgo(t.lastUsedAt) : "nunca"}</td>
                  <td className={`${td} text-muted-foreground`}>{date(t.expiresAt)}</td>
                  <td className={td}>
                    <Badge variant="secondary">{tokenState(t)}</Badge>
                  </td>
                  <td className="px-4 py-1.5 text-right">
                    {!t.revokedAt && (
                      <Button variant="destructive" size="sm" aria-label={`Revogar ${t.name}`} onClick={() => setRevoking(t)}>
                        Revogar
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
      {!!calls?.length && (
        <section className="flex flex-col gap-3">
          <h2 className="font-semibold">Últimas chamadas</h2>
          <Card className="max-h-96 overflow-auto">
            <table className="w-full min-w-[720px] border-collapse text-left">
              <thead className="text-xs text-muted-foreground">
                <tr>
                  <th className={th}>Quando</th>
                  <th className={th}>Token</th>
                  <th className={th}>Chamada</th>
                  <th className={th}>Resposta</th>
                </tr>
              </thead>
              <tbody>
                {calls.map((c, i) => (
                  <tr key={`${c.at}-${i}`} className="border-t border-border">
                    <td className={`${td} whitespace-nowrap text-muted-foreground`}>{new Date(c.at).toLocaleString("pt-BR")}</td>
                    <td className={td}>
                      {c.tokenName}
                      {all && <span className="block text-xs text-muted-foreground">{c.userEmail}</span>}
                    </td>
                    <td className={`${td} font-mono text-xs`}>{c.tool ? `MCP ${c.tool}` : `${c.method} ${c.route === "(none)" ? "recusada ou sem rota" : c.route}`}</td>
                    <td className={`${td} tabular-nums`}>{c.status}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        </section>
      )}
      {creating && <CreateDialog canEdit={me?.user.role !== "viewer"} onCreated={() => void load()} onClose={() => setCreating(false)} />}
      {revoking && (
        <ConfirmDialog
          title={`Revogar "${revoking.name}"?`}
          description={revoking.client ? "O aplicativo perde o acesso na hora. Para voltar, ele precisa pedir a conexão de novo." : "O agente que usa este token perde o acesso na hora. Isso não pode ser desfeito."}
          confirm={revoking.client ? "Revogar conexão" : "Revogar token"}
          onConfirm={() => void revoke(revoking)}
          onClose={() => setRevoking(null)}
        />
      )}
    </div>
  );
};
