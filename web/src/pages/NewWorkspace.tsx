// Criar workspace (`/w/new`): o nome e o endereço. Quem cria vira dono.
import { useEffect, useState, type FormEvent } from "react";

import { ApiError, api } from "../api";
import { navigate } from "../nav";
import { loginPath, rememberWorkspace, useSession } from "../session";
import { Button, Input, Label } from "../ui/components";
import { Loading } from "../ui/Loading";
import { ADMIN_PATH, NEW_WORKSPACE_PATH, appPath, slugFromName, slugProblem, validSlug } from "../workspace";
import { LeavingWorkspaces, MyData } from "./workspace/Data";
import { FootLink, SIGN_OUT, Standalone } from "./Standalone";

export const NewWorkspace = () => {
  const session = useSession();
  const [name, setName] = useState("");
  // O endereço acompanha o nome até a pessoa escrever o dela.
  const [typed, setTyped] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const slug = typed ?? slugFromName(name);
  const problem = slug ? slugProblem(slug) : "";

  useEffect(() => {
    if (session.state === "out") navigate(loginPath(NEW_WORKSPACE_PATH), true);
  }, [session.state]);

  if (session.state !== "in") return session.state === "denied" ? <Standalone title="Sem acesso" lead="Este e-mail não está na lista de acesso desta instalação." /> : <Loading />;
  const has = session.me.workspaces.length > 0;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || !name.trim() || !validSlug(slug)) return;
    setBusy(true);
    setError("");
    try {
      const made = await api.createWorkspace(name.trim(), slug);
      const to = validSlug(made.slug) ? made.slug : slug;
      rememberWorkspace(to);
      navigate(appPath(to));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Não foi possível criar o workspace. Tente de novo.");
      setBusy(false);
    }
  };

  return (
    <Standalone
      title="Criar workspace"
      lead={has ? "Um workspace tem os próprios desenhos, pessoas e configurações." : "Você ainda não faz parte de nenhum workspace. Crie o seu, ou peça um convite a quem já tem um."}
      footer={
        <>
          <span className="max-w-full truncate">Você entrou como {session.me.user.email}.</span>
          {has && (
            <FootLink href="/" onClick={() => navigate("/")}>
              Voltar para os desenhos
            </FootLink>
          )}
          {session.me.platformAdmin && (
            <FootLink href={ADMIN_PATH} onClick={() => navigate(ADMIN_PATH)}>
              Administrar a plataforma
            </FootLink>
          )}
          <FootLink href={SIGN_OUT}>Sair</FootLink>
        </>
      }
    >
      <form className="flex flex-col gap-4" onSubmit={(e) => void submit(e)} noValidate>
        <Label className="flex flex-col gap-2">
          Nome
          <Input autoFocus maxLength={80} placeholder="Ex.: Time de Plataforma" value={name} onChange={(e) => setName(e.target.value)} />
        </Label>
        <Label className="flex flex-col gap-2">
          Endereço
          <span className="flex items-center gap-1.5">
            <span className="shrink-0 font-normal text-muted-foreground">/w/</span>
            <Input
              className="font-mono"
              maxLength={40}
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              placeholder="time-de-plataforma"
              aria-describedby="slug-help"
              aria-invalid={!!problem}
              value={slug}
              onChange={(e) => setTyped(e.target.value.toLowerCase())}
            />
          </span>
          <span id="slug-help" className={problem ? "text-xs font-normal leading-normal text-destructive" : "text-xs font-normal leading-normal text-muted-foreground"}>
            {problem || "Faz parte do endereço de todos os desenhos. De 3 a 40 letras minúsculas, números ou hifens."}
          </span>
        </Label>
        {error && (
          <div role="alert" className="rounded-lg bg-destructive/10 px-3 py-2 text-destructive-ink [overflow-wrap:anywhere]">
            {error}
          </div>
        )}
        <Button type="submit" className="self-start" disabled={busy || !name.trim() || !validSlug(slug)}>
          {busy ? "Criando…" : "Criar workspace"}
        </Button>
      </form>
      <LeavingWorkspaces
        plain
        list={session.me.leaving}
        onKept={(kept) => {
          rememberWorkspace(kept);
          navigate(appPath(kept));
        }}
      />
      {/* Quem tem um workspace acha isto no Perfil; quem não tem, só tem esta página. */}
      {!has && <MyData plain email={session.me.user.email} />}
    </Standalone>
  );
};

export default NewWorkspace;
