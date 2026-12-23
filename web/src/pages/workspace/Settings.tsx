// Configurações: o uso do plano, o crédito de IA, as chaves próprias (AiKeys), o estilo do time e sair do workspace.
import { LogOut, Sparkles } from "lucide-react";
import { useCallback, useEffect, useState } from "react";

import { aiNotice, dollars } from "../../ai";
import { api, type AiStatus, type Me } from "../../api";
import { Badge, Button, Card, Icon, Skeleton } from "../../ui/components";
import { AiKeys } from "./AiKeys";
import { LeaveDialog } from "./Members";
import { TeamStyle } from "./TeamStyle";
import { UsageCard } from "./Usage";

export const Settings = ({ me, onLeft }: { me: Me; onLeft: () => void }) => {
  const [status, setStatus] = useState<AiStatus | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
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
  return (
    <div className="flex max-w-2xl flex-col gap-4">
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
              {notice.kind === "empty" && <Badge variant="destructive">Sem crédito</Badge>}
            </div>
            {status.creditEnabled && (
              <p>
                Crédito: <strong>{dollars(status.balanceMicro)}</strong> <span className="text-muted-foreground">de {dollars(status.grantedMicro)} que cada pessoa recebe uma vez.</span>
              </p>
            )}
            <p role="status" className={notice.kind === "empty" || notice.kind === "off" ? "text-destructive" : "text-muted-foreground"}>
              {notice.text}
            </p>
          </Card>

          <TeamStyle me={me} />

          {status.ownKeyAvailable && <AiKeys status={status} onStatus={setStatus} />}
        </>
      )}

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
      {leaving && <LeaveDialog name={me.workspace?.name ?? ""} onLeft={onLeft} onError={setLeaveError} onClose={() => setLeaving(false)} />}
    </div>
  );
};
