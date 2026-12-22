// Configurações: o crédito de IA e a chave própria do OpenRouter (#146).
import { Bell, KeyRound, Sparkles } from "lucide-react";
import { useCallback, useEffect, useState, type FormEvent } from "react";

import { aiNotice, dollars, keyErrorText } from "../../ai";
import { ApiError, api, type AiStatus, type Me, type NoticePrefs } from "../../api";
import { Badge, Button, Card, Icon, Input, Label, Skeleton, Switch } from "../../ui/components";
import { ConfirmDialog } from "./dialogs";
import { TeamStyle } from "./TeamStyle";

const CREDIT_START = 3_000_000;

export const Settings = ({ me }: { me?: Me | null }) => {
  const [status, setStatus] = useState<AiStatus | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const [removing, setRemoving] = useState(false);

  const [prefs, setPrefs] = useState<NoticePrefs | null>(null);
  const [emailOn, setEmailOn] = useState(true);
  const [prefsError, setPrefsError] = useState("");

  useEffect(() => {
    api.noticePrefs().then(setPrefs).catch(() => setPrefsError("Não foi possível carregar as notificações."));
    api.me().then((m) => setEmailOn(m.features.email)).catch(() => undefined);
  }, []);

  const savePrefs = async (next: NoticePrefs) => {
    const before = prefs;
    setPrefs(next);
    setPrefsError("");
    try {
      setPrefs(await api.saveNoticePrefs(next));
    } catch {
      setPrefs(before);
      setPrefsError("Não foi possível salvar. Tente de novo.");
    }
  };

  const load = useCallback(() => {
    setLoadFailed(false);
    api.aiStatus().then(setStatus).catch(() => setLoadFailed(true));
  }, []);
  useEffect(load, [load]);

  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || !key.trim()) return;
    setBusy(true);
    setError("");
    setSaved(false);
    try {
      setStatus(await api.saveAiKey(key.trim()));
      setKey("");
      setSaved(true);
    } catch (err) {
      setError(err instanceof ApiError && [0, 401, 403].includes(err.status) ? err.message : keyErrorText(err instanceof ApiError ? err.status : 0));
    }
    setBusy(false);
  };

  const remove = async () => {
    setError("");
    setSaved(false);
    try {
      setStatus(await api.deleteAiKey());
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Não foi possível excluir a chave.");
    }
  };

  if (loadFailed)
    return (
      <div role="alert" className="flex items-center gap-3 rounded-xl bg-destructive/10 px-3.5 py-2.5 text-destructive-ink">
        Não foi possível carregar as configurações.
        <Button variant="outline" size="sm" onClick={load}>
          Tentar de novo
        </Button>
      </div>
    );
  if (!status) return <Skeleton className="h-40" />;

  const notice = aiNotice(status);
  return (
    <div className="flex max-w-2xl flex-col gap-4">
      <Card className="flex flex-col gap-3 p-5">
        <div className="flex items-center gap-2">
          <Icon icon={Sparkles} />
          <h2 className="text-base font-semibold">IA</h2>
          {notice.kind === "empty" && <Badge variant="destructive">Sem crédito</Badge>}
        </div>
        {status.creditEnabled && (
          <p>
            Crédito: <strong>{dollars(status.balanceMicro)}</strong> <span className="text-muted-foreground">de {dollars(CREDIT_START)} que cada pessoa recebe uma vez.</span>
          </p>
        )}
        <p role="status" className={notice.kind === "empty" || notice.kind === "off" ? "text-destructive" : "text-muted-foreground"}>
          {notice.text}
        </p>
      </Card>

      <TeamStyle me={me ?? null} />

      <Card className="flex flex-col gap-3 p-5">
        <div className="flex items-center gap-2">
          <Icon icon={Bell} />
          <h2 className="text-base font-semibold">Notificações de menção</h2>
        </div>
        <p className="text-muted-foreground">Quando alguém escreve @ com o seu nome num comentário, você é avisado uma vez por comentário. Editar o comentário não repete o aviso.</p>
        {prefs ? (
          <>
            <div className="flex items-center gap-3">
              <span className="grow">Aviso no app (o sino)</span>
              <Switch label="Aviso no app" checked={prefs.inApp} onCheckedChange={(v) => void savePrefs({ ...prefs, inApp: v })} />
            </div>
            <div className="flex items-center gap-3">
              <span className="grow">E-mail</span>
              <Switch label="E-mail" checked={prefs.email} onCheckedChange={(v) => void savePrefs({ ...prefs, email: v })} />
            </div>
            {!emailOn && <p className="text-muted-foreground">O envio de e-mail está desligado neste servidor. Por enquanto vale só o aviso no app.</p>}
          </>
        ) : (
          !prefsError && <Skeleton className="h-16" />
        )}
        {prefsError && (
          <p role="alert" className="text-destructive">
            {prefsError}
          </p>
        )}
      </Card>

      {status.ownKeyAvailable && (
        <Card className="flex flex-col gap-3 p-5">
          <div className="flex items-center gap-2">
            <Icon icon={KeyRound} />
            <h2 className="text-base font-semibold">Sua chave do OpenRouter</h2>
          </div>
          <p className="text-muted-foreground">
            Com a sua chave, a IA usa a sua conta e o crédito não é gasto. Ela é guardada cifrada no servidor e nunca volta para o navegador: só os 4 últimos caracteres aparecem.
          </p>
          {status.hasOwnKey && (
            <div className="flex items-center gap-3">
              <code className="rounded-xl bg-muted px-3 py-2 font-mono text-xs">••••{status.ownKeyHint}</code>
              <Button variant="destructive" size="sm" onClick={() => setRemoving(true)}>
                Apagar chave
              </Button>
            </div>
          )}
          <form className="flex flex-col gap-2" onSubmit={(e) => void save(e)}>
            <Label htmlFor="ai-key">{status.hasOwnKey ? "Trocar a chave" : "Chave do OpenRouter"}</Label>
            <div className="flex flex-wrap gap-2">
              <Input
                id="ai-key"
                type="password"
                autoComplete="off"
                spellCheck={false}
                maxLength={200}
                placeholder="sk-or-v1-…"
                className="min-w-0 max-w-sm grow"
                value={key}
                onChange={(e) => setKey(e.target.value)}
                aria-invalid={!!error}
                aria-describedby="ai-key-msg"
              />
              <Button type="submit" disabled={busy || !key.trim()}>
                {busy ? "Conferindo…" : "Salvar chave"}
              </Button>
            </div>
            <p id="ai-key-msg" role={error ? "alert" : "status"} className={error ? "text-destructive" : "text-muted-foreground"}>
              {error || (saved ? "Chave conferida e salva." : "Conferimos a chave com uma chamada que não gasta nada antes de guardá-la.")}
            </p>
          </form>
        </Card>
      )}

      {removing && (
        <ConfirmDialog
          title="Excluir a chave?"
          description="A chave some do servidor. As próximas gerações usam o seu crédito, se ainda houver."
          confirm="Excluir chave"
          onConfirm={() => void remove()}
          onClose={() => setRemoving(false)}
        />
      )}
    </div>
  );
};
