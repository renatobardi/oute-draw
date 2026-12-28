// Diálogo de IA do editor, no DS: a descrição vira código do Draw (docs/dsl.md) pelo servidor e entra pelo painel de
// código; Mermaid colado entra direto, sem IA.
// Quem desenha no canvas é o `CanvasEngine`; este componente não conhece a biblioteca de desenho.
import { LoaderCircle, Paperclip, Sparkles, X } from "lucide-react";
import { useCallback, useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent } from "react";

import {
  AI_DATA_NOTICE,
  aiNotice,
  aiReady,
  ATTACH_ACCEPT,
  attachmentFailureText,
  attachmentProblem,
  diagramFailureText,
  editFailureText,
  editIsStale,
  fileSize,
  previewLines,
  previewSummary,
  SETTINGS_URL,
} from "../ai";
import { ApiError, api, type AiStatus, type EditDiagram } from "../api";
import { codeFromScene } from "../dsl";
import type { CanvasEngine } from "../engine";
import { Dialog, Icon, Segmented, SegmentedItem, Textarea } from "../ui/components";
import { cn } from "../ui/cn";
import { useAsk } from "../ui/dialogs";
import { IconButton, useEscape } from "./Chrome";
import { Action } from "./controls";

type Tab = "text" | "mermaid" | "edit";

const TABS: { id: Tab; label: string }[] = [
  { id: "text", label: "Texto para diagrama" },
  { id: "mermaid", label: "Mermaid" },
  { id: "edit", label: "Editar o desenho" },
];

const REPLACE_TITLE = "Substituir a edição do painel Código?";
const REPLACE_EDIT_APPLY = "O painel Código tem uma edição que ainda não foi aplicada. Aplicar a edição da IA a substitui.";
const REPLACE_EDIT = "O painel Código tem uma edição que ainda não foi aplicada. Gerar com a IA a substitui.";
const replaceAsk = (description: string) => ({ title: REPLACE_TITLE, description, confirm: "Continuar", tone: "primary" as const });

/** O mesmo limite de `handleTextToDiagram` no servidor. */
export const PROMPT_MIN = 3;
export const PROMPT_MAX = 4000;

// O servidor responde em inglês; a interface fala português.
const API_ERRORS: Record<number, string> = {
  400: `A descrição precisa ter entre ${PROMPT_MIN} e ${PROMPT_MAX} caracteres.`,
  402: "O crédito de IA do workspace acabou antes deste pedido: nada foi gerado nem cobrado. Salve uma chave de IA sua nas Configurações.",
  409: "Sua chave salva não abre mais. Salve-a de novo nas Configurações.",
  422: "O modelo recusou este pedido. Reescreva a descrição.",
  429: "Limite de uso da IA atingido. Tente de novo em instantes.",
  501: "A IA não está configurada neste servidor.",
  502: "A IA não respondeu. Tente de novo.",
  503: "O servidor está ocupado com outros diagramas. Tente de novo em instantes.",
};

// 0 (sem conexão), 401 e 403 já chegam em português de `api.ts`.
export const requestError = (e: unknown) => {
  if (!(e instanceof ApiError)) return "Não foi possível gerar o diagrama.";
  const attachment = attachmentFailureText(e.status, e.code);
  if (attachment) return attachment;
  if (e.status === 400 && e.problems?.length) return `O código do desenho não pôde ser lido: ${e.problems.slice(0, 3).join(" · ")}`;
  if ([0, 401, 403].includes(e.status)) return e.message;
  // Os dois têm frase própria em `apiMessages.ts`: a do status diria "tente de novo em instantes", ou nada do motivo.
  if (e.code === "ai_daily_limit" || e.code === "ai_input_too_large") return e.message;
  if (e.status === 409 && e.code === "no_model") return "Falta escolher o modelo da sua chave de IA. Escolha um em Configurações.";
  const invalid = diagramFailureText(e.status, e.code, e.problems) ?? editFailureText(e.status, e.code, e.problems);
  if (invalid) return invalid;
  return API_ERRORS[e.status] ?? "Não foi possível gerar o diagrama.";
};

