// Painel "Conversar com o Draw" (#561): uma fala de cada vez, e o desenho muda ao lado. As falas são da `Conversation`; aqui
// só fica a tela. O que a IA escreve aparece como texto: nada dela vira HTML, link ou formatação.
import { LoaderCircle, Send, Undo2 } from "lucide-react";
import { useEffect, useId, useRef, useState, useSyncExternalStore, type FormEvent, type KeyboardEvent } from "react";

import { aiNotice, aiReady, CHAT_DATA_NOTICE, CHAT_MAX, plainName, SETTINGS_URL } from "../ai";
import { api, type AiStatus } from "../api";
import { Icon, Textarea } from "../ui/components";
import { cn } from "../ui/cn";
import type { ChatEntry, Conversation } from "./chat";
import { Action } from "./controls";
import { PanelBody, PanelFooter } from "./panel";

const FIRST_EXAMPLES = ["Desenhe um cliente ligado a uma API e a um banco", "Desenhe o fluxo de aprovação de um pedido"];
const NEXT_EXAMPLES = ["Ponha um cache entre a API e o banco", "Me explique o caminho do pedido"];

const Entry = ({ entry, canUndo, busy, onUndo, onAnswer }: { entry: ChatEntry; canUndo: boolean; busy: boolean; onUndo: () => void; onAnswer: (yes: boolean) => void }) => {
  const lines = entry.lines ?? [];
  return (
    <div
      data-who={entry.who}
      className={cn(
        "flex max-w-full flex-col gap-1.5 text-sm",
        entry.who === "person" && "max-w-[85%] self-end rounded-2xl rounded-br-md bg-muted px-3 py-2",
        entry.failed && "rounded-xl bg-destructive/10 px-3 py-2 text-destructive-ink",
      )}
    >
      <span className="sr-only">{entry.who === "person" ? "Você: " : "Draw: "}</span>
      <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{entry.text}</p>
      {lines.length > 0 && (
        // A lista vem inteira, e rola: cortada, ela esconderia o que a pessoa está para aceitar.
        <ul
          tabIndex={lines.length > 8 ? 0 : undefined}
          aria-label={entry.asks ? `O que a resposta faz: ${lines.length}` : "O que mudou"}
          className={cn("flex max-h-48 flex-col gap-0.5 overflow-y-auto text-xs text-muted-foreground [overflow-wrap:anywhere]", entry.undone && "line-through")}
        >
          {lines.map((l, i) => (
            <li key={i}>{l}</li>
          ))}
        </ul>
      )}
      {entry.asks && (
        <div className="flex flex-wrap gap-2 pt-1">
          <Action size="xs" disabled={busy} onClick={() => onAnswer(true)}>
            Aplicar assim mesmo
          </Action>
          <Action size="xs" variant="ghost" disabled={busy} onClick={() => onAnswer(false)}>
            Não aplicar
          </Action>
        </div>
      )}
      {entry.undone && <span className="text-xs text-muted-foreground">Desfeito</span>}
      {canUndo && (
        <div>
          <Action size="xs" disabled={busy} onClick={onUndo}>
            <span className="inline-flex items-center gap-1.5">
              <Icon icon={Undo2} />
              Desfazer
            </span>
          </Action>
        </div>
      )}
    </div>
  );
};

