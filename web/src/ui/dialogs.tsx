// Janelas de pergunta do DS: confirmar, dar um nome. Todas usam o Dialog (<dialog> modal: Esc fecha e o foco fica preso).
// `useAsk` troca o `confirm()` e o `prompt()` do navegador: a pergunta abre no tema do app e a resposta vem numa promessa.
import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from "react";

import { Button, Dialog, Input, Label } from "./components";
import { useEscape } from "./escape";

/** Diálogo montado só enquanto está aberto; ao sair, o foco volta para quem o abriu. */
export const Modal = ({
  title,
  description,
  onClose,
  className,
  footer,
  children,
}: {
  title: string;
  description?: string;
  onClose: () => void;
  className?: string;
  footer?: ReactNode;
  children?: ReactNode;
}) => {
  // Aberta por último, é a de cima: o Esc fecha só ela, não a janela que estiver atrás.
  useEscape(true, onClose);
  const [opener] = useState(() => document.activeElement as HTMLElement | null);
  useEffect(
    () => () => {
      // Depois do fechamento: um diálogo aberto em seguida já tem o foco, e este pedido não o tira.
      if (opener?.isConnected) opener.focus();
    },
    [opener],
  );
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={title} description={description} className={className} footer={footer}>
      {children}
    </Dialog>
  );
};

export const Footer = ({ onClose, children }: { onClose: () => void; children: ReactNode }) => (
  <div className="flex justify-end gap-2">
    <Button type="button" variant="outline" onClick={onClose}>
      Cancelar
    </Button>
    {children}
  </div>
);

export const NameDialog = ({
  title,
  description,
  label,
  initial = "",
  placeholder,
  confirm,
  onSubmit,
  onClose,
}: {
  title: string;
  description?: string;
  label: string;
  initial?: string;
  placeholder?: string;
  confirm: string;
  onSubmit: (value: string) => void;
  onClose: () => void;
}) => {
  const [value, setValue] = useState(initial);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!value.trim()) return;
    onClose();
    onSubmit(value);
  };
  return (
    <Modal title={title} description={description} onClose={onClose}>
      <form className="flex flex-col gap-4" onSubmit={submit}>
        <Label className="flex flex-col gap-2">
          {label}
          <Input autoFocus value={value} placeholder={placeholder} onFocus={(e) => e.target.select()} onChange={(e) => setValue(e.target.value)} />
        </Label>
        <Footer onClose={onClose}>
          <Button type="submit" disabled={!value.trim()}>
            {confirm}
          </Button>
        </Footer>
      </form>
    </Modal>
  );
};

/** Pergunta de sim ou não. "Cancelar" vem primeiro e recebe o foco ao abrir; a ação que apaga ou revoga sai tingida. */
export const ConfirmDialog = ({
  title,
  description,
  confirm,
  tone = "destructive",
  onConfirm,
  onClose,
}: {
  title: string;
  description?: string;
  confirm: string;
  tone?: "destructive" | "primary";
  onConfirm: () => void;
  onClose: () => void;
}) => (
  <Modal
    title={title}
    description={description}
    onClose={onClose}
    footer={
      <>
        <Button type="button" variant="outline" onClick={onClose}>
          Cancelar
        </Button>
        <Button
          type="button"
          variant={tone}
          onClick={() => {
            onClose();
            onConfirm();
          }}
        >
          {confirm}
        </Button>
      </>
    }
  />
);

/**
 * Confirmação de algo grave: o botão só acende quando a pessoa digita `expected`, sem tirar nem pôr. Colar
 * vale. O foco abre no campo, e Enter com o texto certo confirma.
 */
export const TypedConfirmDialog = ({
  title,
  description,
  label,
  expected,
  confirm,
  onConfirm,
  onClose,
  children,
}: {
  title: string;
  description?: string;
  /** O que se pede: "Digite o endereço do workspace". O texto esperado aparece logo depois. */
  label: string;
  expected: string;
  confirm: string;
  onConfirm: (typed: string) => void;
  onClose: () => void;
  children?: ReactNode;
}) => {
  const [typed, setTyped] = useState("");
  const right = typed === expected;
  return (
    <Modal title={title} description={description} onClose={onClose}>
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (!right) return;
          onClose();
          onConfirm(typed);
        }}
      >
        {children}
        <Label className="flex flex-col gap-2">
          <span className="leading-normal">
            {label}: <strong className="font-mono font-medium [overflow-wrap:anywhere]">{expected}</strong>
          </span>
          <Input autoFocus autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} value={typed} onChange={(e) => setTyped(e.target.value)} />
        </Label>
        <Footer onClose={onClose}>
          <Button type="submit" variant="destructive" disabled={!right}>
            {confirm}
          </Button>
        </Footer>
      </form>
    </Modal>
  );
};

type ConfirmAsk = { title: string; description?: string; confirm: string; tone?: "destructive" | "primary" };
type NameAsk = { title: string; description?: string; label: string; initial?: string; placeholder?: string; confirm: string };
type Pending = { kind: "confirm"; ask: ConfirmAsk; answer: (yes: boolean) => void } | { kind: "name"; ask: NameAsk; answer: (name: string | null) => void };

/**
 * `confirm()` e `prompt()` como janelas do DS. Quem usa põe `element` no JSX e espera a resposta:
 * `if (!(await ask.confirm({ ... }))) return;`. Fechar por X, Esc ou "Cancelar" responde não (ou `null`).
 */
export function useAsk() {
  const [pending, setPending] = useState<Pending | null>(null);
  const confirm = useCallback((ask: ConfirmAsk) => new Promise<boolean>((answer) => setPending({ kind: "confirm", ask, answer })), []);
  const name = useCallback((ask: NameAsk) => new Promise<string | null>((answer) => setPending({ kind: "name", ask, answer })), []);
  // As janelas chamam `onClose` antes de `onConfirm` ou `onSubmit`: o "não" espera um instante, para o "sim" chegar primeiro.
  const close = (no: () => void) => () => {
    setPending(null);
    void Promise.resolve().then(no);
  };
  const element =
    pending?.kind === "confirm" ? (
      <ConfirmDialog {...pending.ask} onConfirm={() => pending.answer(true)} onClose={close(() => pending.answer(false))} />
    ) : pending?.kind === "name" ? (
      <NameDialog {...pending.ask} onSubmit={(value) => pending.answer(value)} onClose={close(() => pending.answer(null))} />
    ) : null;
  return { confirm, name, element };
}
