// Diálogo de IA do editor, no DS: a descrição vira código do Draw (docs/dsl.md) pelo servidor e entra pelo painel de
// código; Mermaid colado entra direto, sem IA.
// Quem desenha no canvas é o `CanvasEngine`; este componente não conhece a biblioteca de desenho.
import { LoaderCircle, Sparkles, X } from "lucide-react";
import { useCallback, useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent } from "react";

import { aiNotice, aiReady, diagramFailureText, SETTINGS_URL } from "../ai";
import { ApiError, api, type AiStatus } from "../api";
import type { CanvasEngine } from "../engine";
import { Dialog, Icon, Textarea } from "../ui/components";
import { cn } from "../ui/cn";
import { IconButton, useEscape } from "./Chrome";
import { Action } from "./controls";

type Tab = "text" | "mermaid";

const TABS: { id: Tab; label: string }[] = [
  { id: "text", label: "Texto para diagrama" },
  { id: "mermaid", label: "Mermaid" },
];

const REPLACE_EDIT = "O painel Código tem uma edição que ainda não foi aplicada. Gerar com a IA a substitui. Continuar?";

/** O mesmo limite de `handleTextToDiagram` no servidor. */
const PROMPT_MIN = 3;
const PROMPT_MAX = 4000;

// O servidor responde em inglês; a interface fala português.
const API_ERRORS: Record<number, string> = {
  400: `A descrição precisa ter entre ${PROMPT_MIN} e ${PROMPT_MAX} caracteres.`,
  402: "O crédito de IA acabou antes deste pedido: nada foi gerado nem cobrado. Salve a sua chave da Claude API nas Configurações.",
  409: "Sua chave salva não abre mais. Salve-a de novo nas Configurações.",
  422: "O modelo recusou este pedido. Reescreva a descrição.",
  429: "Limite de uso da IA atingido. Tente de novo em instantes.",
  501: "A IA não está configurada neste servidor.",
  502: "A IA não respondeu. Tente de novo.",
  503: "O servidor está ocupado com outros diagramas. Tente de novo em instantes.",
};

// 0 (sem conexão), 401 e 403 já chegam em português de `api.ts`.
const requestError = (e: unknown) => {
  if (!(e instanceof ApiError)) return "Não foi possível gerar o diagrama.";
  if ([0, 401, 403].includes(e.status)) return e.message;
  const invalid = diagramFailureText(e.status, e.code, e.problems);
  if (invalid) return invalid;
  return API_ERRORS[e.status] ?? "Não foi possível gerar o diagrama.";
};

