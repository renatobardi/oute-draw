// Integrações: como um agente se conecta ao Draw, o passo a passo de cada cliente e o teste de conexão.
// Os passos e a leitura do teste estão em `integrations.ts`; aqui só se mostra e se pergunta ao servidor.
import { Check, CircleAlert, KeyRound, LoaderCircle, Plug } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";

import { ApiError, api, timeAgo, type ApiToken, type Me } from "../../api";
import { CAUSES, CLIENTS, TEST_PROMPT, WAYS, baseline, callText, outcomeOf, refusalText, verdict, waysOf, type Verdict, type Way } from "../../integrations";
import { SCOPES } from "../../scopes";
import { cn } from "../../ui/cn";
import { Badge, Button, Card, Icon, Label, Select, Skeleton } from "../../ui/components";
import { ROLE_LABEL } from "../../workspace";
import { Copyable, CreateDialog } from "./Tokens";

// O teste pergunta a cada 3 s, por até 2 minutos, e só com a aba à vista.
const EVERY = 3000;
const LIMIT = 120_000;

const Section = ({ title, children }: { title: string; children: ReactNode }) => (
  <section className="flex flex-col gap-3">
    <h2 className="font-semibold">{title}</h2>
    {children}
  </section>
);

const HowItWorks = ({ me }: { me: Me }) => {
  const role = me.workspace?.role;
  const suspended = !!me.workspace && me.workspace.status !== "active";
  return (
    <Section title="Como funciona">
      <Card className="flex flex-col gap-3 p-4">
        <ul className="flex list-disc flex-col gap-1.5 pl-5">
          <li>Um agente cria, lê, muda e exporta desenhos, comenta e pede a revisão de arquitetura. Ele remove formas de um desenho e manda desenhos para a lixeira e os restaura. Apagar de vez o que está na lixeira só com o escopo Apagar de vez, que você marca de propósito.</li>
          <li>Ele age em seu nome, só neste workspace, e nunca faz mais do que o seu papel permite.</li>
          <li>Cada chamada fica registrada por 90 dias, com a hora, a ferramenta e a resposta.</li>
          <li>Você revoga o acesso quando quiser, e vale na hora.</li>
        </ul>
        <dl className="grid gap-2 sm:grid-cols-2">
          {SCOPES.map((s) => (
            <div key={s.id} className="rounded-xl bg-muted px-3 py-2">
              <dt className="font-medium">
                {s.label} <span className="font-mono text-xs font-normal text-muted-foreground">{s.id}</span>
              </dt>
              <dd className="text-xs text-muted-foreground">{s.hint}</dd>
            </div>
          ))}
        </dl>
        {suspended ? (
          <p className="rounded-xl bg-muted px-3 py-2">Este workspace está suspenso: nenhum agente se conecta até ele ser reativado.</p>
        ) : (
          role === "viewer" && <p className="rounded-xl bg-muted px-3 py-2">O seu papel aqui é {ROLE_LABEL[role]}: o agente lê e comenta, mas não cria nem muda desenhos. Para isso, peça outro papel a quem administra.</p>
        )}
      </Card>
    </Section>
  );
};

const message = (e: unknown) => (e instanceof ApiError ? e.message : "Não foi possível consultar as chamadas. Tente de novo.");

