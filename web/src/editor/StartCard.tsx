// Cartão "Comece seu desenho" (#211): aparece no canvas vazio de quem edita, com a mesma IA do diálogo "Gerar diagrama"
// (descrição, ou foto, print ou PDF, pela rota e pelos limites da #149). O código da resposta sai por `onCode`, como no diálogo.
import { Code, LayoutTemplate, LoaderCircle, Paperclip, Sparkles, X, type LucideIcon } from "lucide-react";
import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";

import { AI_DATA_NOTICE, aiNotice, aiReady, ATTACH_ACCEPT, attachmentProblem, fileSize } from "../ai";
import { api, type AiStatus } from "../api";
import { Gallery } from "../gallery/Gallery";
import { MODELS, type Model } from "../models/index.ts";
import { cn } from "../ui/cn";
import { Icon, Sakura, Textarea } from "../ui/components";
import { PROMPT_MAX, PROMPT_MIN, requestError } from "./AiDialog";
import { IconButton } from "./Chrome";
import { Action } from "./controls";

type Mode = "model" | "ai";

/** "Os mais usados" (#418): sem dado de uso, é uma lista fixa, os seis modelos de sempre. O resto está em "Ver todos". */
export const FEATURED_IDS = ["architecture", "flow", "sequence", "data-model", "roadmap", "retro"] as const;

const Entry = ({ icon, title, hint, active, onClick }: { icon: LucideIcon; title: string; hint: string; active: boolean; onClick: () => void }) => (
  <button
    type="button"
    aria-pressed={active}
    onClick={onClick}
    className={cn(
      "flex min-w-0 flex-col gap-1 rounded-xl p-3 text-left max-sm:p-2 outline-none ring-1 ring-foreground/10 hover:bg-muted focus-visible:ring-3 focus-visible:ring-focus-ring",
      active && "ring-2 ring-primary",
    )}
  >
    <Icon icon={icon} />
    <span className="text-sm font-medium">{title}</span>
    <span className="text-xs text-muted-foreground max-sm:hidden">{hint}</span>
  </button>
);