export const ChatPanel = ({ chat, selection: picked, hasDiagram }: { chat: Conversation; /** O que está selecionado, para ler; vazio: nada. */ selection: string; hasDiagram: boolean }) => {
  const selection = plainName(picked);
  const { entries, busy, last } = useSyncExternalStore(chat.subscribe, chat.get);
  const [text, setText] = useState("");
  const [credit, setCredit] = useState<AiStatus | null>(null);
  const field = useId();
  const end = useRef<HTMLDivElement>(null);

  // O saldo e o liga e desliga do workspace vêm do servidor ao abrir e depois de cada fala: outra aba pode tê-los mudado.
  useEffect(() => {
    if (busy) return;
    let alive = true;
    api.aiStatus().then((s) => alive && setCredit(s)).catch(() => {});
    return () => {
      alive = false;
    };
  }, [busy]);
  useEffect(() => {
    const list = end.current?.parentElement;
    if (list && entries.length) list.scrollTop = list.scrollHeight;
  }, [entries, busy]);
  // No toque o foco abriria o teclado por cima do desenho.
  useEffect(() => {
    if (matchMedia("(pointer: fine)").matches) document.getElementById(field)?.focus();
  }, [field]);
  // Fechar o painel desiste do pedido em curso, como na janela de gerar.
  useEffect(() => () => chat.close(), [chat]);

  const notice = credit ? aiNotice(credit) : null;
  const blocked = !aiReady(credit);

  const send = async () => {
    const message = text.trim();
    if (!message || busy || blocked) return;
    setText("");
    if (!(await chat.send(message))) setText((now) => now || message);
  };
  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    void send();
  };
  const onFieldKey = (e: KeyboardEvent) => {
    // Enter que confirma um acento ou um ideograma não envia.
    if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
    e.preventDefault();
    void send();
  };

  return (
    // Nenhuma tecla do painel chega ao canvas: nem as que apagam e movem, nem o Esc, que tiraria a seleção de "este". O soltar
    // também não: ao ouvir uma seta do teclado ser solta, o canvas religa as setas selecionadas.
    <div className="flex min-h-0 flex-1 flex-col" onKeyDown={(e) => e.stopPropagation()} onKeyUp={(e) => e.stopPropagation()}>
      <PanelBody>
        <div className="flex flex-col gap-1 text-xs text-muted-foreground">
          <p role="status" className={cn((notice?.kind === "off" || notice?.kind === "empty") && "text-destructive-ink")}>
            {notice?.text ?? "Conferindo o crédito de IA…"}
            {(notice?.kind === "off" || notice?.kind === "empty" || notice?.kind === "own") && (
              <>
                {" "}
                <a href={SETTINGS_URL} target="_blank" rel="noopener" className="font-medium text-foreground underline underline-offset-2">
                  Abrir Configurações
                </a>
              </>
            )}
          </p>
          <p>{CHAT_DATA_NOTICE}</p>
        </div>

        <div role="log" aria-label="Conversa" className="flex flex-col gap-3">
          {entries.map((e) => (
            <Entry key={e.id} entry={e} canUndo={e.id === last} busy={busy} onUndo={() => void chat.undo()} onAnswer={(yes) => void chat.answer(yes)} />
          ))}
        </div>
        {entries.length === 0 && !blocked && (
          <div className="flex flex-col items-start gap-2">
            <p className="text-sm">{hasDiagram ? "Diga o que mudar no diagrama, ou pergunte sobre ele." : "Diga o que desenhar."} Por exemplo:</p>
            {(hasDiagram ? NEXT_EXAMPLES : FIRST_EXAMPLES).map((t) => (
              <Action
                key={t}
                className="h-auto! max-w-full py-1.5! text-left whitespace-normal!"
                onClick={() => {
                  setText(t);
                  document.getElementById(field)?.focus();
                }}
              >
                {t}
              </Action>
            ))}
          </div>
        )}
        {busy && (
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <span role="status" className="inline-flex items-center gap-2">
              <Icon icon={LoaderCircle} className="animate-spin" />
              Pensando…
            </span>
            <Action size="xs" variant="ghost" onClick={() => chat.stop()}>
              Parar
            </Action>
          </div>
        )}
        <div ref={end} />
      </PanelBody>

      <PanelFooter>
        {selection && (
          <p className="truncate text-xs text-muted-foreground" title={selection}>
            “Este” é: <span className="text-foreground">{selection}</span>
          </p>
        )}
        <form className="flex items-end gap-2" onSubmit={onSubmit}>
          <Textarea
            id={field}
            rows={2}
            maxLength={CHAT_MAX}
            disabled={blocked}
            aria-label="Sua fala para o Draw"
            placeholder={blocked ? "A conversa está desligada." : "Escreva e tecle Enter"}
            className="max-h-32 min-h-0! flex-1 resize-none!"
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={onFieldKey}
          />
          <Action type="submit" variant="primary" size="icon" aria-label="Enviar" title="Enviar (Enter)" disabled={!text.trim() || busy || blocked}>
            <Icon icon={Send} className="text-primary-foreground" />
          </Action>
        </form>
      </PanelFooter>
    </div>
  );
};
