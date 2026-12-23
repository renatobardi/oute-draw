// Chaves próprias de IA: uma por provedor, qual delas está em uso e com que modelo.
import { KeyRound } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";

import { keyErrorText } from "../../ai";
import { ApiError, api, type AiStatus } from "../../api";
import { Badge, Button, Card, Icon, Input, Label, OptionChip, Select, Skeleton } from "../../ui/components";
import { ConfirmDialog } from "./dialogs";

type Models = { models: string[]; default: string };

/** O servidor responde em inglês; aqui fica o que a pessoa lê ao escolher o modelo. */
const choiceError = (e: unknown, provider: string): string => {
  if (!(e instanceof ApiError)) return "Não foi possível mudar a chave em uso.";
  if ([0, 401, 403].includes(e.status)) return e.message;
  if (e.code === "unknown_model") return `${provider} não oferece esse modelo para a sua chave.`;
  if (e.code === "key_unreadable") return "Sua chave salva não abre mais. Salve-a de novo.";
  if (e.status === 400 && e.detail?.includes("rejected")) return `${provider} recusou a chave salva. Salve-a de novo.`;
  if (e.status === 429) return `${provider} pediu para esperar. Tente de novo em instantes.`;
  if (e.status === 502) return `Não foi possível falar com ${provider} agora. Tente de novo.`;
  return "Não foi possível mudar a chave em uso.";
};

