// Os termos e a política de privacidade no navegador (docs/privacidade-e-termos.md). Sem configuração no
// servidor, nada disto aparece. Sem imports: o teste roda isto direto no Node.

/** O que `/api/me` diz do aceite; `null` quando não há documentos publicados. */
export interface Legal {
  /** A data da versão, "2026-12-23". */
  version: string;
  accepted: boolean;
}

const VERSION = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Lê `legal` de `/api/me` sem confiar no formato. Na dúvida é `null`: a tela segue, e quem recusa o que
 * ainda não foi aceito é o servidor.
 */
export const readLegal = (raw: unknown): Legal | null => {
  if (!raw || typeof raw !== "object") return null;
  const { version, accepted } = raw as Record<string, unknown>;
  return typeof version === "string" && VERSION.test(version) ? { version, accepted: accepted === true } : null;
};

/** A versão publicada, que o servidor escreve na própria página: as telas sem login a leem sem ir à API. */
export const publishedVersion = (): string => {
  const mark = document.querySelector('meta[name="draw-legal"]')?.getAttribute("content") ?? "";
  return VERSION.test(mark) ? mark : "";
};

/** "2026-12-23" → "23/12/2026", sem passar por fuso horário. */
export const versionLabel = (version: string): string => version.split("-").reverse().join("/");

/** O código da recusa do servidor a quem ainda não aceitou a versão atual (internal/server/legal.go). */
export const NEEDS_ACCEPTANCE = "legal_acceptance_required";

/** Avisa a página de que o servidor passou a pedir o aceite, com o app já aberto. */
const EVENT = "draw:aceite";
export const askAcceptance = () => void globalThis.window?.dispatchEvent(new Event(EVENT));
export const onAskAcceptance = (run: () => void) => {
  window.addEventListener(EVENT, run);
  return () => window.removeEventListener(EVENT, run);
};
