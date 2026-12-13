import { Suspense, lazy } from "react";

import { useSession } from "../session";
import { Home } from "./Home";
import { Login } from "./Login";
import { Loading } from "../ui/Loading";

// The workspace is loaded only with a session: the public home does not download it.
const Dashboard = lazy(() => import("./Dashboard").then((module) => ({ default: module.Dashboard })));

/**
 * "/" for everyone: the workspace when there is a session, the public home when there
 * is none, and the sign-in card with the access notice when the proxy refuses the
 * e-mail (403).
 */
export const Entry = () => {
  const session = useSession();
  if (session.state === "loading") return <Loading />;
  if (session.state === "in")
    return (
      <Suspense fallback={<Loading />}>
        <Dashboard />
      </Suspense>
    );
  if (session.state === "denied") return <Login denied />;
  return <Home />;
};

export default Entry;