export const AiKeys = ({ status, onStatus }: { status: AiStatus; onStatus: (s: AiStatus) => void }) => {
  const [selected, setSelected] = useState(() => status.activeProvider || status.providers[0]?.id || "");
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ error: boolean; text: string } | null>(null);
  const [removing, setRemoving] = useState(false);
  const [models, setModels] = useState<Models | null>(null);
  const [modelsError, setModelsError] = useState("");

  const provider = status.providers.find((p) => p.id === selected) ?? status.providers[0];
  const active = !!provider && status.activeProvider === provider.id;
  const hasKey = !!provider?.hasKey;

  // A lista de modelos vem do provedor, pedida pelo servidor com a chave guardada.
  useEffect(() => {
    setModels(null);
    setModelsError("");
    if (!provider || !hasKey) return;
    let stale = false;
    api
      .aiModels(provider.id)
      .then((m) => !stale && setModels(m))
      .catch((e) => !stale && setModelsError(choiceError(e, provider.name).replace("mudar a chave em uso", "listar os modelos")));
    return () => {
      stale = true;
    };
  }, [provider?.id, hasKey, provider?.hint]);

  if (!provider) return null;

  const pick = (id: string) => {
    setSelected(id);
    setKey("");
    setMessage(null);
  };

  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || !key.trim()) return;
    setBusy(true);
    setMessage(null);
    try {
      onStatus(await api.saveAiKey(provider.id, key.trim()));
      setKey("");
      setMessage({ error: false, text: "Chave conferida e salva." });
    } catch (err) {
      setMessage({ error: true, text: err instanceof ApiError && [0, 401, 403].includes(err.status) ? err.message : keyErrorText(err instanceof ApiError ? err.status : 0, provider.name) });
    }
    setBusy(false);
  };

  const choose = async (model: string) => {
    if (busy) return;
    setBusy(true);
    setMessage(null);
    try {
      onStatus(await api.setAiChoice(provider.id, model));
      setMessage({ error: false, text: `A IA passa a usar a sua chave de ${provider.name}.` });
    } catch (err) {
      setMessage({ error: true, text: choiceError(err, provider.name) });
    }
    setBusy(false);
  };

  const remove = async () => {
    setMessage(null);
    try {
      onStatus(await api.deleteAiKey(provider.id));
    } catch (err) {
      setMessage({ error: true, text: err instanceof ApiError && [0, 401, 403].includes(err.status) ? err.message : "Não foi possível excluir a chave." });
    }
  };

  const chosen = active ? status.activeModel : "";
  const needsModel = active && !status.activeModel && models !== null && !models.default;

  return (
    <Card className="flex flex-col gap-3 p-5">
      <div className="flex items-center gap-2">
        <Icon icon={KeyRound} />
        <h2 className="text-base font-semibold">Suas chaves de IA</h2>
      </div>
      <p className="text-muted-foreground">
        Com uma chave sua, a IA usa a sua conta no provedor e o crédito do workspace não é gasto. Cada chave é guardada cifrada no servidor e nunca volta para o navegador: só os 4 últimos caracteres aparecem.
      </p>

      <div role="radiogroup" aria-label="Provedor de IA" className="flex flex-wrap gap-1.5">
        {status.providers.map((p) => (
          <OptionChip key={p.id} role="radio" aria-checked={p.id === provider.id} selected={p.id === provider.id} onClick={() => pick(p.id)}>
            {p.name}
            {status.activeProvider === p.id ? <Badge>em uso</Badge> : p.hasKey ? <Badge variant="secondary">salva</Badge> : null}
          </OptionChip>
        ))}
      </div>

      {hasKey && (
        <div className="flex flex-wrap items-center gap-3">
          <code className="rounded-xl bg-muted px-3 py-2 font-mono text-xs">••••{provider.hint}</code>
          {active ? (
            <span className="text-muted-foreground">A IA usa esta chave.</span>
          ) : (
            <Button variant="outline" size="sm" disabled={busy} onClick={() => void choose("")}>
              Usar esta chave
            </Button>
          )}
          <Button variant="destructive" size="sm" disabled={busy} onClick={() => setRemoving(true)}>
            Apagar chave
          </Button>
        </div>
      )}

      {hasKey && (
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="ai-model">Modelo</Label>
          {models ? (
            <Select id="ai-model" className="max-w-sm" value={chosen} disabled={busy} onChange={(e) => void choose(e.target.value)} aria-describedby="ai-model-hint">
              {models.default ? <option value="">Padrão ({models.default})</option> : <option value="">Escolha um modelo</option>}
              {chosen && !models.models.includes(chosen) && <option value={chosen}>{chosen}</option>}
              {models.models.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </Select>
          ) : modelsError ? (
            <p role="alert" className="text-destructive">
              {modelsError}
            </p>
          ) : (
            <Skeleton className="h-9 max-w-sm" />
          )}
          <p id="ai-model-hint" className={needsModel ? "text-destructive" : "text-muted-foreground"}>
            {needsModel
              ? `Escolha um modelo: sem ele a IA não consegue usar a sua chave de ${provider.name}.`
              : `A lista vem de ${provider.name}, com o que a sua chave pode usar. Escolher um modelo põe esta chave em uso. Para ler foto e PDF, o modelo precisa aceitar imagens.`}
          </p>
        </div>
      )}

      <form className="flex flex-col gap-2" onSubmit={(e) => void save(e)}>
        <Label htmlFor="ai-key">{hasKey ? `Trocar a chave de ${provider.name}` : `Chave de ${provider.name}`}</Label>
        <div className="flex flex-wrap gap-2">
          <Input
            id="ai-key"
            type="password"
            autoComplete="off"
            spellCheck={false}
            maxLength={200}
            placeholder={provider.keyExample}
            className="min-w-0 max-w-sm grow"
            value={key}
            onChange={(e) => setKey(e.target.value)}
            aria-invalid={!!message?.error}
            aria-describedby="ai-key-msg"
          />
          <Button type="submit" disabled={busy || !key.trim()}>
            {busy && key.trim() ? "Conferindo…" : "Salvar chave"}
          </Button>
        </div>
        <p id="ai-key-msg" role={message?.error ? "alert" : "status"} className={message?.error ? "text-destructive" : "text-muted-foreground"}>
          {message?.text ?? `Conferimos a chave com ${provider.name} numa chamada que não gasta nada antes de guardá-la.`}
        </p>
      </form>

      {removing && (
        <ConfirmDialog
          title={`Excluir a chave de ${provider.name}?`}
          description="A chave some do servidor. As próximas gerações usam outra chave sua, se houver, ou o crédito do workspace."
          confirm="Excluir chave"
          onConfirm={() => void remove()}
          onClose={() => setRemoving(false)}
        />
      )}
    </Card>
  );
};
