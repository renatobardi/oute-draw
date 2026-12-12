import { useEffect, useState } from "react";

import { ApiError, api, type Me } from "./api";

/**
 * Who is at the door. The proxy answers /api/me with 401 when there is no session
 * (the request asks for JSON) and with 403 when the e-mail is not on the access
 * list. Anything else that fails is treated as "no session", so the public pages
 * still render while the API is down.
 */
export type Session =
  | { state: "loading" }
  | { state: "in"; me: Me }
  | { state: "out" }
  | { state: "denied" };

export function useSession(): Session {
  const [session, setSession] = useState<Session>({ state: "loading" });
  useEffect(() => {
    let alive = true;
    api
      .me()
      .then((me) => alive && setSession({ state: "in", me }))
      .catch((e: unknown) => {
        if (!alive) return;
        setSession({ state: e instanceof ApiError && e.status === 403 ? "denied" : "out" });
      });
    return () => {
      alive = false;
    };
  }, []);
  return session;
}

/** A post-login destination: only a path inside this app, never another site. */
export function safeNext(raw: string | null): string {
  // "/\host" is read by browsers as "//host": a backslash anywhere is refused too.
  if (!raw || !raw.startsWith("/") || raw.startsWith("//") || raw.includes("\\")) return "/";
  return raw;
}
