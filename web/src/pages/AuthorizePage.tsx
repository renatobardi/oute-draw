// Autorizar a conexão de um aplicativo (`/oauth/authorize`, OAuth). O aplicativo manda a pessoa para cá com o
// pedido no endereço; ela escolhe o workspace e o que ele pode fazer, e a tela a leva de volta ao aplicativo.
// O nome do aplicativo e o endereço de retorno são texto de fora: aparecem como texto, e nada aqui os interpreta.
import { useEffect, useState } from "react";

import { ApiError, api, type ConnectionAsk, type Scope } from "../api";
import { navigate } from "../nav";
import { SCOPES, preChecked } from "../scopes";
import { loginPath, useSession } from "../session";
import { Button, Label, Select, Skeleton } from "../ui/components";
import { Loading } from "../ui/Loading";
import { AUTHORIZE_PATH, ROLE_LABEL } from "../workspace";
import { leaveTo, problemText, readRequest, refusalOf, type Refusal } from "./authorize";
import { FootLink, SIGN_OUT, Standalone } from "./Standalone";

const roleLabel = (role: string) => (Object.hasOwn(ROLE_LABEL, role) ? ROLE_LABEL[role as keyof typeof ROLE_LABEL] : role);

export const AuthorizePage = () => {
  const session = useSession();
  const [request] = useState(() => readRequest(location.search));
  const [ask, setAsk] = useState<ConnectionAsk | null>(null);
  const [problem, setProblem] = useState<Refusal | null>(null);
  const [slug, setSlug] = useState("");
  const [scopes, setScopes] = useState<Scope[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // A pessoa já respondeu e a tela foi para o aplicativo; se ele abre fora do navegador, esta aba fica.
  const [left, setLeft] = useState(false);
  const signedIn = session.state === "in";

  useEffect(() => {
    if (session.state === "out") navigate(loginPath(AUTHORIZE_PATH + location.search), true);
  }, [session.state]);

  const leave = (raw: string) => {
    const to = leaveTo(raw);
    if (!to) return setProblem({ text: problemText(undefined) });
    setLeft(true);
    location.assign(to);
  };

  useEffect(() => {
    if (!signedIn) return;
    let alive = true;
    api
      .connectionAsk(request)
      .then((a) => {
        if (!alive) return;
        setAsk(a);
        const first = a.workspaces.find((w) => w.scopes.length) ?? a.workspaces[0];
        setSlug(first?.slug ?? "");
        setScopes(preChecked(first?.scopes ?? []));
      })
      .catch((e: unknown) => {
        if (!alive) return;
        const text = e instanceof ApiError && e.status === 400 ? problemText(e.code) : e instanceof ApiError ? e.message : problemText(undefined);
        // O servidor manda o endereço quando é o aplicativo quem deve saber do erro. Ir até lá é escolha da pessoa.
        setProblem(refusalOf(text, e instanceof ApiError ? e.redirect : undefined));
      });
    return () => {
      alive = false;
    };
  }, [signedIn, request]);

  if (session.state === "denied") return <Standalone title="Sem acesso" lead="Este e-mail não está na lista de acesso desta instalação." footer={<FootLink href={SIGN_OUT}>Sair</FootLink>} />;
  if (session.state !== "in") return <Loading />;

  const footer = (
    <>
      <span className="max-w-full truncate">Você entrou como {session.me.user.email}.</span>
      <FootLink href={SIGN_OUT}>Sair</FootLink>
    </>
  );

  if (left) return <Standalone title="Voltando ao aplicativo" lead="Se nada acontecer, volte ao aplicativo que pediu a conexão. Esta aba pode ser fechada." footer={footer} />;
  if (problem) {
    const { back } = problem;
    return (
      <Standalone title="Este pedido de conexão não abre" lead={problem.text} footer={footer}>
        {back && (
          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 [&_dd]:[overflow-wrap:anywhere] [&_dt]:text-muted-foreground">
            <dt>Volta para</dt>
            <dd className="font-mono text-xs leading-5">{back.where}</dd>
          </dl>
        )}
        <div className="flex flex-wrap gap-2">
          {back && (
            <Button variant="outline" onClick={() => leave(back.to)}>
              Voltar ao aplicativo
            </Button>
          )}
          <Button variant="outline" onClick={() => navigate("/")}>
            Ir para os meus desenhos
          </Button>
        </div>
      </Standalone>
    );
  }
  if (!ask)
    return (
      <Standalone title="Conectar um aplicativo" footer={footer}>
        <Skeleton className="h-40" />
      </Standalone>
    );

  const workspace = ask.workspaces.find((w) => w.slug === slug);
  const choose = (next: string) => {
    setSlug(next);
    setScopes(preChecked(ask.workspaces.find((w) => w.slug === next)?.scopes ?? []));
  };
  const answer = async (allow: boolean) => {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const { redirect } = await api.answerConnection(request, allow ? { allow, workspace: slug, scopes } : { allow });
      leave(redirect);
    } catch (e) {
      setBusy(false);
      if (e instanceof ApiError && e.redirect) return leave(e.redirect);
      setError(e instanceof ApiError && e.status === 429 ? "Muitas respostas em pouco tempo. Espere um minuto e tente de novo." : e instanceof ApiError ? e.message : "Não foi possível responder. Tente de novo.");
    }
  };

  const noWorkspace = ask.workspaces.length === 0;
  return (
    <Standalone title="Conectar um aplicativo ao Draw" lead="Um aplicativo pede para criar e mudar desenhos em seu nome. Ele só faz o que você marcar aqui, e nunca mais do que o seu papel permite." footer={footer}>
      {error && (
        <div role="alert" className="rounded-lg bg-destructive/10 px-3 py-2 text-destructive-ink [overflow-wrap:anywhere]">
          {error}
        </div>
      )}
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5 [&_dd]:[overflow-wrap:anywhere] [&_dt]:text-muted-foreground">
        <dt>Aplicativo</dt>
        <dd>
          <span className="font-medium">{ask.client.name}</span>
          <span className="block text-xs text-muted-foreground">Nome informado pelo próprio aplicativo; o Draw não o confere.</span>
        </dd>
        <dt>Volta para</dt>
        <dd className="font-mono text-xs leading-5">{ask.redirectTo}</dd>
      </dl>
      {noWorkspace ? (
        <p role="status" className="rounded-lg bg-muted px-3 py-2 text-muted-foreground">
          Você não faz parte de nenhum workspace ativo, então não há o que conectar.
        </p>
      ) : (
        <>
          {ask.workspaces.length > 1 ? (
            <Label className="flex flex-col gap-2">
              Workspace
              <Select value={slug} onChange={(e) => choose(e.target.value)}>
                {ask.workspaces.map((w) => (
                  <option key={w.slug} value={w.slug}>
                    {w.name} ({roleLabel(w.role)})
                  </option>
                ))}
              </Select>
            </Label>
          ) : (
            <p>
              <span className="text-muted-foreground">Workspace: </span>
              <span className="font-medium [overflow-wrap:anywhere]">{workspace?.name}</span> <span className="text-muted-foreground">({roleLabel(workspace?.role ?? "")})</span>
            </p>
          )}
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-2 text-sm font-medium">O que ele pode fazer</legend>
            {SCOPES.filter((s) => ask.scopes.includes(s.id)).map((s) => {
              const allowed = !!workspace?.scopes.includes(s.id);
              return (
                <label key={s.id} className="flex min-h-6 items-start gap-2.5">
                  <input
                    type="checkbox"
                    className="mt-1"
                    disabled={!allowed}
                    checked={allowed && scopes.includes(s.id)}
                    onChange={(e) => setScopes((list) => (e.target.checked ? [...list, s.id] : list.filter((x) => x !== s.id)))}
                  />
                  <span className="flex flex-col">
                    <span>{s.label}</span>
                    <span className="text-xs text-muted-foreground">{allowed ? s.hint : "Seu papel neste workspace não permite."}</span>
                  </span>
                </label>
              );
            })}
          </fieldset>
          <p className="text-xs text-muted-foreground">
            A conexão vale enquanto for usada, e vence depois de {ask.days} dias parada. Você a revoga quando quiser em Integrações, no workspace.
          </p>
        </>
      )}
      <div className="flex flex-wrap gap-2">
        {!noWorkspace && (
          <Button disabled={busy || !scopes.length} onClick={() => void answer(true)}>
            {busy ? "Autorizando…" : "Autorizar"}
          </Button>
        )}
        <Button variant="outline" disabled={busy} onClick={() => void answer(false)}>
          Recusar
        </Button>
      </div>
    </Standalone>
  );
};

export default AuthorizePage;
