import { Clock, Link2Off, Lock, TriangleAlert, type LucideIcon } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";

import { ApiError, api, linkDoor } from "../api";
import { Action, Screen } from "../editor/controls";
import { Editor } from "../editor/Editor";
import { Card, Icon, Input, Logo } from "../ui/components";
import { Modal } from "../ui/dialogs";
import { linkScreen, unlockMessage, type LinkFailure, type ShareInfo } from "./linkState";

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
  <div role="alert" className="mt-4 rounded-lg bg-destructive/10 px-3 py-2 text-destructive-ink">
    {children}
  </div>
);

/** Estados sem saída pelo próprio link (prints 06-link-expirado e -revogado; o genérico cobre o resto). */
const DeadEnd = ({ icon, title, text, children }: { icon: LucideIcon; title: string; text: string; children: ReactNode }) => (
  <LinkCard className="flex flex-col items-center gap-2.5 text-center">
    <span className="flex size-12 items-center justify-center rounded-full bg-muted">
      <Icon icon={icon} size={20} />
    </span>
    <Heading title={title} text={text} />
    <div className="mt-1.5">{children}</div>
  </LinkCard>
);

const HomeLink = () => (
  <a href="/" className="inline-flex h-9 items-center rounded-control bg-primary px-3.5 font-medium no-underline hover:bg-primary/80">
    <span className="text-primary-foreground">Conhecer o Draw</span>
  </a>
);

const DEAD = {
  expired: { icon: Clock, title: "Este link expirou", text: "A validade definida por quem compartilhou terminou. Peça um link novo." },
  revoked: { icon: Lock, title: "Este link foi revogado", text: "Quem compartilhou desativou o acesso por este link. Peça um link novo." },
  unavailable: { icon: Link2Off, title: "Este link não está disponível", text: "O endereço está errado ou o link não vale mais. Peça um link novo a quem compartilhou." },
};

const failureOf = (e: unknown): LinkFailure => (e instanceof ApiError ? { status: e.status, reason: e.reason } : { status: 0 });

/** Pede a senha do link e entrega a prova. Link que caiu entre uma coisa e outra vai para `onDead`. */
const PasswordForm = ({ token, action, onAccess, onDead }: { token: string; action: string; onAccess: (access: string) => void; onDead: (f: LinkFailure) => void }) => {
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  return (
    <>
      {error && <Alert>{error}</Alert>}
      <form
        className="mt-4 flex flex-col gap-2.5"
        onSubmit={async (e) => {
          e.preventDefault();
          setError("");
          try {
            onAccess((await api.shareUnlock(token, password)).access);
          } catch (err) {
            const failure = failureOf(err);
            if (failure.status === 404) return onDead(failure);
            setError(unlockMessage(failure.status));
          }
        }}
      >
        <Input type="password" autoFocus autoComplete="off" placeholder="Senha" aria-label="Senha" value={password} onChange={(e) => setPassword(e.target.value)} />
        <Action type="submit" variant="primary" size="default" disabled={!password}>
          {action}
        </Action>
      </form>
    </>
  );
};

/** Fechada sem a senha, a pergunta espera este tempo para voltar: cada pedido recusado a chamaria de novo. */
const ASK_AGAIN = 60_000;

/** A scene opened through a share link, by someone without an account. */
const SharePage = ({ token }: { token: string }) => {
  const params = new URLSearchParams(location.search);
  const embed = params.get("embed") === "1";
  const present = params.get("present") === "1";
  const accessKey = `oute-draw:access:${token}`;

  const [info, setInfo] = useState<ShareInfo | null>(null);
  const [failure, setFailure] = useState<LinkFailure | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [access, setAccess] = useState(() => read(sessionStorage, accessKey));
  const [name, setName] = useState(() => read(localStorage, NAME_KEY));
  const [nameDraft, setNameDraft] = useState("");
  // A prova da senha venceu com o desenho aberto: a pergunta vem por cima, e nada do que está na tela se perde.
  const [locked, setLocked] = useState(false);
  const dismissed = useRef(0);
  const onLocked = useCallback(() => {
    if (Date.now() - dismissed.current > ASK_AGAIN) setLocked(true);
  }, []);

  useEffect(() => {
    setFailure(null);
    api
      .shareInfo(token)
      .then(setInfo)
      .catch((e) => setFailure(failureOf(e)));
  }, [token, attempt]);

  const guestName = name || "Convidado";
  const door = useMemo(() => linkDoor(token, guestName, access, onLocked), [token, guestName, access, onLocked]);

  // O link pode cair entre o info e o desenho; uma prova guardada pode não valer mais.
  const onRefused = useCallback(
    (status: 401 | 404) => {
      // A rota do desenho não diz por que recusou; o info diz.
      if (status === 404) {
        void api.shareInfo(token).then(
          () => setFailure({ status }),
          (e) => setFailure(failureOf(e)),
        );
        return;
      }
      write(sessionStorage, accessKey, "");
      setAccess("");
    },
    [token, accessKey],
  );

  const screen = linkScreen({ info, failure, access, name });

  if (screen === "loading") return <Screen muted>Carregando…</Screen>;

  if (screen === "expired" || screen === "revoked" || screen === "unavailable") {
    return (
      <DeadEnd {...DEAD[screen]}>
        <HomeLink />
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
        <PasswordForm
          token={token}
          action="Abrir desenho"
          onDead={setFailure}
          onAccess={(proof) => {
            write(sessionStorage, accessKey, proof);
            setLocked(false);
            setAccess(proof);
          }}
        />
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

  return (
    <>
      <Editor door={door} me={null} embed={embed} present={present} onRefused={onRefused} />
      {locked && (
        <div className="ui-theme font-ui text-sm text-foreground">
          <Modal
            title="Digite a senha de novo"
            description={
              info?.mode === "edit"
                ? "O seu acesso com a senha venceu. O que está na tela continua aqui e é salvo assim que a senha for aceita."
                : "O seu acesso com a senha venceu. O desenho continua na tela."
            }
            onClose={() => {
              dismissed.current = Date.now();
              setLocked(false);
            }}
          >
            <PasswordForm
              token={token}
              action="Continuar"
              onDead={setFailure}
              onAccess={(proof) => {
                write(sessionStorage, accessKey, proof);
                door.renew(proof);
                setLocked(false);
              }}
            />
          </Modal>
        </div>
      )}
    </>
  );
};

export default SharePage;
