// Configurações: o crédito de IA, as chaves próprias (AiKeys) e o estilo do time.
import { Sparkles } from "lucide-react";
import { useCallback, useEffect, useState } from "react";

import { aiNotice, dollars } from "../../ai";
import { api, type AiStatus, type Me } from "../../api";
import { Badge, Button, Card, Icon, Skeleton } from "../../ui/components";
import { AiKeys } from "./AiKeys";
import { TeamStyle } from "./TeamStyle";

export const Settings = ({ me }: { me?: Me | null }) => {
  const [status, setStatus] = useState<AiStatus | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const load = useCallback(() => {
    setLoadFailed(false);
    api.aiStatus().then(setStatus).catch(() => setLoadFailed(true));
  }, []);
  useEffect(load, [load]);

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
            Crédito: <strong>{dollars(status.balanceMicro)}</strong> <span className="text-muted-foreground">de {dollars(status.grantedMicro)} que cada pessoa recebe uma vez.</span>
          </p>
        )}
        <p role="status" className={notice.kind === "empty" || notice.kind === "off" ? "text-destructive" : "text-muted-foreground"}>
          {notice.text}
        </p>
      </Card>

      <TeamStyle me={me ?? null} />

      {status.ownKeyAvailable && <AiKeys status={status} onStatus={setStatus} />}
    </div>
  );
};
