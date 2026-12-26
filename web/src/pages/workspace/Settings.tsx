// Configurações: o nome do workspace, o uso do plano, o crédito de IA, as chaves próprias (AiKeys), o estilo do time, os dados do
// workspace (Data) e sair dele.
import { LogOut, Pencil, Sparkles } from "lucide-react";
import { useCallback, useEffect, useState, type FormEvent } from "react";

import { AI_DATA_NOTICE, aiNotice, dollars } from "../../ai";
import { ApiError, api, type AiStatus, type Me } from "../../api";
import { Badge, Button, Card, Icon, Input, Label, Skeleton } from "../../ui/components";
import { ConfirmDialog } from "../../ui/dialogs";
import { AiKeys } from "./AiKeys";
import { DeleteWorkspace, ExportWorkspace, LeavingWorkspaces } from "./Data";
import { LeaveDialog } from "./Members";
import { TeamStyle } from "./TeamStyle";
import { UsageCard } from "./Usage";

/** Só para um dono. O cabeçalho e o seletor leem a sessão, que `onAccount` relê. */
const RenameWorkspace = ({ name, slug, onAccount }: { name: string; slug: string; onAccount: () => void }) => {
  const [typed, setTyped] = useState(name);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");
  // Como o servidor guarda: um espaço só entre as palavras.
  const wanted = typed.trim().replace(/\s+/g, " ");
  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || !wanted || wanted === name) return;
    setBusy(true);
    setError("");
    try {
      await api.renameWorkspace(wanted);
      setTyped(wanted);
      setSaved(true);
      onAccount();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Não foi possível mudar o nome do workspace. Tente de novo.");
    }
    setBusy(false);
  };
  return (
    <Card className="flex flex-col gap-3 p-5">
      <div className="flex items-center gap-2">
        <Icon icon={Pencil} />
        <h2 className="text-base font-semibold">Nome do workspace</h2>
      </div>
      <form className="flex flex-col gap-3" onSubmit={(e) => void save(e)} noValidate>
        <Label className="flex flex-col gap-2">
          Nome
          <Input
            maxLength={80}
            aria-describedby="rename-help"
            value={typed}
            onChange={(e) => {
              setTyped(e.target.value);
              setSaved(false);
            }}
          />
        </Label>
        <p id="rename-help" className="text-muted-foreground [overflow-wrap:anywhere]">
          O endereço continua /w/{slug}: os links que já existem seguem abrindo.
        </p>
        {error && (
          <p role="alert" className="text-destructive [overflow-wrap:anywhere]">
            {error}
          </p>
        )}
        {saved && <p role="status">Nome salvo.</p>}
        <Button type="submit" variant="outline" size="sm" className="self-start" disabled={busy || !wanted || wanted === name}>
          {busy ? "Salvando…" : "Salvar nome"}
        </Button>
      </form>
    </Card>
  );
};

