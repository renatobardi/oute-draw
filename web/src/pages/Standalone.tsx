// Página de um cartão só, fora de qualquer workspace: criar workspace, aceitar convite, "não encontrado".
// É a mesma moldura do login (mockup/Login.dc.html).
import { useEffect, type ReactNode } from "react";

import { Card, Logo } from "../ui/components";
import { pageTitle } from "../ui/title";
import { LegalLinks } from "./LegalLinks";

export const Standalone = ({ title, lead, children, footer }: { title: string; lead?: ReactNode; children?: ReactNode; footer?: ReactNode }) => {
  useEffect(() => {
    document.title = pageTitle(title);
  }, [title]);
  return (
    <main className="ui-theme flex min-h-dvh flex-col items-center justify-center gap-4 bg-background p-6 font-sans text-sm leading-normal text-foreground">
      <Card className="w-full max-w-md p-6">
        <Logo className="mb-5" />
        <h1 className="text-xl font-semibold tracking-tight [overflow-wrap:anywhere]">{title}</h1>
        {lead && <p className="mt-1 text-muted-foreground [overflow-wrap:anywhere]">{lead}</p>}
        {children && <div className="mt-4 flex flex-col gap-4">{children}</div>}
      </Card>
      {footer && <div className="flex max-w-md flex-wrap items-center justify-center gap-x-3 gap-y-1 text-center text-xs text-muted-foreground">{footer}</div>}
      <LegalLinks />
    </main>
  );
};

/** Link de rodapé das páginas de um cartão só. */
export const FootLink = ({ href, onClick, children }: { href: string; onClick?: () => void; children: ReactNode }) => (
  <a
    href={href}
    className="rounded-md text-foreground underline underline-offset-2 outline-none focus-visible:ring-3 focus-visible:ring-focus-ring"
    onClick={(e) => {
      if (!onClick || e.metaKey || e.ctrlKey || e.shiftKey) return;
      e.preventDefault();
      onClick();
    }}
  >
    {children}
  </a>
);

export const SIGN_OUT = "/oauth2/sign_out?rd=%2F";
