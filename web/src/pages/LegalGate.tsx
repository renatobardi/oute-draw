// O aceite dos termos antes de qualquer tela com login. Quem decide é o servidor, que recusa as rotas da API
// até o aceite (internal/server/legal.go); aqui a pessoa lê, aceita, ou sai com os dados dela.
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";

import { ApiError, api, type Me } from "../api";
import { onAskAcceptance, publishedVersion, versionLabel } from "../legal";
import { Button, Dialog } from "../ui/components";
import { useEscape } from "../ui/escape";
import { Loading } from "../ui/Loading";
import { MyData } from "./workspace/Data";
import { FootLink, SIGN_OUT, Standalone } from "./Standalone";

const Doc = ({ href, children }: { href: string; children: ReactNode }) => (
  <a href={href} target="_blank" rel="noopener" className="rounded-md font-medium text-foreground underline underline-offset-2 outline-none focus-visible:ring-3 focus-visible:ring-focus-ring">
    {children}
  </a>
);

const TITLE = "Termos e privacidade";

/** `over`: por cima do que já estava aberto. A tela de trás continua montada: nada do que não foi salvo se perde. */
const Accept = ({ me, version, over, onDone }: { me: Me; version: string; over: boolean; onDone: () => Promise<void> }) => {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const accept = async () => {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await api.acceptLegal(version);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Não foi possível gravar o aceite. Tente de novo.");
      // 409: outra versão foi publicada com esta tela aberta. A conferência abaixo traz a data nova.
      if (!(e instanceof ApiError && e.status === 409)) return setBusy(false);
    }
    await onDone();
    setBusy(false);
  };
  // Por cima do que já estava aberto, Esc não fecha nem chega à tela de trás.
  useEscape(over, () => undefined);
  const lead = "Para usar o Draw, leia e aceite os documentos abaixo. Quando eles mudam, o Draw pede o aceite de novo.";
  const footer = (
    <>
      <span className="max-w-full truncate">Você entrou como {me.user.email}.</span>
      <FootLink href={SIGN_OUT}>Sair</FootLink>
    </>
  );
  const body = (
    <>
      <ul className="flex flex-col gap-1.5">
        <li>
          <Doc href="/termos">Termos de uso</Doc>
        </li>
        <li>
          <Doc href="/privacidade">Política de privacidade</Doc>
        </li>
      </ul>
      <p className="text-muted-foreground">Versão de {versionLabel(version)}. Os documentos abrem em outra aba.</p>
      {error && (
        <div role="alert" className="rounded-lg bg-destructive/10 px-3 py-2 text-destructive-ink [overflow-wrap:anywhere]">
          {error}
        </div>
      )}
      <Button className="self-start" disabled={busy} onClick={() => void accept()}>
        {busy ? "Gravando…" : "Li e aceito"}
      </Button>
      <details>
        <summary className="cursor-pointer rounded-md text-muted-foreground outline-none focus-visible:ring-3 focus-visible:ring-focus-ring">Não quero aceitar</summary>
        <div className="mt-4">
          <MyData plain beforeAcceptance email={me.user.email} />
        </div>
      </details>
    </>
  );
  if (!over)
    return (
      <Standalone title={TITLE} lead={lead} footer={footer}>
        {body}
      </Standalone>
    );
  return (
    <div className="ui-theme font-sans text-sm leading-normal text-foreground">
      <Dialog open required title={TITLE} description={`${lead} O que estava aberto continua aqui atrás.`} onOpenChange={() => undefined}>
        <div className="flex flex-col gap-4">{body}</div>
        <div className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">{footer}</div>
      </Dialog>
    </div>
  );
};

/** `active`: a tela é das que pedem login. Sem documentos publicados, só passa adiante. */
export const LegalGate = ({ active, children }: { active: boolean; children: ReactNode }) => {
  const [checked, setChecked] = useState(() => !publishedVersion());
  const [pending, setPending] = useState<Me | null>(null);
  const check = useCallback(
    () =>
      api
        .me()
        .then((me) => setPending(me.legal && !me.legal.accepted ? me : null))
        // Sem sessão, ou sem rede: a própria tela confere e diz.
        .catch(() => undefined)
        .then(() => setChecked(true)),
    [],
  );
  useEffect(() => {
    if (active && !checked) void check();
  }, [active, checked, check]);
  useEffect(() => onAskAcceptance(() => void check()), [check]);

  const shown = useRef(false);
  if (active && checked && !pending) shown.current = true;
  if (!active) return children;
  if (!checked) return <Loading />;
  return (
    <>
      {(shown.current || !pending) && children}
      {pending?.legal && <Accept me={pending} version={pending.legal.version} over={shown.current} onDone={check} />}
    </>
  );
};
