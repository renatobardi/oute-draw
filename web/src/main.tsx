import { StrictMode, Suspense, lazy, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";

import "./ui/theme.css";

// The editor is by far the largest chunk; the dashboard must not wait for it.
const ScenePage = lazy(() => import("./pages/ScenePage"));
const SharePage = lazy(() => import("./pages/SharePage"));
// Catálogo interno de componentes: só no `npm run dev`, fora do build de produção.
const ComponentGallery = import.meta.env.DEV ? lazy(() => import("./ui/ComponentGallery").then((module) => ({ default: module.ComponentGallery }))) : null;
const Dashboard = lazy(() => import("./pages/Dashboard").then((module) => ({ default: module.Dashboard })));
// "/" decides between the public home and the workspace; "/login" is the sign-in card.
const Entry = lazy(() => import("./pages/Entry"));
const Login = lazy(() => import("./pages/Login"));

const usePath = () => {
  const [path, setPath] = useState(location.pathname);
  useEffect(() => {
    const on = () => setPath(location.pathname);
    window.addEventListener("popstate", on);
    return () => window.removeEventListener("popstate", on);
  }, []);
  return path;
};

const App = () => {
  const path = usePath();
  const scene = path.match(/^\/scene\/([^/]+)$/);
  const share = path.match(/^\/s\/([^/]+)$/);
  return (
    <Suspense fallback={<div className="center-screen muted">Carregando…</div>}>
      {ComponentGallery && path === "/dev/components" ? (
        <ComponentGallery />
      ) : scene ? (
        <ScenePage key={scene[1]} sceneId={scene[1]} />
      ) : share ? (
        <SharePage key={share[1]} token={share[1]} />
      ) : path === "/login" ? (
        <Login />
      ) : path === "/" ? (
        <Entry />
      ) : (
        <Dashboard />
      )}
    </Suspense>
  );
};

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
