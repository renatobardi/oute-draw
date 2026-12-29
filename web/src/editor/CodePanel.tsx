// Painel "Código do diagrama": o código e o desenho em sincronia. "Aplicar" redesenha com layout
// automático; mudar o desenho (nome, papel, conexão) reescreve o código.
import { Play, Sparkles } from "lucide-react";
import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent } from "react";

import { codeFromScene, openDraft, parseCode, printDsl, withDirection, withStyle, type CodeDraft, type Direction, type Problem, type View } from "../dsl";
import { drawKeepingHand } from "../dsl/keepHand";
import type { CanvasEngine } from "../engine";
import { applyStep, stepTreated } from "./applyDecision";
import { ensureTeamPngs } from "./iconPacks";
import { Button, Icon, Textarea } from "../ui/components";

const DIRECTIONS: { id: Direction; label: string }[] = [
  { id: "right", label: "Para a direita" },
  { id: "down", label: "Para baixo" },
  { id: "left", label: "Para a esquerda" },
  { id: "up", label: "Para cima" },
];

const VIEWS: { id: View; label: string }[] = [
  { id: "flat", label: "Plana" },
  { id: "isometric", label: "Isométrica" },
];

const PLACEHOLDER = `grupo "API" papel: servico {
  api "Gateway" [icone: servidor]
  auth "Auth" [icone: escudo, papel: seguranca]
}
db "Postgres" [icone: banco, papel: dados]

api > auth : valida token
api > db : SQL`;

/** Espera o desenho parar de mudar antes de reescrever o código. */
const SYNC_DELAY = 250;

