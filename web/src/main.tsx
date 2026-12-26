import { StrictMode, Suspense, lazy, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";

import "./ui/theme.css";
import { Loading } from "./ui/Loading";
import { LegalGate } from "./pages/LegalGate";

import { parseRoute } from "./workspace";

// The editor is by far the largest chunk; the dashboard must not wait for it (both load inside WorkspaceRoute).
const SharePage = lazy(() => import("./pages/SharePage"));
// Catálogo interno de componentes: só no `npm run dev`, fora do build de produção.
const ComponentGallery = import.meta.env.DEV ? lazy(() => import("./ui/ComponentGallery").then((module) => ({ default: module.ComponentGallery }))) : null;
// As telas de um workspace (`/w/<slug>/…`) e os endereços de antes dos workspaces, que levam a elas.
const WorkspaceRoute = lazy(() => import("./pages/WorkspaceRoute").then((module) => ({ default: module.WorkspaceRoute })));
const LegacyRoute = lazy(() => import("./pages/WorkspaceRoute").then((module) => ({ default: module.LegacyRoute })));
const NotFound = lazy(() => import("./pages/WorkspaceRoute").then((module) => ({ default: module.NotFound })));
const NewWorkspace = lazy(() => import("./pages/NewWorkspace"));
const Admin = lazy(() => import("./pages/Admin"));
const InvitePage = lazy(() => import("./pages/InvitePage"));
const AuthorizePage = lazy(() => import("./pages/AuthorizePage"));
// "/" decides between the public home and the workspace; "/login" is the sign-in card.
const Entry = lazy(() => import("./pages/Entry"));
const Login = lazy(() => import("./pages/Login"));

// As telas que pedem login: nelas o aceite dos termos vem antes (LegalGate).
const SIGNED_IN = new Set(["workspace", "legacy", "newWorkspace", "invite", "admin", "authorize"]);

// O endereço inteiro: `?view=` também escolhe a tela.
const useLocation = () => {
  const read = () => location.pathname + location.search;
  const [at, setAt] = useState(read);
  useEffect(() => {
    const on = () => setAt(read());
    window.addEventListener("popstate", on);
    return () => window.removeEventListener("popstate", on);
  }, []);
  return at;
};

const App = () => {
  useLocation();
  const route = parseRoute(location.pathname, location.search);
  return (
    <LegalGate active={SIGNED_IN.has(route.kind)}>
      <Suspense fallback={<Loading />}>
        {route.kind === "components" && ComponentGallery ? (
          <ComponentGallery />
        ) : route.kind === "workspace" ? (
          <WorkspaceRoute slug={route.slug} page={route.page} />
        ) : route.kind === "legacy" ? (
          <LegacyRoute page={route.page} />
        ) : route.kind === "share" ? (
          <SharePage key={route.token} token={route.token} />
        ) : route.kind === "login" ? (
          <Login />
        ) : route.kind === "newWorkspace" ? (
          <NewWorkspace />
        ) : route.kind === "admin" ? (
          <Admin />
        ) : route.kind === "invite" ? (
          <InvitePage />
        ) : route.kind === "authorize" ? (
          <AuthorizePage />
        ) : route.kind === "notFound" ? (
          <NotFound title="Endereço não encontrado" lead="Este endereço não existe no Draw. Confira o link, ou volte aos seus desenhos." />
        ) : (
          <Entry />
        )}
      </Suspense>
    </LegalGate>
  );
};

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
