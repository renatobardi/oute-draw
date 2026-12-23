// A porta das telas de um workspace (`/w/<slug>/…`): confere a sessão e a associação, diz às chamadas da
// API qual é o workspace e só então monta a tela. Também resolve os endereços de antes dos workspaces.
import { Suspense, lazy, useCallback, useEffect, useMemo, useState } from "react";

import { ApiError, request, type Me } from "../api";
import { navigate } from "../nav";
import { lastWorkspace, loginPath, rememberWorkspace, useAccount } from "../session";
import { Button } from "../ui/components";
import { Loading } from "../ui/Loading";
import { apiPath, appPath, legacyCandidates, legacyRole, setWorkspace, type Page } from "../workspace";
import { Standalone } from "./Standalone";

const ScenePage = lazy(() => import("./ScenePage"));
const Dashboard = lazy(() => import("./Dashboard").then((module) => ({ default: module.Dashboard })));

/** O que aparece quando o endereço não abre nada para esta pessoa. Não diz se o workspace existe. */
export const NotFound = ({ title = "Workspace não encontrado", lead = "Este endereço não existe, ou você não faz parte deste workspace." }: { title?: string; lead?: string }) => (
  <Standalone title={title} lead={lead}>
    <Button className="self-start" onClick={() => navigate("/")}>
      Ir para os meus desenhos
    </Button>
  </Standalone>
);

const here = () => location.pathname + location.search;

export const WorkspaceRoute = ({ slug, page }: { slug: string; page: Page }) => {
  const [session, reload] = useAccount();
  // O workspace que as chamadas da API já usam. Enquanto não é o do endereço, nada do workspace é montado:
  // a tela do anterior sai (e termina o que tinha aberto) antes de a do novo pedir qualquer coisa.
  const [ready, setReady] = useState<string | null>(null);
  const me = session.state === "in" ? session.me : null;
  const workspace = me?.workspaces.find((w) => w.slug === slug);
  const member = !!workspace;

  useEffect(() => {
    if (!member) return;
    setWorkspace(slug);
    rememberWorkspace(slug);
    setReady(slug);
  }, [slug, member]);
  useEffect(() => () => setWorkspace(null), []);

  useEffect(() => {
    if (session.state === "out") navigate(loginPath(here()), true);
  }, [session.state]);

  // Quem foi removido, ou mudou de papel, em outra aba: a lista é conferida de novo ao voltar para esta.
  useEffect(() => {
    const check = () => document.visibilityState === "visible" && void reload();
    window.addEventListener("focus", check);
    document.addEventListener("visibilitychange", check);
    return () => {
      window.removeEventListener("focus", check);
      document.removeEventListener("visibilitychange", check);
    };
  }, [reload]);

  // Dentro do workspace, `user.role` é o papel nele, como as telas de antes conhecem; suspenso, só se lê.
  const scoped = useMemo<Me | null>(
    () => (me && workspace ? { ...me, user: { ...me.user, role: workspace.status === "active" ? legacyRole(workspace.role) : "viewer" }, workspace } : null),
    [me, workspace],
  );
  const refresh = useCallback(() => void reload(), [reload]);

  if (session.state === "loading" || session.state === "out") return <Loading />;
  if (session.state === "denied") return <NotFound title="Sem acesso" lead="Este e-mail não está na lista de acesso desta instalação." />;
  if (!scoped) return <NotFound />;
  if (ready !== slug) return <Loading />;
  return (
    <Suspense fallback={<Loading />}>
      {/* O estado do workspace entra na `key`: suspenso ou reativado, o desenho reabre com o que passou a valer. */}
      {page.kind === "scene" ? (
        <ScenePage key={`${slug}/${page.id}/${scoped.workspace?.status}`} me={scoped} slug={slug} sceneId={page.id} onLost={refresh} />
      ) : (
        <Dashboard key={slug} me={scoped} view={page} onAccount={refresh} />
      )}
    </Suspense>
  );
};

/**
 * Um endereço de antes dos workspaces (`/scene/<id>`, `/?view=configuracoes`). As telas abrem no último
 * workspace usado. Um desenho é procurado nesse e depois nos outros da pessoa, um por um, até abrir: quem
 * não é membro recebe 404 do servidor, igual a um desenho que não existe.
 */
export const LegacyRoute = ({ page }: { page: Page }) => {
  const [session] = useAccount();
  const [missing, setMissing] = useState(false);
  const [error, setError] = useState("");
  const key = page.kind === "scene" ? page.id : page.kind;

  useEffect(() => {
    if (session.state === "out") return navigate(loginPath(here()), true);
    if (session.state !== "in") return;
    const slugs = legacyCandidates(session.me.workspaces, lastWorkspace());
    if (slugs.length === 0) return navigate("/", true);
    if (page.kind !== "scene") return navigate(appPath(slugs[0], page), true);
    let alive = true;
    void (async () => {
      for (const slug of slugs) {
        try {
          await request("GET", apiPath(slug, `/api/scenes/${page.id}`));
          if (alive) navigate(appPath(slug, page), true);
          return;
        } catch (e) {
          if (!alive) return;
          if (e instanceof ApiError && e.status === 404) continue;
          return setError(e instanceof ApiError ? e.message : "Não foi possível abrir o desenho.");
        }
      }
      if (alive) setMissing(true);
    })();
    return () => {
      alive = false;
    };
    // `key` resume a página; a sessão só muda uma vez.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session.state, key]);

  if (session.state === "denied") return <NotFound title="Sem acesso" lead="Este e-mail não está na lista de acesso desta instalação." />;
  if (error) return <NotFound title="Não foi possível abrir o desenho" lead={error} />;
  if (missing) return <NotFound title="Desenho não encontrado" lead="Este desenho não existe, ou você não faz parte do workspace dele." />;
  return <Loading />;
};