export const AiDialog = ({
  open,
  engine,
  onCode,
  onEdit,
  hasUnappliedEdit,
  onClose,
}: {
  open: boolean;
  engine: CanvasEngine;
  /** O código do Draw que a IA escreveu: entra pelo painel de código, como o código colado. */
  onCode: (code: string) => void;
  /** A edição que a pessoa aprovou na prévia: o código novo do desenho, que entra pelo painel de código, num passo do histórico. */
  onEdit: (code: string) => void;
  /** O painel de código tem edição não aplicada? A IA a substituiria. */
  hasUnappliedEdit: () => boolean;
  onClose: () => void;
}) => {
  const [tab, setTab] = useState<Tab>("text");
  const [prompt, setPrompt] = useState("");
  const [mermaid, setMermaid] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const ask = useAsk();
  const [instruction, setInstruction] = useState("");
  /** A edição proposta e o código do desenho para o qual ela foi pedida. */
  const [proposal, setProposal] = useState<{ asked: string; edit: EditDiagram } | null>(null);
  /** Foto, print ou PDF para a IA ler (#149): só na aba de texto. Fica na memória; o servidor não o guarda. */
  const [file, setFile] = useState<File | null>(null);
  const fileInput = useRef<HTMLInputElement | null>(null);
  const running = useRef<AbortController | null>(null);
  const fieldId = useId();
  // A prévia toma o lugar do campo que tinha o foco: sem recebê-lo, ele cai no `body` e, no WebKit, o Shift+Tab não volta à janela (#534).
  const previewArea = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (proposal) previewArea.current?.focus();
  }, [proposal]);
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
  const blocked = tab !== "mermaid" && !aiReady(credit);
  // O código do desenho aberto: a edição só existe para quem tem um diagrama feito por código.
  const drawing = open ? codeFromScene(engine.elements()) : null;

  /** Fechar no meio do pedido desiste dele: nada entra no canvas depois. */
  const close = useCallback(() => {
    running.current?.abort();
    running.current = null;
    setBusy(false);
    setError("");
    setProposal(null);
    setFile(null);
    onClose();
  }, [onClose]);
  useEscape(open, close);
  // Sair do editor no meio do pedido também desiste dele.
  useEffect(() => () => running.current?.abort(), []);

  const value = tab === "text" ? prompt : tab === "edit" ? instruction : mermaid;
  // Com um arquivo, a descrição é só uma dica e pode ficar vazia.
  const attached = tab === "text" && file !== null;
  const ready = attached || (tab === "mermaid" ? value.trim().length > 0 : value.trim().length >= PROMPT_MIN && (tab !== "edit" || drawing !== null));
  const visionOn = credit?.visionEnabled === true;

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

  /** Pede as operações à IA. O que volta é só uma prévia: o desenho só muda em "Aplicar". */
  const propose = async () => {
    if (!ready || running.current || drawing === null) return;
    const run = new AbortController();
    running.current = run;
    setBusy(true);
    setError("");
    let message = "";
    let edit: EditDiagram | undefined;
    try {
      edit = await api.editDiagram(drawing, instruction.trim());
    } catch (e) {
      message = requestError(e);
    }
    if (run.signal.aborted) return;
    running.current = null;
    setBusy(false);
    api.aiStatus().then(setCredit).catch(() => {});
    if (message) return setError(message);
    if (edit) setProposal({ asked: drawing, edit });
  };

  const apply = async () => {
    if (!proposal) return;
    // Quem colabora, ou a própria pessoa, pode ter mexido no desenho enquanto a IA respondia.
    if (editIsStale(proposal.asked, codeFromScene(engine.elements()))) {
      setProposal(null);
      return setError("O desenho mudou enquanto a IA respondia. Nada foi aplicado: peça de novo.");
    }
    if (hasUnappliedEdit() && !(await ask.confirm(replaceAsk(REPLACE_EDIT_APPLY)))) return;
    const code = proposal.edit.dsl;
    setProposal(null);
    setInstruction("");
    setError("");
    onEdit(code);
    onClose();
  };

  const submit = async () => {
    if (tab === "edit") return propose();
    if (!ready || running.current) return;
    // Antes do pedido: dizer não não custa crédito.
    if (tab === "text" && hasUnappliedEdit() && !(await ask.confirm(replaceAsk(REPLACE_EDIT)))) return;
    const run = new AbortController();
    running.current = run;
    setBusy(true);
    setError("");

    let generated: string | undefined;
    let message = "";
    try {
      if (tab === "text") {
        try {
          generated = (file ? await api.imageToDiagram(file, prompt.trim()) : await api.textToDiagram(prompt.trim())).dsl;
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
    if (tab === "text") {
      setPrompt("");
      dropFile();
    } else setMermaid("");
    if (generated !== undefined) onCode(generated);
    onClose();
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (proposal) return;
    void submit();
  };

  const onKeyDown = (e: KeyboardEvent) => {
    // Sem `stopPropagation`: o `Dialog` precisa do Tab para girar o foco dentro dele, e já segura as teclas para o canvas (#534).
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && !proposal) {
      e.preventDefault();
      void submit();
    }
  };

  const pick = (next: Tab) => {
    setTab(next);
    setError("");
    setProposal(null);
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && close()} title="Gerar diagrama" className="relative m-auto w-[min(35rem,calc(100%-2rem))]">
      {ask.element}
      <form className="flex flex-col gap-4" onSubmit={onSubmit} onKeyDown={onKeyDown}>
        <Segmented role="tablist" aria-label="Origem do diagrama" className="w-fit">
          {TABS.map((t) => (
            <SegmentedItem key={t.id} role="tab" selected={tab === t.id} aria-selected={tab === t.id} disabled={busy} onClick={() => pick(t.id)}>
              {t.label}
            </SegmentedItem>
          ))}
        </Segmented>

        {proposal ? (
          <section ref={previewArea} tabIndex={-1} aria-label="Prévia da edição" className="flex flex-col gap-2 outline-none">
            <p role="status" className="text-sm font-medium">
              A IA propõe: {previewSummary(proposal.edit.preview)}.
            </p>
            <ul className="flex max-h-64 flex-col gap-1 overflow-y-auto rounded-xl bg-muted px-3 py-2 text-sm">
              {previewLines(proposal.edit.preview).map((l) => (
                <li key={`${l.sign}${l.text}`} className="flex gap-2">
                  <span aria-hidden className={cn("w-3 shrink-0 font-mono", l.sign === "-" && "text-destructive")}>
                    {l.sign}
                  </span>
                  <span className="sr-only">{l.sign === "+" ? "Entra: " : l.sign === "~" ? "Muda: " : "Sai: "}</span>
                  <span className={cn("min-w-0 break-words", l.sign === "-" && "line-through")}>{l.text}</span>
                </li>
              ))}
            </ul>
            <p className="text-xs text-muted-foreground">
              Nada mudou ainda. Aplicar é um passo só: Ctrl+Z volta ao desenho de antes. O que você fez à mão, fora do código, não muda.
            </p>
          </section>
        ) : (
          <>
            <Textarea
              id={fieldId}
              autoFocus
              rows={6}
              readOnly={busy}
              spellCheck={tab !== "mermaid"}
              maxLength={tab !== "mermaid" ? PROMPT_MAX : undefined}
              className={cn(tab === "mermaid" && "font-mono text-xs")}
              aria-label={tab === "text" ? (file ? "Dica sobre o arquivo (opcional)" : "Descrição do diagrama") : tab === "edit" ? "O que mudar no desenho" : "Código Mermaid"}
              aria-invalid={!!error}
              aria-describedby={`${fieldId}-hint`}
              placeholder={
                tab === "text"
                  ? file
                    ? "Opcional: diga o que o arquivo mostra ou o que quer destacar"
                    : "Descreva o diagrama. Ex.: fluxo de login com oauth2-proxy, nginx e o app Go"
                  : tab === "edit"
                    ? "O que mudar. Ex.: agrupe os serviços, ou adicione um cache entre a API e o banco"
                    : "flowchart LR\n  navegador --> nginx --> app"
              }
              value={value}
              onChange={(e) => (tab === "text" ? setPrompt : tab === "edit" ? setInstruction : setMermaid)(e.target.value)}
            />
            {tab === "text" && (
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
                      Anexar foto, print ou PDF
                    </span>
                  </Action>
                )}
                <span className="text-xs text-muted-foreground">PNG, JPEG ou WebP até 5 MB; PDF até 10 MB e 10 páginas. O arquivo não é guardado.</span>
              </div>
            )}
            <p
              id={`${fieldId}-hint`}
              role="status"
              className={cn("text-xs", tab !== "mermaid" && notice && (notice.kind === "empty" || notice.kind === "off") ? "text-destructive" : "text-muted-foreground")}
            >
              {tab === "mermaid"
                ? "Mermaid é desenhado no navegador, sem IA."
                : tab === "edit" && drawing === null
                  ? "Este desenho não tem diagrama feito por código. Gere um primeiro, ou escreva-o no painel Código."
                  : (notice?.text ?? "Conferindo o crédito de IA…")}
              {tab === "edit" && drawing !== null && " A IA recebe o código do diagrama; o que foi feito à mão, fora do código, não vai e não muda. Você vê a prévia antes de aplicar."}
              {tab !== "mermaid" && ` ${AI_DATA_NOTICE}`}
              {tab === "text" && credit && !visionOn && " Ler foto e PDF não está configurado neste servidor."}
              {tab !== "mermaid" && credit?.ownKeyAvailable && (
                <>
                  {" "}
                  <a href={SETTINGS_URL} target="_blank" rel="noopener" className="font-medium text-foreground underline underline-offset-2">
                    Abrir Configurações
                  </a>
                </>
              )}
            </p>
          </>
        )}

        {error && (
          <div role="alert" className="rounded-xl bg-destructive/10 px-3 py-2 text-sm text-destructive-ink">
            {error}
          </div>
        )}
        <span role="status" className="sr-only">
          {busy ? (tab === "edit" ? "Pedindo a edição à IA…" : "Gerando o diagrama…") : ""}
        </span>

        <div className="flex justify-end gap-2">
          {proposal ? (
            <>
              <Action size="default" onClick={() => setProposal(null)}>
                Descartar
              </Action>
              <Action variant="primary" size="default" onClick={apply}>
                Aplicar
              </Action>
            </>
          ) : (
            <>
              <Action size="default" onClick={close}>
                Cancelar
              </Action>
              <Action type="submit" variant="primary" size="default" disabled={!ready || busy || blocked}>
                <span className="inline-flex items-center gap-1.5">
                  <Icon icon={busy ? LoaderCircle : Sparkles} className={cn(busy && "animate-spin")} />
                  {tab === "edit" ? (busy ? "Pedindo…" : "Pedir a edição") : busy ? "Gerando…" : "Inserir no desenho"}
                </span>
              </Action>
            </>
          )}
        </div>
      </form>
    </Dialog>
  );
};
