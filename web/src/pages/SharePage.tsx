import { Link2Off, TriangleAlert, type LucideIcon } from "lucide-react";
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";

import { ApiError, api, linkDoor } from "../api";
import { Action, Screen } from "../editor/controls";
import { Editor } from "../editor/Editor";
import { Card, Icon, Input, Logo } from "../ui/components";
import { linkScreen, type ShareInfo } from "./linkState";

const NAME_KEY = "oute-draw:guest-name";
const read = (store: Storage, key: string) => {
  try {
    return store.getItem(key) ?? "";
  } catch {
    return ""; // storage can be blocked inside an iframe
  }
};
const write = (store: Storage, key: string, value: string) => {
  try {
    store.setItem(key, value);
  } catch {
    /* same */
  }
};

/** Fundo e card das telas do link, no padrão do card de login (print 06-link-com-senha). */
const LinkCard = ({ children, className }: { children: ReactNode; className?: string }) => (
  <main className="ui-theme flex min-h-dvh items-center justify-center bg-muted/40 p-6 font-ui text-sm text-foreground">
    <Card className={`w-full max-w-96 p-6 ${className ?? ""}`}>{children}</Card>
  </main>
);

const Heading = ({ title, text }: { title: string; text: string }) => (
  <>
    <h1 className="text-xl font-semibold tracking-[-0.025em]">{title}</h1>
    <p className="mt-1 text-muted-foreground">{text}</p>
  </>
);

const Alert = ({ children }: { children: ReactNode }) => (
  <div role="alert" className="mt-4 rounded-lg bg-destructive/10 px-3 py-2 text-destructive">
    {children}
  </div>
);

/** Estados sem saída pelo próprio link (prints 06-link-expirado e -revogado). */
const DeadEnd = ({ icon, title, text, children }: { icon: LucideIcon; title: string; text: string; children: ReactNode }) => (
  <LinkCard className="flex flex-col items-center gap-2.5 text-center">
    <span className="flex size-12 items-center justify-center rounded-full bg-muted">
      <Icon icon={icon} size={20} />
    </span>
    <Heading title={title} text={text} />
    <div className="mt-1.5">{children}</div>
  </LinkCard>
);

/** A scene opened through a share link, by someone without an account. */
const SharePage = ({ token }: { token: string }) => {
  const params = new URLSearchParams(location.search);
  const embed = params.get("embed") === "1";
  const present = params.get("present") === "1";
  const accessKey = `oute-draw:access:${token}`;

  const [info, setInfo] = useState<ShareInfo | null>(null);
  const [errorStatus, setErrorStatus] = useState<number | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [access, setAccess] = useState(() => read(sessionStorage, accessKey));
  const [name, setName] = useState(() => read(localStorage, NAME_KEY));
  const [nameDraft, setNameDraft] = useState("");
  const [password, setPassword] = useState("");
  const [unlockError, setUnlockError] = useState("");

  useEffect(() => {
    setErrorStatus(null);
    api
      .shareInfo(token)
      .then(setInfo)
      .catch((e) => setErrorStatus(e instanceof ApiError ? e.status : 0));
  }, [token, attempt]);

  const guestName = name || "Convidado";
  const door = useMemo(() => linkDoor(token, guestName, access), [token, guestName, access]);

  // O link pode cair entre o info e o desenho; uma prova guardada pode não valer mais.
  const onRefused = useCallback(
    (status: 401 | 404) => {
      if (status === 404) return setErrorStatus(404);
      write(sessionStorage, accessKey, "");
      setAccess("");
    },
    [accessKey],
  );

  const screen = linkScreen({ info, errorStatus, access, name });

  if (screen === "loading") return <Screen muted>Carregando…</Screen>;

  if (screen === "unavailable") {
    return (
      <DeadEnd icon={Link2Off} title="Este link não está disponível" text="Ele expirou, foi revogado ou o endereço está errado. Peça um link novo a quem compartilhou.">
        <a href="/" className="inline-flex h-9 items-center rounded-control bg-primary px-3.5 font-medium no-underline hover:bg-primary/80">
          <span className="text-primary-foreground">Conhecer o Draw</span>
        </a>
      </DeadEnd>
    );
  }

  if (screen === "error") {
    return (
      <DeadEnd icon={TriangleAlert} title="Não foi possível abrir o link" text="Confira a sua conexão e tente de novo.">
        <Action variant="primary" size="default" onClick={() => setAttempt((n) => n + 1)}>
          Tentar de novo
        </Action>
      </DeadEnd>
    );
  }

  if (screen === "password") {
    return (
      <LinkCard>
        <Logo className="mb-5" />
        <Heading title="Desenho protegido" text="Digite a senha que veio com o link." />
        {unlockError && <Alert>{unlockError}</Alert>}
        <form
          className="mt-4 flex flex-col gap-2.5"
          onSubmit={async (e) => {
            e.preventDefault();
            setUnlockError("");
            try {
              const res = await api.shareUnlock(token, password);
              write(sessionStorage, accessKey, res.access);
              setAccess(res.access);
            } catch (err) {
              const status = err instanceof ApiError ? err.status : 0;
              if (status === 404) return setErrorStatus(404);
              setUnlockError(status === 401 ? "Senha incorreta. Tente de novo." : "Não foi possível conferir a senha. Tente de novo.");
            }
          }}
        >
          <Input type="password" autoFocus autoComplete="off" placeholder="Senha" aria-label="Senha" value={password} onChange={(e) => setPassword(e.target.value)} />
          <Action type="submit" variant="primary" size="default" disabled={!password}>
            Abrir desenho
          </Action>
        </form>
      </LinkCard>
    );
  }

  if (screen === "name") {
    return (
      <LinkCard>
        <Logo className="mb-5" />
        <Heading title="Como devemos te chamar?" text="Seu nome aparece para quem estiver editando junto." />
        <form
          className="mt-4 flex flex-col gap-2.5"
          onSubmit={(e) => {
            e.preventDefault();
            const n = nameDraft.trim().slice(0, 60);
            if (!n) return;
            write(localStorage, NAME_KEY, n);
            setName(n);
          }}
        >
          <Input autoFocus placeholder="Seu nome" aria-label="Seu nome" maxLength={60} value={nameDraft} onChange={(e) => setNameDraft(e.target.value)} />
          <Action type="submit" variant="primary" size="default" disabled={!nameDraft.trim()}>
            Entrar
          </Action>
        </form>
      </LinkCard>
    );
  }

  return <Editor door={door} me={null} embed={embed} present={present} onRefused={onRefused} />;
};

export default SharePage;
