import { useEffect, useState } from "react";
import { Moon, Sun } from "lucide-react";

import "../styles.css";
import { useSession, safeNext } from "../session";
import { navigate } from "../nav";
import { Icon, Logo } from "../ui/components";
import { getPreferredTheme, setTheme, type Theme } from "../ui/theme";

/** The sign-in card (mockup/Login.dc.html). Signed-in users are sent on to where they were going. */
export function Login({ denied = false }: { denied?: boolean }) {
  const session = useSession();
  const next = safeNext(new URLSearchParams(location.search).get("rd"));
  const [theme, updateTheme] = useState<Theme>(getPreferredTheme);
  useEffect(() => setTheme(theme), [theme]);
  useEffect(() => {
    if (session.state === "in") navigate(next);
  }, [session.state, next]);
  const dark = theme === "dark";
  const refused = denied || session.state === "denied";

  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-4 bg-background p-6 font-sans text-foreground">
      <div className="w-full max-w-96 rounded-2xl bg-card p-6 shadow-[0_0_0_1px_color-mix(in_oklab,var(--foreground)_10%,transparent)]">
        <div className="mb-5 flex items-center gap-2.5">
          <Logo className="gap-2.5" />
          <div className="flex-1" />
          <button type="button" aria-label="Alternar tema" onClick={() => updateTheme(dark ? "light" : "dark")} className="flex size-8 items-center justify-center rounded-4xl hover:bg-accent">
            <Icon icon={dark ? Sun : Moon} />
          </button>
        </div>
        <h1 className="text-xl font-semibold tracking-[-0.025em]">Entrar</h1>
        <p className="mt-1 text-muted-foreground">Use a sua conta Google autorizada.</p>
        {refused && (
          <div role="alert" className="mt-4 rounded-lg bg-destructive/10 px-3 py-2 text-destructive">
            Este e-mail não está na lista de acesso. Peça a um admin para incluí-lo.
          </div>
        )}
        <div className="mt-4">
          <a href={`/oauth2/start?rd=${encodeURIComponent(next)}`} className="no-underline flex h-9 w-full items-center justify-center gap-2 rounded-4xl bg-primary font-medium text-primary-foreground hover:opacity-80 active:translate-y-px">
            <GoogleMark />
            <span>Entrar com Google</span>
          </a>
        </div>
        <p className="mt-4 text-xs text-muted-foreground">
          O papel (admin, editor ou leitor) é definido no primeiro acesso. Recebeu um link compartilhado? Ele abre sem login.
        </p>
      </div>
      <a href="/" className="text-xs text-muted-foreground underline-offset-2 hover:underline">
        Voltar para o início
      </a>
    </main>
  );
}

function GoogleMark() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M21.6 12.2c0-.7-.1-1.4-.2-2H12v3.8h5.4a4.6 4.6 0 0 1-2 3v2.5h3.2c1.9-1.7 3-4.3 3-7.3z" fill="currentColor" />
      <path d="M12 22c2.7 0 5-.9 6.6-2.4l-3.2-2.5c-.9.6-2 1-3.4 1-2.6 0-4.8-1.8-5.6-4.1H3.1v2.6A10 10 0 0 0 12 22z" fill="currentColor" opacity="0.8" />
      <path d="M6.4 14c-.2-.6-.3-1.3-.3-2s.1-1.4.3-2V7.4H3.1a10 10 0 0 0 0 9.2z" fill="currentColor" opacity="0.6" />
      <path d="M12 6c1.5 0 2.8.5 3.8 1.5l2.9-2.9A10 10 0 0 0 3.1 7.4L6.4 10c.8-2.3 3-4 5.6-4z" fill="currentColor" opacity="0.9" />
    </svg>
  );
}

export default Login;
