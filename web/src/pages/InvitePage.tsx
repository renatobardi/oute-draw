// Aceitar um convite (`/convite#<token>`). O token vem depois do "#", que o navegador não manda a servidor
// nenhum: sai do endereço assim que é lido, nunca vai para a query e nunca para o `localStorage`. Se a pessoa
// ainda precisa entrar, ele espera o login no `sessionStorage` desta aba e sai de lá ao ser lido.
import { useEffect, useState } from "react";

import { ApiError, api, type InvitePreview } from "../api";
import { navigate } from "../nav";
import { loginPath, rememberWorkspace, useSession } from "../session";
import { Button, Skeleton } from "../ui/components";
import { Loading } from "../ui/Loading";
import { INVITE_PATH, PENDING_INVITE_KEY, ROLE_LABEL, appPath, inviteToken, validSlug } from "../workspace";
import { FootLink, SIGN_OUT, Standalone } from "./Standalone";

const takePending = (): string | null => {
  try {
    const saved = sessionStorage.getItem(PENDING_INVITE_KEY);
    sessionStorage.removeItem(PENDING_INVITE_KEY);
    return inviteToken(saved ?? "");
  } catch {
    return null;
  }
};

// O convite em mãos, só na memória desta página: sai daqui quando é usado ou recusado.
let held: string | null = null;

/** Lê o token uma vez e limpa o endereço: recarregar, voltar ou copiar a barra não o leva junto. */
const takeToken = (): string | null => {
  const fromHash = inviteToken(location.hash);
  if (location.hash) history.replaceState(null, "", location.pathname);
  const found = fromHash ?? takePending();
  if (found) held = found;
  return held;
};

export const InvitePage = () => {
  const session = useSession();
  const [token, setToken] = useState(takeToken);
  // O link aberto com esta página já na aba só muda o "#": o convite novo é lido, e o endereço, limpo.
  useEffect(() => {
    // O aviso pode chegar depois de o endereço já ter sido lido e limpo: aí não há convite novo.
    const on = () => location.hash && setToken(takeToken());
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [preview, setPreview] = useState<InvitePreview | null>(null);
  const [asking, setAsking] = useState(true);
  // O servidor não conhece este convite para esta pessoa: não há o que aceitar.
  const [gone, setGone] = useState(false);
  const signedIn = session.state === "in";

  useEffect(() => {
    if (!signedIn || !token) return;
    let alive = true;
    setAsking(true);
    setGone(false);
    setError("");
    setPreview(null);
    api
      .previewInvite(token)
      .then((p) => alive && setPreview(p))
      .catch((e: unknown) => {
        if (!alive) return;
        if (e instanceof ApiError && e.status === 404) {
          held = null;
          setGone(true);
        } else setError(`Não foi possível ler o convite. ${e instanceof ApiError ? e.message : "Tente de novo."}`);
      })
      .finally(() => alive && setAsking(false));
    return () => {
      alive = false;
    };
  }, [signedIn, token]);

  useEffect(() => {
    if (session.state !== "out") return;
    // Só há o que guardar quando há convite; sem ele, o login volta para cá e a página diz que falta o link.
    if (token) {
      try {
        sessionStorage.setItem(PENDING_INVITE_KEY, token);
      } catch {
        // Sem armazenamento, depois do login a pessoa abre o link do convite de novo.
      }
    }
    navigate(loginPath(INVITE_PATH), true);
  }, [session.state, token]);

  if (session.state === "denied") return <Standalone title="Sem acesso" lead="Este e-mail não está na lista de acesso desta instalação. Entre com o e-mail que recebeu o convite." footer={<FootLink href={SIGN_OUT}>Sair</FootLink>} />;
  if (session.state !== "in") return <Loading />;
  const email = session.me.user.email;

  const accept = async () => {
    if (busy || !token) return;
    setBusy(true);
    setError("");
    try {
      const joined = await api.acceptInvite(token);
      held = null;
      if (!validSlug(joined.slug)) return navigate("/");
      rememberWorkspace(joined.slug);
      navigate(appPath(joined.slug));
    } catch (e) {
      setBusy(false);
      if (e instanceof ApiError && e.status === 404) {
        held = null;
        return setGone(true);
      }
      setError(e instanceof ApiError ? e.message : "Não foi possível aceitar o convite. Tente de novo.");
    }
  };

  const footer = (
    <>
      <span className="max-w-full truncate">Você entrou como {email}.</span>
      <FootLink href={SIGN_OUT}>Sair</FootLink>
    </>
  );

  if (!token)
    return (
      <Standalone title="Convite não encontrado" lead="Este endereço não traz um convite. Abra o link inteiro que você recebeu, ou peça um novo a quem convidou." footer={footer}>
        <Button variant="outline" className="self-start" onClick={() => navigate("/")}>
          Ir para os meus desenhos
        </Button>
      </Standalone>
    );

  if (gone)
    return (
      <Standalone title="Este convite não abre" lead={`Convite inválido, vencido ou de outro e-mail. Você entrou como ${email}: confira se é o e-mail que recebeu o convite, ou peça um novo.`} footer={footer}>
        <Button variant="outline" className="self-start" onClick={() => navigate("/")}>
          Ir para os meus desenhos
        </Button>
      </Standalone>
    );

  return (
    <Standalone title="Convite para um workspace" lead="Ao aceitar, você passa a fazer parte do workspace de quem enviou o convite e vê os desenhos dele." footer={footer}>
      {error && (
        <div role="alert" className="rounded-lg bg-destructive/10 px-3 py-2 text-destructive-ink [overflow-wrap:anywhere]">
          {error}
        </div>
      )}
      {asking ? (
        <Skeleton className="h-20" />
      ) : (
        preview && (
          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5 [&_dd]:[overflow-wrap:anywhere] [&_dt]:text-muted-foreground">
            <dt>Workspace</dt>
            <dd className="font-medium">{preview.workspace}</dd>
            <dt>Quem convidou</dt>
            <dd>{preview.invitedBy || "Pessoa removida"}</dd>
            <dt>Seu papel</dt>
            <dd>{Object.hasOwn(ROLE_LABEL, preview.role) ? ROLE_LABEL[preview.role] : preview.role}</dd>
          </dl>
        )
      )}
      <div className="flex flex-wrap gap-2">
        <Button disabled={busy} onClick={() => void accept()}>
          {busy ? "Aceitando…" : "Aceitar convite"}
        </Button>
        <Button
          variant="outline"
          onClick={() => {
            held = null;
            navigate("/");
          }}
        >
          Agora não
        </Button>
      </div>
    </Standalone>
  );
};

export default InvitePage;
