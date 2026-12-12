import "../styles.css";
import { useSession } from "../session";
import { Dashboard } from "./Dashboard";
import { Home } from "./Home";
import { Login } from "./Login";

/**
 * "/" for everyone: the workspace when there is a session, the public home when there
 * is none, and the sign-in card with the access notice when the proxy refuses the
 * e-mail (403).
 */
export const Entry = () => {
  const session = useSession();
  if (session.state === "loading") return <div className="center-screen muted">Carregando…</div>;
  if (session.state === "in") return <Dashboard />;
  if (session.state === "denied") return <Login denied />;
  return <Home />;
};

export default Entry;
