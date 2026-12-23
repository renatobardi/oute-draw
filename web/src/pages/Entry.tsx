import { useEffect } from "react";

import { navigate } from "../nav";
import { lastWorkspace, useSession } from "../session";
import { NEW_WORKSPACE_PATH, appPath, pickWorkspace } from "../workspace";
import { Home } from "./Home";
import { Login } from "./Login";
import { Loading } from "../ui/Loading";

/**
 * "/" for everyone: with a session, the last workspace used (or the first one, or the page that creates
 * one when the person has none); the public home when there is no session; and the sign-in card with the
 * access notice when the proxy refuses the e-mail (403).
 */
export const Entry = () => {
  const session = useSession();
  useEffect(() => {
    if (session.state !== "in") return;
    const workspace = pickWorkspace(session.me.workspaces, lastWorkspace());
    navigate(workspace ? appPath(workspace.slug) : NEW_WORKSPACE_PATH, true);
  }, [session]);
  if (session.state === "loading" || session.state === "in") return <Loading />;
  if (session.state === "denied") return <Login denied />;
  return <Home />;
};

export default Entry;