/** O último passo: espera a primeira chamada do agente e diz o que chegou, ou o que conferir. */
const ConnectionTest = ({ way, only, onSeen }: { way: Way; /** O token criado neste roteiro, quando houve um. */ only: string | null; onSeen: () => void }) => {
  const [state, setState] = useState<"idle" | "running" | "over">("idle");
  const [seen, setSeen] = useState<Verdict>({ state: "waiting" });
  const [error, setError] = useState("");
  const seenRef = useRef(onSeen);
  seenRef.current = onSeen;

  useEffect(() => {
    if (state !== "running") return;
    let alive = true;
    let timer = 0;
    let before: Set<string> | null = null;
    const end = Date.now() + LIMIT;
    const tick = async () => {
      if (document.visibilityState === "visible") {
        try {
          const calls = await api.tokenCalls(false);
          if (!alive) return;
          setError("");
          if (!before) before = baseline(calls);
          else if (verdict(calls, before, () => true).state !== "waiting") {
            // Só com uma chamada nova é preciso saber de que conexão ela é.
            const tokens = await api.tokens(false);
            if (!alive) return;
            const viaOauth = new Set(tokens.filter((t) => t.client).map((t) => t.id));
            const v = verdict(calls, before, (c) => (way === "oauth" ? viaOauth.has(c.tokenId) : only ? c.tokenId === only : !viaOauth.has(c.tokenId)));
            setSeen(v);
            if (v.state === "connected") {
              setState("over");
              seenRef.current();
              return;
            }
          }
        } catch (e) {
          if (!alive) return;
          setError(message(e));
        }
      }
      if (Date.now() >= end) return setState("over");
      timer = window.setTimeout(() => void tick(), EVERY);
    };
    void tick();
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [state, way, only]);

  const start = () => {
    setSeen({ state: "waiting" });
    setError("");
    setState("running");
  };
  const gaveUp = state === "over" && seen.state !== "connected";
  return (
    <div className="flex flex-col gap-3">
      <p>Comece o teste e peça ao agente:</p>
      <Copyable label="Pedido para o agente" value={TEST_PROMPT} />
      {state === "idle" && (
        <Button className="self-start" onClick={start}>
          <Icon icon={Plug} />
          Começar o teste
        </Button>
      )}
      <div role="status" className="flex flex-col gap-3">
        {state === "running" && seen.state === "waiting" && (
          <p className="flex items-center gap-2 rounded-xl bg-muted px-3 py-2">
            <Icon icon={LoaderCircle} className="shrink-0 animate-spin motion-reduce:animate-none" />
            Aguardando a primeira chamada…
          </p>
        )}
        {seen.state === "connected" && (
          <div className="flex items-start gap-2 rounded-xl bg-muted px-3 py-2">
            <Icon icon={Check} className="mt-0.5 shrink-0" />
            <p className="[overflow-wrap:anywhere]">
              <strong className="font-semibold">Conectado.</strong> {seen.call.tokenName} chamou: {callText(seen.call)}, às {new Date(seen.call.at).toLocaleTimeString("pt-BR")}.
            </p>
          </div>
        )}
        {seen.state === "refused" && (
          <div className="flex items-start gap-2 rounded-xl bg-destructive/10 px-3 py-2 text-destructive-ink">
            <Icon icon={CircleAlert} className="mt-0.5 shrink-0" />
            <p className="[overflow-wrap:anywhere]">
              <strong className="font-semibold">O agente chegou, mas foi recusado ({seen.call.status}).</strong> {seen.call.tokenName} chamou: {callText(seen.call)}. {refusalText(seen.call.status)}
            </p>
          </div>
        )}
        {error && <p className="rounded-xl bg-destructive/10 px-3 py-2 text-destructive-ink">{error}</p>}
        {gaveUp && seen.state === "waiting" && (
          <div className="flex flex-col gap-2 rounded-xl bg-muted px-3 py-2">
            <p className="font-medium">Nenhuma chamada chegou. Confira:</p>
            <ul className="flex list-disc flex-col gap-1 pl-5">
              {CAUSES[way].map((c) => (
                <li key={c}>{c}</li>
              ))}
            </ul>
            <p className="text-xs text-muted-foreground">O Draw não sabe de quem é uma chamada com token errado, então ela também aparece aqui como se nada tivesse chegado.</p>
          </div>
        )}
      </div>
      {state === "running" && (
        <Button variant="outline" size="sm" className="self-start" onClick={() => setState("over")}>
          Parar de esperar
        </Button>
      )}
      {state === "over" && (
        <Button variant="outline" size="sm" className="self-start" onClick={start}>
          Testar de novo
        </Button>
      )}
    </div>
  );
};

const Walkthrough = ({ canEdit, onChanged }: { canEdit: boolean; onChanged: () => void }) => {
  const [clientId, setClientId] = useState(CLIENTS[0].id);
  const client = CLIENTS.find((c) => c.id === clientId) ?? CLIENTS[0];
  const [picked, setPicked] = useState<Way>("oauth");
  const ways = waysOf(client);
  const way = ways.includes(picked) ? picked : ways[0];
  const [creating, setCreating] = useState(false);
  const [made, setMade] = useState<ApiToken | null>(null);
  const steps = client.steps[way]?.(location.origin) ?? [];
  const number = "flex size-6 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-medium tabular-nums";
  return (
    <Section title="Passo a passo">
      <Card className="flex flex-col gap-5 p-4">
        <div className="flex flex-col gap-4 sm:flex-row">
          <Label className="flex grow basis-0 flex-col gap-2">
            Qual é o seu agente?
            <Select value={client.id} onChange={(e) => setClientId(e.target.value)}>
              {CLIENTS.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
          </Label>
          <Label className="flex grow basis-0 flex-col gap-2">
            Como conectar
            <Select value={way} disabled={ways.length < 2} onChange={(e) => setPicked(e.target.value as Way)}>
              {ways.map((w) => (
                <option key={w} value={w}>
                  {WAYS.find((x) => x.id === w)?.label}
                </option>
              ))}
            </Select>
          </Label>
        </div>
        {!client.checked.includes(way) && (
          <p className="rounded-xl bg-muted px-3 py-2">
            <strong className="font-semibold">Não conferido.</strong> Estes passos vêm da documentação do {client.name}; ainda não os testamos com o Draw.
          </p>
        )}
        <ol className="flex flex-col gap-5">
          {steps.map((s, i) => (
            <li key={`${client.id}/${way}/${i}`} className="flex gap-3">
              <span className={number}>{i + 1}</span>
              <div className="flex min-w-0 grow flex-col gap-2 pt-0.5">
                <p>{s.text}</p>
                {s.code && <Copyable label={`Passo ${i + 1}`} value={s.code} hideLabel />}
                {s.newToken && (
                  <div className="flex flex-wrap items-center gap-2">
                    <Button size="sm" variant="outline" onClick={() => setCreating(true)}>
                      <Icon icon={KeyRound} />
                      {made ? "Criar outro token" : "Criar token"}
                    </Button>
                    {made && <span className="text-xs text-muted-foreground [overflow-wrap:anywhere]">Criado: {made.name}. O teste espera por ele.</span>}
                  </div>
                )}
              </div>
            </li>
          ))}
          <li className="flex gap-3">
            <span className={number}>{steps.length + 1}</span>
            <div className="min-w-0 grow pt-0.5">
              <ConnectionTest key={`${client.id}/${way}/${made?.id ?? ""}`} way={way} only={way === "oauth" ? null : (made?.id ?? null)} onSeen={onChanged} />
            </div>
          </li>
        </ol>
      </Card>
      {creating && (
        <CreateDialog
          canEdit={canEdit}
          onCreated={(t) => {
            setMade(t);
            onChanged();
          }}
          onClose={() => setCreating(false)}
        />
      )}
    </Section>
  );
};

const live = (t: ApiToken) => !t.revokedAt && new Date(t.expiresAt) > new Date();
const lastText = (t: ApiToken) => {
  if (t.lastStatus === undefined) return "nenhuma ainda";
  const how = outcomeOf(t.lastStatus);
  return how === "accepted" ? "aceita" : how === "refused" ? `recusada (${t.lastStatus})` : `aceita, com erro no pedido (${t.lastStatus})`;
};

export const Integrations = ({ me, onTokens }: { me: Me; onTokens: () => void }) => {
  const [tokens, setTokens] = useState<ApiToken[] | null>(null);
  const [error, setError] = useState("");
  const load = useCallback(() => {
    api
      .tokens(false)
      .then((t) => {
        setTokens(t);
        setError("");
      })
      .catch((e: unknown) => setError(e instanceof ApiError ? e.message : "Não foi possível ler as conexões."));
  }, []);
  useEffect(load, [load]);
  const active = tokens?.filter(live);
  return (
    <div className="flex max-w-4xl flex-col gap-8">
      <HowItWorks me={me} />
      <Section title="Formas de conectar">
        <ul className="grid gap-3 md:grid-cols-3">
          {WAYS.map((w) => (
            <li key={w.id} className="flex">
              <Card className="flex grow flex-col gap-1 p-4">
                <span className="font-medium">{w.label}</span>
                <span className="text-muted-foreground">{w.when}</span>
              </Card>
            </li>
          ))}
        </ul>
      </Section>
      <Walkthrough canEdit={me.user.role !== "viewer"} onChanged={load} />
      <Section title="Suas conexões">
        {error && (
          <p role="alert" className="rounded-xl bg-destructive/10 px-3.5 py-2 text-destructive-ink">
            {error}
          </p>
        )}
        {!active ? (
          !error && <Skeleton className="h-20" />
        ) : active.length === 0 ? (
          <p className="text-muted-foreground">Nenhum agente conectado ainda.</p>
        ) : (
          <Card>
            <ul>
              {active.map((t, i) => (
                <li key={t.id} className={cn("flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3", i > 0 && "border-t border-border")}>
                  <span className="min-w-0 grow basis-48 font-medium [overflow-wrap:anywhere]">{t.name}</span>
                  <Badge variant="secondary">{t.client ? "autorizado" : "token"}</Badge>
                  <span className="basis-full text-xs text-muted-foreground sm:basis-auto">
                    Último uso: {t.lastUsedAt ? timeAgo(t.lastUsedAt) : "nunca"} · Última chamada: {lastText(t)}
                  </span>
                </li>
              ))}
            </ul>
          </Card>
        )}
        <Button variant="outline" className="self-start" onClick={onTokens}>
          Ver tokens, chamadas e revogar
        </Button>
      </Section>
    </div>
  );
};
