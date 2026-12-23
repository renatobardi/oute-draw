// Uso e limites do plano do workspace (`GET …/usage`). Limite `null` é "sem limite".
import { Gauge } from "lucide-react";
import { useCallback, useEffect, useState } from "react";

import { api, type Usage as UsageData } from "../../api";
import { Button, Card, Icon, Skeleton } from "../../ui/components";
import { bytesLabel } from "../../workspace";

const count = (n: number) => n.toLocaleString("pt-BR");

const Row = ({ label, used, max, hint, format = count }: { label: string; used: number; max: number | null; hint?: string; format?: (n: number) => string }) => {
  const full = max !== null && used >= max;
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <span className="font-medium">{label}</span>
        <span className={full ? "text-destructive" : "text-muted-foreground"}>
          {format(used)} {max === null ? "· sem limite" : `de ${format(max)}`}
          {full && " · limite atingido"}
        </span>
      </div>
      {max !== null && (
        <div role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={max} aria-valuenow={Math.min(used, max)} className="h-1.5 overflow-hidden rounded-full bg-muted">
          <div className={full ? "h-full bg-destructive" : "h-full bg-primary"} style={{ width: `${max > 0 ? Math.min(100, (used / max) * 100) : 100}%` }} />
        </div>
      )}
      {hint && <span className="text-xs text-muted-foreground">{hint}</span>}
    </div>
  );
};

const perDrawing = (u: UsageData): string[] => {
  const out: string[] = [];
  if (u.maxSceneFileBytes !== null) out.push(`até ${bytesLabel(u.maxSceneFileBytes)} de imagens`);
  if (u.maxNamedVersions !== null) out.push(`${count(u.maxNamedVersions)} ${u.maxNamedVersions === 1 ? "versão com nome" : "versões com nome"}`);
  if (u.maxLinks !== null) out.push(`${count(u.maxLinks)} ${u.maxLinks === 1 ? "link" : "links"}`);
  if (u.maxEmbeds !== null) out.push(`${count(u.maxEmbeds)} ${u.maxEmbeds === 1 ? "token de incorporação" : "tokens de incorporação"}`);
  return out;
};

export const UsageCard = () => {
  const [usage, setUsage] = useState<UsageData | null>(null);
  const [failed, setFailed] = useState(false);
  const load = useCallback(() => {
    setFailed(false);
    api.usage().then(setUsage).catch(() => setFailed(true));
  }, []);
  useEffect(load, [load]);

  return (
    <Card className="flex flex-col gap-4 p-5">
      <div className="flex items-center gap-2">
        <Icon icon={Gauge} />
        <h2 className="text-base font-semibold">Uso e limites</h2>
      </div>
      {failed ? (
        <div role="alert" className="flex flex-wrap items-center gap-3 text-destructive-ink">
          Não foi possível carregar o uso do workspace.
          <Button variant="outline" size="sm" onClick={load}>
            Tentar de novo
          </Button>
        </div>
      ) : !usage ? (
        <Skeleton className="h-32" />
      ) : (
        <>
          <p className="text-muted-foreground">
            Plano <strong className="font-medium text-foreground [overflow-wrap:anywhere]">{usage.plan}</strong>. Ao atingir um limite, o que já existe continua aberto; só não entra mais.
          </p>
          <Row
            label="Pessoas"
            used={usage.members + usage.invites}
            max={usage.maxMembers}
            hint={usage.invites > 0 ? `${count(usage.members)} no workspace e ${count(usage.invites)} ${usage.invites === 1 ? "convite à espera" : "convites à espera"}.` : undefined}
          />
          <Row label="Desenhos" used={usage.scenes} max={usage.maxScenes} hint="Os da lixeira também contam." />
          <Row label="Coleções" used={usage.collections} max={usage.maxCollections} />
          <Row label="Imagens nos desenhos" used={usage.fileBytes} max={usage.maxFileBytes} format={bytesLabel} />
          {perDrawing(usage).length > 0 && <p className="text-xs text-muted-foreground">Em cada desenho: {perDrawing(usage).join(", ")}.</p>}
        </>
      )}
    </Card>
  );
};