export const StartCard = ({
  onCode,
  onTemplate,
  onPasteCode,
  onClose,
}: {
  /** O código do Draw que a IA escreveu: entra pelo painel de código, como no diálogo. */
  onCode: (code: string) => void;
  onTemplate: (t: Model) => void;
  onPasteCode: () => void;
  onClose: () => void;
}) => {
  const [mode, setMode] = useState<Mode>("ai");
  const [prompt, setPrompt] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [credit, setCredit] = useState<AiStatus | null>(null);
  const [all, setAll] = useState(false);
  const [styleName, setStyleName] = useState("Padrão do Draw");
  const fileInput = useRef<HTMLInputElement | null>(null);
  const running = useRef<AbortController | null>(null);
  const fieldId = useId();

  useEffect(() => {
    let alive = true;
    api.aiStatus().then((s) => alive && setCredit(s)).catch(() => {});
    api.teamStyle().then((v) => alive && v.style?.name && setStyleName(v.style.name)).catch(() => {});
    return () => {
      alive = false;
      running.current?.abort();
    };
  }, []);

  const visionOn = credit?.visionEnabled === true;
  const notice = credit ? aiNotice(credit) : null;
  const ready = file !== null || prompt.trim().length >= PROMPT_MIN;

  const chooseFile = (chosen: File | undefined) => {
    if (!chosen) return;
    const problem = attachmentProblem(chosen);
    setError(problem ?? "");
    setFile(problem ? null : chosen);
  };
  const dropFile = () => {
    setFile(null);
    if (fileInput.current) fileInput.current.value = "";
  };

  const submit = async () => {
    if (!ready || busy || running.current || !aiReady(credit)) return;
    const run = new AbortController();
    running.current = run;
    setBusy(true);
    setError("");
    let generated: string | undefined;
    let message = "";
    try {
      generated = (file ? await api.imageToDiagram(file, prompt.trim()) : await api.textToDiagram(prompt.trim())).dsl;
    } catch (e) {
      message = requestError(e);
    }
    if (run.signal.aborted) return;
    running.current = null;
    setBusy(false);
    api.aiStatus().then(setCredit).catch(() => {});
    if (message) return setError(message);
    if (generated !== undefined) onCode(generated);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    // Os atalhos do canvas não valem enquanto se digita aqui.
    e.stopPropagation();
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      void submit();
    }
  };

  return (
    <section
      aria-labelledby={`${fieldId}-title`}
      onKeyDown={onKeyDown}
      className="pointer-events-auto relative flex max-h-full w-[min(37.5rem,100%)] flex-col gap-4 overflow-y-auto rounded-4xl bg-card p-6 text-center shadow-lg ring-1 ring-foreground/10 max-sm:p-4"
    >
      <IconButton label="Fechar e desenhar direto" onClick={onClose} className="absolute right-3 top-3">
        <Icon icon={X} />
      </IconButton>
      <Sakura className="mx-auto size-9" aria-hidden="true" />
      <h2 id={`${fieldId}-title`} className="text-2xl font-semibold tracking-tight">
        Comece seu desenho
      </h2>
      <p className="text-sm text-muted-foreground">Desenhe à mão ou deixe o Draw montar a primeira versão no estilo do time.</p>
      <div className="grid grid-cols-3 gap-2">
        <Entry icon={LayoutTemplate} title="Usar um modelo" hint="Arquitetura, fluxo, retro…" active={mode === "model"} onClick={() => setMode("model")} />
        <Entry icon={Sparkles} title="Descrever para a IA" hint="Texto, imagem ou PDF" active={mode === "ai"} onClick={() => setMode("ai")} />
        <Entry icon={Code} title="Colar código" hint="Linguagem do Draw ou Mermaid" active={false} onClick={onPasteCode} />
      </div>

      {mode === "model" ? (
        all ? (
          <div className="flex flex-col gap-2 text-left">
            <Gallery
              models={MODELS}
              autoFocus
              onPick={onTemplate}
              listClass="max-h-56 grid-cols-2 sm:grid-cols-3"
              renderCard={(t) => (
                <span className="block p-3 max-sm:p-2">
                  <span className="block text-sm font-medium">{t.name}</span>
                  <span className="block text-xs text-muted-foreground max-sm:hidden">{t.hint}</span>
                </span>
              )}
            />
            <Action size="default" className="self-start" onClick={() => setAll(false)}>
              Só os mais usados
            </Action>
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            <div className="grid grid-cols-3 gap-2">
              {FEATURED_IDS.map((id) => MODELS.find((m) => m.id === id)).filter((t): t is Model => t !== undefined).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => onTemplate(t)}
                  className="rounded-xl p-3 text-left outline-none ring-1 ring-foreground/10 hover:bg-muted focus-visible:ring-3 focus-visible:ring-focus-ring max-sm:p-2"
                >
                  <span className="block text-sm font-medium">{t.name}</span>
                  <span className="block text-xs text-muted-foreground max-sm:hidden">{t.hint}</span>
                </button>
              ))}
            </div>
            <Action size="default" className="self-center" onClick={() => setAll(true)}>
              Ver todos ({MODELS.length})
            </Action>
          </div>
        )
      ) : (
        <form
          className="flex flex-col gap-3 text-left"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <Textarea
            id={fieldId}
            rows={3}
            className="max-sm:h-16 max-sm:min-h-0"
            readOnly={busy}
            maxLength={PROMPT_MAX}
            aria-label={file ? "Dica sobre o arquivo (opcional)" : "Descrição do diagrama"}
            aria-invalid={!!error}
            aria-describedby={`${fieldId}-hint`}
            placeholder={file ? "Opcional: diga o que o arquivo mostra ou o que quer destacar" : "Ex.: arquitetura do login com nginx, oauth2-proxy, app Go e Postgres"}
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
          />
          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={fileInput}
              type="file"
              accept={ATTACH_ACCEPT}
              className="sr-only"
              tabIndex={-1}
              aria-label="Arquivo para a IA ler"
              onChange={(e) => chooseFile(e.target.files?.[0])}
            />
            {file ? (
              <span className="inline-flex max-w-full items-center gap-1.5 rounded-4xl bg-muted py-1 pl-3 pr-1 text-sm">
                <Icon icon={Paperclip} />
                <span className="min-w-0 truncate" title={file.name}>
                  {file.name}
                </span>
                <span className="shrink-0 text-xs text-muted-foreground">{fileSize(file.size)}</span>
                <IconButton label="Remover o anexo" onClick={dropFile} disabled={busy}>
                  <Icon icon={X} />
                </IconButton>
              </span>
            ) : (
              <Action size="default" disabled={busy || !visionOn} onClick={() => fileInput.current?.click()}>
                <span className="inline-flex items-center gap-1.5">
                  <Icon icon={Paperclip} />
                  Anexar imagem ou PDF
                </span>
              </Action>
            )}
            <span className="min-w-0 truncate text-xs text-muted-foreground">Estilo: {styleName}</span>
            <Action type="submit" variant="primary" size="default" className="ml-auto max-sm:w-full" disabled={!ready || busy || !aiReady(credit)}>
              <span className="inline-flex items-center gap-1.5">
                <Icon icon={busy ? LoaderCircle : Sparkles} className={cn(busy && "animate-spin")} />
                {busy ? "Gerando…" : "Gerar diagrama"}
              </span>
            </Action>
          </div>
          <p id={`${fieldId}-hint`} role="status" className={cn("text-xs", notice && (notice.kind === "empty" || notice.kind === "off") ? "text-destructive" : "text-muted-foreground")}>
            PNG, JPEG ou WebP até 5 MB; PDF até 10 MB e 10 páginas. O arquivo não é guardado. {notice?.text ?? "Conferindo o crédito de IA…"} {AI_DATA_NOTICE}
            {credit && !visionOn && " Ler foto e PDF não está configurado neste servidor."}
          </p>
          {error && (
            <div role="alert" className="rounded-xl bg-destructive/10 px-3 py-2 text-sm text-destructive-ink">
              {error}
            </div>
          )}
        </form>
      )}
      <p className="text-xs text-muted-foreground">Ou feche e desenhe direto: V seleciona, R retângulo, T texto.</p>
    </section>
  );
};
