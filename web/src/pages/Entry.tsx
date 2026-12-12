import { Suspense, lazy } from "react";

import { useSession } from "../session";
import { Home } from "./Home";
import { Login } from "./Login";

// The workspace is loaded only with a session: its stylesheet (styles.css) is global and
// unlayered, so it must not reach the public home, which renders inside the Kubo layers.
const Dashboard = lazy(() => import("./Dashboard").then((module) => ({ default: module.Dashboard })));

/**
 * "/" for everyone: the workspace when there is a session, the public home when there
 * is none, and the sign-in card with the access notice when the proxy refuses the
 * e-mail (403).
 */
export const Entry = () => {
  const session = useSession();
  if (session.state === "loading") return <div className="center-screen muted">Carregando…</div>;
  if (session.state === "in")
    return (
      <Suspense fallback={<div className="center-screen muted">Carregando…</div>}>
        <Dashboard />
      </Suspense>
    );
  if (session.state === "denied") return <Login denied />;
  return <Home />;
};

export default Entry;