export const Settings = ({ me, onLeft, onAccount }: { me: Me; onLeft: () => void; onAccount: () => void }) => {
  const [status, setStatus] = useState<AiStatus | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [turningOff, setTurningOff] = useState(false);
  const [aiBusy, setAiBusy] = useState(false);
  const [aiError, setAiError] = useState("");
  const [leaving, setLeaving] = useState(false);
  const [leaveError, setLeaveError] = useState("");
  // A IA é de quem edita: para o leitor, o servidor nem responde o estado dela.
  const edits = me.user.role !== "viewer";
  const load = useCallback(() => {
    if (!edits) return;
    setLoadFailed(false);
    api.aiStatus().then(setStatus).catch(() => setLoadFailed(true));
  }, [edits]);
  useEffect(load, [load]);

  const notice = status ? aiNotice(status) : null;
  const admin = me.user.role === "admin";
  const owner = me.workspace?.role === "owner";
  const aiOn = status?.workspaceEnabled !== false;
  const setAi = async (on: boolean) => {
    if (aiBusy) return;
    setAiBusy(true);
    setAiError("");
    try {
      await api.setAiEnabled(on);
      setStatus(await api.aiStatus());
      // As outras telas leem da conta se a IA está ligada.
      onAccount();
    } catch (e) {
      setAiError(e instanceof ApiError ? e.message : "Não foi possível mudar a IA do workspace.");
    } finally {
      setAiBusy(false);
    }
  };
  return (
    <div className="flex max-w-2xl flex-col gap-4">
      <LeavingWorkspaces list={me.leaving} onKept={onAccount} />
      {owner && me.workspace?.status === "active" && <RenameWorkspace name={me.workspace.name} slug={me.workspace.slug} onAccount={onAccount} />}
      <UsageCard />

      {!edits ? null : loadFailed ? (
        <div role="alert" className="flex items-center gap-3 rounded-xl bg-destructive/10 px-3.5 py-2.5 text-destructive-ink">
          Não foi possível carregar as configurações.
          <Button variant="outline" size="sm" onClick={load}>
            Tentar de novo
          </Button>
        </div>
      ) : !status || !notice ? (
        <Skeleton className="h-40" />
      ) : (
        <>
          <Card className="flex flex-col gap-3 p-5">
            <div className="flex items-center gap-2">
              <Icon icon={Sparkles} />
              <h2 className="text-base font-semibold">IA</h2>
              {!aiOn && <Badge variant="secondary">Desligada</Badge>}
              {notice.kind === "empty" && <Badge variant="destructive">Sem crédito</Badge>}
            </div>
            {status.creditEnabled && status.grantedMicro > 0 && (
              <p>
                Crédito: <strong>{dollars(status.balanceMicro)}</strong> <span className="text-muted-foreground">de {dollars(status.grantedMicro)} que o workspace recebeu uma vez, para todos os membros.</span>
              </p>
            )}
            {/* O saldo já está na linha de cima: aqui, só o que ela não diz. */}
            <p role="status" className={notice.kind === "empty" || notice.kind === "off" ? "text-destructive" : "text-muted-foreground"}>
              {notice.kind !== "credit" ? notice.text : status.ownKeyAvailable && "Quem salva uma chave própria usa a dela, e o crédito fica para os outros."}
            </p>
            <p className="text-muted-foreground">{AI_DATA_NOTICE}</p>
            {aiError && (
              <p role="alert" className="text-destructive [overflow-wrap:anywhere]">
                {aiError}
              </p>
            )}
            {admin && status.enabled && (
              <Button variant="outline" size="sm" className="self-start" disabled={aiBusy} onClick={() => (aiOn ? setTurningOff(true) : void setAi(true))}>
                {aiOn ? "Desligar a IA no workspace" : "Ligar a IA no workspace"}
              </Button>
            )}
          </Card>

          <TeamStyle me={me} />

          {status.ownKeyAvailable && <AiKeys status={status} onStatus={setStatus} />}
        </>
      )}

      {owner && <ExportWorkspace />}

      <Card className="flex flex-col gap-3 p-5">
        <div className="flex items-center gap-2">
          <Icon icon={LogOut} />
          <h2 className="text-base font-semibold">Sair do workspace</h2>
        </div>
        <p className="text-muted-foreground">Você deixa de ver os desenhos deste workspace. O último dono não sai: antes, torne outra pessoa dona em Membros.</p>
        {leaveError && (
          <p role="alert" className="text-destructive [overflow-wrap:anywhere]">
            {leaveError}
          </p>
        )}
        <Button variant="destructive" size="sm" className="self-start" onClick={() => setLeaving(true)}>
          Sair do workspace
        </Button>
      </Card>

      {owner && me.workspace?.status === "active" && <DeleteWorkspace me={me} onAccount={onAccount} />}
      {turningOff && (
        <ConfirmDialog
          title="Desligar a IA no workspace?"
          description="Ninguém do workspace gera, edita nem revisa desenhos com IA, nem com chave própria, até alguém que administra ligar de novo. O crédito e as chaves ficam guardados."
          confirm="Desligar"
          onConfirm={() => setAi(false)}
          onClose={() => setTurningOff(false)}
        />
      )}
      {leaving && <LeaveDialog name={me.workspace?.name ?? ""} onLeft={onLeft} onError={setLeaveError} onClose={() => setLeaving(false)} />}
    </div>
  );
};