export const AiDialog = ({
  open,
  engine,
  onCode,
  hasUnappliedEdit,
  onClose,
}: {
  open: boolean;
  engine: CanvasEngine;
  /** O código do Draw que a IA escreveu: entra pelo painel de código, como o código colado. */
  onCode: (code: string) => void;
  /** O painel de código tem edição não aplicada? A IA a substituiria. */
  hasUnappliedEdit: () => boolean;
  onClose: () => void;
}) => {
  const [tab, setTab] = useState<Tab>("text");
  const [prompt, setPrompt] = useState("");
  const [mermaid, setMermaid] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const running = useRef<AbortController | null>(null);
  const fieldId = useId();
  // O saldo vem do servidor a cada abertura: outra aba ou outra geração pode tê-lo mudado.
  const [credit, setCredit] = useState<AiStatus | null>(null);
  useEffect(() => {
    if (!open) return;
    let alive = true;
    api.aiStatus().then((s) => alive && setCredit(s)).catch(() => {});
    return () => {
      alive = false;
    };
  }, [open]);
  const notice = credit ? aiNotice(credit) : null;
  const blocked = tab === "text" && !aiReady(credit);

  /** Fechar no meio do pedido desiste dele: nada entra no canvas depois. */
  const close = useCallback(() => {
    running.current?.abort();
    running.current = null;
    setBusy(false);
    setError("");
    onClose();
  }, [onClose]);
  useEscape(open, close);
  // Sair do editor no meio do pedido também desiste dele.
  useEffect(() => () => running.current?.abort(), []);

  const value = tab === "text" ? prompt : mermaid;
  const ready = tab === "text" ? value.trim().length >= PROMPT_MIN : value.trim().length > 0;

  const submit = async () => {
    if (!ready || running.current) return;
    // Antes do pedido: dizer não não custa crédito.
    if (tab === "text" && hasUnappliedEdit() && !confirm(REPLACE_EDIT)) return;
    const run = new AbortController();
    running.current = run;
    setBusy(true);
    setError("");

    let generated: string | undefined;
    let message = "";
    try {
      if (tab === "text") {
        try {
          generated = (await api.textToDiagram(prompt.trim())).dsl;
        } catch (e) {
          message = requestError(e);
        }
      } else {
        await engine.insertMermaid(mermaid, run.signal);
      }
    } catch {
      message = "Não foi possível ler o código Mermaid. Confira a sintaxe.";
    }

    if (run.signal.aborted) return;
    running.current = null;
    setBusy(false);
    if (tab === "text") api.aiStatus().then(setCredit).catch(() => {});
    if (message) return setError(message);
    if (tab === "text") setPrompt("");
    else setMermaid("");
    if (generated !== undefined) onCode(generated);
    onClose();
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    void submit();
  };

  const onKeyDown = (e: KeyboardEvent) => {
    // Os atalhos do canvas não valem enquanto se digita aqui.
    e.stopPropagation();
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      void submit();
    }
  };

  const pick = (next: Tab) => {
    setTab(next);
    setError("");
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && close()} title="Gerar diagrama" className="relative m-auto w-[min(35rem,calc(100%-2rem))]">
      <IconButton label="Fechar" onClick={close} className="absolute right-4 top-4">
        <Icon icon={X} />
      </IconButton>
      <form className="flex flex-col gap-4" onSubmit={onSubmit} onKeyDown={onKeyDown}>
        <div role="tablist" aria-label="Origem do diagrama" className="flex w-fit gap-0.5 rounded-4xl bg-muted p-0.5">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={tab === t.id}
              disabled={busy}
              onClick={() => pick(t.id)}
              className={cn(
                "h-8 rounded-4xl px-3 text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50",
                tab === t.id ? "bg-background text-foreground shadow-sm" : "text-muted-foreground",
              )}
            >
              {t.label}
            </button>
          ))}
        </div>

        <Textarea
          id={fieldId}
          autoFocus
          rows={6}
          readOnly={busy}
          spellCheck={tab === "text"}
          maxLength={tab === "text" ? PROMPT_MAX : undefined}
          className={cn(tab === "mermaid" && "font-mono text-xs")}
          aria-label={tab === "text" ? "Descrição do diagrama" : "Código Mermaid"}
          aria-invalid={!!error}
          aria-describedby={`${fieldId}-hint`}
          placeholder={
            tab === "text"
              ? "Descreva o diagrama. Ex.: fluxo de login com oauth2-proxy, nginx e o app Go"
              : "flowchart LR\n  navegador --> nginx --> app"
          }
          value={value}
          onChange={(e) => (tab === "text" ? setPrompt : setMermaid)(e.target.value)}
        />
        <p id={`${fieldId}-hint`} role="status" className={cn("text-xs", tab === "text" && notice && (notice.kind === "empty" || notice.kind === "off") ? "text-destructive" : "text-muted-foreground")}>
          {tab === "text" ? (notice?.text ?? "Conferindo o seu crédito de IA…") : "Mermaid é desenhado no navegador, sem IA."}
          {tab === "text" && credit?.ownKeyAvailable && (
            <>
              {" "}
              <a href={SETTINGS_URL} target="_blank" rel="noopener" className="font-medium text-foreground underline underline-offset-2">
                Abrir Configurações
              </a>
            </>
          )}
        </p>

        {error && (
          <div role="alert" className="rounded-xl bg-destructive/10 px-3 py-2 text-sm text-destructive">
            {error}
          </div>
        )}
        <span role="status" className="sr-only">
          {busy ? "Gerando o diagrama…" : ""}
        </span>

        <div className="flex justify-end gap-2">
          <Action size="default" onClick={close}>
            Cancelar
          </Action>
          <Action type="submit" variant="primary" size="default" disabled={!ready || busy || blocked}>
            <span className="inline-flex items-center gap-1.5">
              <Icon icon={busy ? LoaderCircle : Sparkles} className={cn(busy && "animate-spin")} />
              {busy ? "Gerando…" : "Inserir no canvas"}
            </span>
          </Action>
        </div>
      </form>
    </Dialog>
  );
};