export const CodePanel = ({
  engine,
  canEdit,
  revision,
  initial,
  onInitialUsed,
  draft,
  onDraft,
  onAi,
}: {
  engine: CanvasEngine;
  canEdit: boolean;
  /** Muda sempre que o diagrama no canvas muda. */
  revision: string;
  /** Código vindo do "Novo desenho": é aplicado ao abrir. */
  initial?: string;
  /** `clean`: o desenho foi montado sem erro nem aviso a mostrar. */
  onInitialUsed: (clean: boolean) => void;
  /** O campo como estava quando o painel foi fechado. */
  draft?: CodeDraft;
  onDraft: (draft: CodeDraft) => void;
  /** Ausente quando a IA não está ligada. */
  onAi?: () => void;
}) => {
  const read = useCallback(() => codeFromScene(engine.elements()) ?? "", [engine]);
  /** `base` é o código do desenho; `text`, o do campo. Diferentes: há edição não aplicada. */
  const [code, setCode] = useState<CodeDraft>(() => {
    const opened = openDraft(read(), draft);
    return initial === undefined ? opened : { ...opened, text: initial };
  });
  useEffect(() => onDraft(code), [code, onDraft]);
  const [errors, setErrors] = useState<Problem[]>([]);
  const [warnings, setWarnings] = useState<Problem[]>([]);
  const [failure, setFailure] = useState("");
  const [busy, setBusy] = useState(false);
  const alive = useRef(true);
  const running = useRef(false);
  const clean = useRef(false);
  const id = useId();

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      if (running.current) return;
      const next = read();
      setCode((c) => {
        if (next === c.base) return c;
        const clean = c.text === c.base;
        return { base: next, text: clean ? next : c.text, behind: !clean && next !== c.text };
      });
    }, SYNC_DELAY);
    return () => clearTimeout(timer);
  }, [revision, read]);

  const apply = useCallback(
    /** `false` quando outra aplicação está em curso e o código nem foi lido; o resto conta como tratado. */
    async (source: string): Promise<boolean> => {
      const early = applyStep({ running: running.current, canEdit, hasErrors: false });
      if (early === "busy" || early === "readonly") return stepTreated(early);
      const parsed = parseCode(source);
      setErrors(parsed.errors);
      setWarnings(parsed.warnings);
      setFailure("");
      clean.current = false;
      if (applyStep({ running: false, canEdit, hasErrors: parsed.errors.length > 0 }) === "errors") return true;
      running.current = true;
      setBusy(true);
      // Mermaid e PlantUML entram convertidos: dali em diante o código é o do Draw.
      const kept = parsed.converted ? printDsl(parsed.diagram) : source;
      try {
        // As figuras do time que o código cita vêm agora, só as que faltam.
        const shown: Problem[] = [];
        if (!(await drawKeepingHand(engine, parsed.diagram, kept, ensureTeamPngs, () => alive.current, (w) => shown.push(...w)))) return false;
        // Os avisos do desenho (blocos demais na vista isométrica) vêm depois dos do código.
        if (alive.current) setWarnings([...parsed.warnings, ...shown]);
        setCode({ base: kept, text: kept, behind: false });
        clean.current = !parsed.warnings.length && !shown.length;
      } catch {
        if (alive.current) setFailure("Não foi possível montar o desenho com este código.");
      } finally {
        running.current = false;
        if (alive.current) setBusy(false);
      }
      return true;
    },
    [engine, canEdit],
  );

  const pending = useRef(initial);
  useEffect(() => {
    if (pending.current === undefined) return;
    // O canvas acabou de abrir: um quadro depois ele já tem o tamanho da tela.
    const timer = setTimeout(() => {
      const source = pending.current;
      pending.current = undefined;
      if (source === undefined) return;
      // Só depois de tratar o código ele sai da fila; se o painel fechar antes, o editor ainda o tem.
      void apply(source).then((treated) => {
        if (treated && alive.current) onInitialUsed(clean.current);
      });
    }, 100);
    return () => clearTimeout(timer);
  }, [apply, onInitialUsed]);

  const parsed = parseCode(code.text);
  const direction = parsed.diagram.style.direction ?? "right";
  const view = parsed.diagram.style.view ?? "flat";
  const dirty = code.text !== code.base;

  const goTo = (p: Problem) => {
    const el = document.getElementById(id) as HTMLTextAreaElement | null;
    if (!el) return;
    const lines = el.value.split("\n");
    const at = lines.slice(0, p.line - 1).reduce((n, l) => n + l.length + 1, 0) + p.column - 1;
    el.focus();
    el.setSelectionRange(at, at);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    // Os atalhos do canvas não valem enquanto se digita aqui.
    e.stopPropagation();
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      void apply(code.text);
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2.5">
      <p className="text-xs text-muted-foreground">
        {canEdit ? "Edite o código ou o desenho: os dois ficam em sincronia. O layout é automático." : "Somente leitura."}
      </p>

      <label className="flex items-center gap-2 text-xs text-muted-foreground">
        Direção
        <select
          className="h-8 min-w-0 flex-1 rounded-4xl border border-control-border bg-background px-3 text-xs text-foreground outline-none focus-visible:ring-3 focus-visible:ring-focus-ring disabled:opacity-50"
          value={direction}
          disabled={!canEdit || busy || !code.text.trim() || parsed.errors.length > 0}
          onKeyDown={(e) => e.stopPropagation()}
          onChange={(e) => {
            const next = withDirection(code.text, e.target.value as Direction);
            setCode((c) => ({ ...c, text: next }));
            void apply(next);
          }}
        >
          {DIRECTIONS.map((d) => (
            <option key={d.id} value={d.id}>
              {d.label}
            </option>
          ))}
        </select>
      </label>

      <label className="flex items-center gap-2 text-xs text-muted-foreground">
        Vista
        <select
          className="h-8 min-w-0 flex-1 rounded-4xl border border-control-border bg-background px-3 text-xs text-foreground outline-none focus-visible:ring-3 focus-visible:ring-focus-ring disabled:opacity-50"
          value={view}
          // A sequência, a raia, a tabela e a grade têm layout próprio: a vista isométrica não vale nelas.
          disabled={!canEdit || busy || !code.text.trim() || parsed.errors.length > 0 || parsed.diagram.kind !== undefined}
          onKeyDown={(e) => e.stopPropagation()}
          onChange={(e) => {
            const next = withStyle(code.text, { view: e.target.value as View }, true);
            setCode((c) => ({ ...c, text: next }));
            void apply(next);
          }}
        >
          {VIEWS.map((v) => (
            <option key={v.id} value={v.id}>
              {v.label}
            </option>
          ))}
        </select>
      </label>

      <Textarea
        id={id}
        aria-label="Código do diagrama"
        aria-invalid={errors.length > 0}
        spellCheck={false}
        autoCapitalize="off"
        autoCorrect="off"
        readOnly={!canEdit || busy}
        placeholder={PLACEHOLDER}
        className="min-h-40! flex-1 resize-none! font-mono text-xs leading-[1.6]"
        value={code.text}
        onKeyDown={onKeyDown}
        onChange={(e) => {
          const text = e.target.value;
          setCode((c) => ({ ...c, text, behind: c.behind && text !== c.base }));
          setErrors([]);
          setFailure("");
        }}
      />

      {code.behind && (
        <div role="status" className="flex flex-wrap items-center gap-2 rounded-xl bg-muted px-3 py-2 text-xs">
          <span className="min-w-0 flex-1">O desenho mudou. "Aplicar" troca o diagrama por este código.</span>
          <Button size="xs" variant="outline" onClick={() => setCode((c) => ({ base: c.base, text: c.base, behind: false }))}>
            Usar o do desenho
          </Button>
        </div>
      )}

      {(errors.length > 0 || failure) && (
        <div role="alert" className="max-h-32 shrink-0 overflow-y-auto rounded-xl bg-destructive/10 px-3 py-2 text-xs text-destructive-ink">
          {failure}
          <ul>
            {errors.map((p) => (
              <li key={`${p.line}:${p.column}:${p.message}`}>
                <button type="button" className="border-0 bg-transparent p-0 text-left text-xs text-destructive underline-offset-2 hover:underline" onClick={() => goTo(p)}>
                  Linha {p.line}, coluna {p.column}: {p.message}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {warnings.length > 0 && (
        <ul className="max-h-24 shrink-0 overflow-y-auto text-xs text-muted-foreground">
          {warnings.map((p) => (
            <li key={`${p.line}:${p.column}:${p.message}`}>
              Linha {p.line}: {p.message}
            </li>
          ))}
        </ul>
      )}

      {canEdit && (
        <div className="flex items-center gap-2">
          <Button size="sm" disabled={busy || (!dirty && !code.base)} onClick={() => void apply(code.text)}>
            <span className="inline-flex items-center gap-1.5 text-primary-foreground">
              <Icon icon={Play} />
              {busy ? "Aplicando…" : "Aplicar"}
            </span>
          </Button>
          {onAi && (
            <Button size="sm" variant="ghost" onClick={onAi}>
              <span className="inline-flex items-center gap-1.5">
                <Icon icon={Sparkles} />
                Pedir à IA
              </span>
            </Button>
          )}
          <span className="flex-1" />
          <span className="text-xs text-muted-foreground">Ctrl+Enter</span>
        </div>
      )}
    </div>
  );
};
