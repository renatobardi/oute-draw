import { useCallback, useEffect, useRef, useState } from "react";

import { ApiError, api, type Me } from "./api";
import { askAcceptance } from "./legal";
import { LAST_WORKSPACE_KEY, validSlug } from "./workspace.ts";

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

/**
 * A sessão e um jeito de conferi-la de novo (a pessoa entrou num workspace, saiu ou foi removida).
 * Conferir de novo não volta a "loading": a tela fica como está até a resposta chegar.
 */
export function useAccount(): [Session, () => Promise<Me | null>] {
  const [session, setSession] = useState<Session>({ state: "loading" });
  const alive = useRef(true);
  const reload = useCallback(
    () =>
      api.me().then(
        (me) => {
          if (alive.current) setSession({ state: "in", me });
          // Publicados, ou mudados, com o app aberto: a tela do aceite vem por cima.
          if (me.legal && !me.legal.accepted) askAcceptance();
          return me;
        },
        (e: unknown) => {
          if (alive.current) setSession({ state: e instanceof ApiError && e.status === 403 ? "denied" : "out" });
          return null;
        },
      ),
    [],
  );
  useEffect(() => {
    alive.current = true;
    void reload();
    return () => {
      alive.current = false;
    };
  }, [reload]);
  return [session, reload];
}

/** O último workspace aberto neste navegador. É só um palpite para "/": quem decide é a lista de `/api/me`. */
export function lastWorkspace(): string | null {
  try {
    const slug = localStorage.getItem(LAST_WORKSPACE_KEY);
    return validSlug(slug) ? slug : null;
  } catch {
    return null;
  }
}

export function rememberWorkspace(slug: string | null): void {
  try {
    if (validSlug(slug)) localStorage.setItem(LAST_WORKSPACE_KEY, slug);
    else localStorage.removeItem(LAST_WORKSPACE_KEY);
  } catch {
    // Sem armazenamento, "/" abre o primeiro workspace da lista.
  }
}

/** O endereço do login que volta para `path` depois de entrar. */
export const loginPath = (path: string) => `/login?rd=${encodeURIComponent(safeNext(path))}`;

/** A post-login destination: only a path inside this app, never another site. */
export function safeNext(raw: string | null): string {
  // "/\host" is read by browsers as "//host": a backslash anywhere is refused too.
  if (!raw || !raw.startsWith("/") || raw.startsWith("//") || raw.includes("\\")) return "/";
  return raw;
}
