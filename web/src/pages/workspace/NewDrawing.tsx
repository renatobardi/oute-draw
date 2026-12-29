// Janela "Novo desenho": em branco, IA, código ou um modelo.
import { ArrowLeft, Code, Play, Sparkles, Square, type LucideIcon } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";

import { parseCode, type Problem } from "../../dsl";
import { loadIconPacks } from "../../editor/iconPacks";
import { Button, Icon, OptionChip, Textarea } from "../../ui/components";
import { cn } from "../../ui/cn";
import { Modal } from "./dialogs";
import { singleFlight } from "./singleFlight";
import { MODELS, type Model } from "../../models/index.ts";
import { previewOf } from "../../models/preview.ts";
import { Gallery } from "../../gallery/Gallery";
import { CODE_STYLES, describeStyle, styleBlocked, styledCode } from "../../gallery/style.ts";
import type { StylePreset } from "../../dsl/presets.ts";

const card =
  "rounded-2xl text-left ring-1 ring-foreground/10 outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-focus-ring disabled:pointer-events-none disabled:opacity-50";

const Start = ({ icon, title, hint, disabled, expanded, onClick }: { icon: LucideIcon; title: string; hint: string; disabled?: boolean; expanded?: boolean; onClick: () => void }) => (
  <button type="button" className={cn(card, "flex flex-col gap-2 p-4", expanded && "bg-muted ring-2 ring-primary")} disabled={disabled} aria-expanded={expanded} onClick={onClick}>
    <Icon icon={icon} />
    <span className="font-medium">{title}</span>
    <span className="text-xs text-muted-foreground">{hint}</span>
  </button>
);

const SAMPLE = `grupo "API" papel: servico {
  api "Gateway" [icone: servidor]
  auth "Auth" [icone: escudo, papel: seguranca]
}
db "Postgres" [icone: banco, papel: dados]

api > auth : valida token
api > db : SQL`;

/** "Colar código": confere antes de criar o desenho, para o erro aparecer aqui. */
const PasteCode = ({ busy, onDraw, onSending }: { busy: boolean; onDraw: (code: string) => void; onSending: (sending: boolean) => void }) => {
  const [code, setCode] = useState(SAMPLE);
  const [errors, setErrors] = useState<Problem[]>([]);
  const [sending, setSending] = useState(false);
  const [once] = useState(singleFlight);
  // A janela pode fechar enquanto o pacote carrega: aí nada é criado.
  const open = useRef(true);
  useEffect(() => {
    open.current = true;
    return () => {
      open.current = false;
    };
  }, []);
  const submit = (e?: FormEvent) => {
    e?.preventDefault();
    if (busy || !code.trim()) return;
    void once(async () => {
      // Os nomes das marcas e dos ícones do time só são conhecidos com os pacotes carregados.
      await loadIconPacks();
      if (!open.current) return;
      const found = parseCode(code).errors;
      setErrors(found);
      if (!found.length) onDraw(code);
    }, (running) => {
      setSending(running);
      onSending(running);
    });
  };
  return (
    <form className="flex flex-col gap-2" onSubmit={submit}>
      <Textarea
        autoFocus
        rows={8}
        spellCheck={false}
        aria-label="Código do diagrama"
        aria-invalid={errors.length > 0}
        className="font-mono text-xs leading-[1.6]"
        value={code}
        readOnly={sending}
        onChange={(e) => {
          setCode(e.target.value);
          setErrors([]);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) submit(e);
        }}
      />
      {errors.length > 0 && (
        <ul role="alert" className="max-h-28 overflow-y-auto rounded-xl bg-destructive/10 px-3 py-2 text-xs text-destructive-ink">
          {errors.map((p) => (
            <li key={`${p.line}:${p.column}:${p.message}`}>
              Linha {p.line}, coluna {p.column}: {p.message}
            </li>
          ))}
        </ul>
      )}
      <div className="flex items-center gap-2">
        <span className="min-w-0 flex-1 text-xs text-muted-foreground">Aceita a linguagem do Draw, Mermaid e PlantUML.</span>
        <Button type="submit" size="sm" disabled={busy || sending || !code.trim()}>
          <span className="inline-flex items-center gap-1.5 text-primary-foreground">
            <Icon icon={Play} />
            Desenhar
          </span>
        </Button>
      </div>
    </form>
  );
};

/** Miniatura simples de cada modelo, com as cores dos papéis do tema. */
const Preview = ({ elements }: { elements: object[] }) => {
  const shapes = elements as { type: string; x: number; y: number; width: number; height: number; strokeColor: string; backgroundColor?: string; points?: number[][] }[];
  return (
    <svg viewBox="-20 -40 700 380" className="h-24 w-full dark:[filter:invert(93%)_hue-rotate(180deg)]" aria-hidden="true">
      {shapes.map((s, i) => {
        if (s.points)
          return <line key={i} x1={s.x} y1={s.y} x2={s.x + s.points[1][0]} y2={s.y + s.points[1][1]} stroke={s.strokeColor} strokeWidth={3} />;
        if (s.type === "text") return null;
        if (s.type === "diamond") {
          const points = `${s.x + s.width / 2},${s.y} ${s.x + s.width},${s.y + s.height / 2} ${s.x + s.width / 2},${s.y + s.height} ${s.x},${s.y + s.height / 2}`;
          return <polygon key={i} points={points} fill={s.backgroundColor} stroke={s.strokeColor} strokeWidth={3} />;
        }
        return <rect key={i} x={s.x} y={s.y} width={s.width} height={s.height} rx={14} fill={s.backgroundColor} stroke={s.strokeColor} strokeWidth={3} />;
      })}
    </svg>
  );
};

/** A miniatura do modelo: a desenhada à mão, ou a gerada do código (#414), que sai depois de o layout rodar. */
const ModelPreview = ({ model }: { model: Model }) => {
  // A desenhada à mão aparece já na primeira pintura, como antes; só a gerada do código espera o layout.
  const [elements, setElements] = useState<object[]>(() => (model.elements ?? model.preview)?.() ?? []);
  useEffect(() => {
    if (model.elements ?? model.preview) return;
    let live = true;
    previewOf(model).then(
      (found) => live && setElements(found),
      () => live && setElements([]),
    );
    return () => {
      live = false;
    };
  }, [model]);
  return <Preview elements={elements} />;
};

/** O cartão de um modelo na galeria e na escolha de estilo: miniatura, nome e frase. */
const ModelCard = ({ model }: { model: Model }) => (
  <>
    <div className="border-b border-border p-2">
      <ModelPreview model={model} />
    </div>
    <div className="px-4 py-3">
      <span className="block font-medium">{model.name}</span>
      <span className="block text-xs text-muted-foreground">{model.hint}</span>
    </div>
  </>
);

/** Segunda etapa: com o modelo escolhido, a prévia e o estilo (o do time, ou um dos prontos). */
const StyleStep = ({ model, busy, onBack, onCreate, onClose }: { model: Model; busy: boolean; onBack: () => void; onCreate: (code: string | undefined) => void; onClose: () => void }) => {
  const [preset, setPreset] = useState<StylePreset | undefined>(undefined);
  const blocked = styleBlocked(model);
  return (
    <div className="flex flex-col gap-4">
      <div>
        <Button type="button" variant="ghost" size="sm" onClick={onBack} disabled={busy}>
          <span className="inline-flex items-center gap-1.5">
            <Icon icon={ArrowLeft} />
            Voltar aos modelos
          </span>
        </Button>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="overflow-hidden rounded-2xl ring-1 ring-foreground/10">
          <ModelCard model={model} />
        </div>
        <div className="flex flex-col gap-2">
          <h3 className="font-mono text-2xs uppercase tracking-[0.08em] text-muted-foreground">Estilo</h3>
          <div role="group" aria-label="Estilo do desenho" className="flex flex-wrap gap-1">
            <OptionChip selected={preset === undefined} aria-pressed={preset === undefined} disabled={busy} onClick={() => setPreset(undefined)}>
              Estilo do time
            </OptionChip>
            {CODE_STYLES.map((p) => (
              <OptionChip key={p.id} selected={preset?.id === p.id} aria-pressed={preset?.id === p.id} disabled={busy || blocked !== null} onClick={() => setPreset(p)}>
                {p.name}
              </OptionChip>
            ))}
          </div>
          <p role="status" className="text-xs text-muted-foreground">
            {blocked ?? (preset ? `${preset.name}: ${describeStyle(preset)}.` : "O desenho nasce no estilo do time. Dá para trocar depois, na aba Estilo do editor.")}
          </p>
        </div>
      </div>
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" onClick={onClose}>
          Cancelar
        </Button>
        <Button type="button" autoFocus disabled={busy} onClick={() => onCreate(blocked === null ? styledCode(model, preset) : undefined)}>
          Criar desenhoX
        </Button>
      </div>
    </div>
  );
};

const AI_HINT = {
  on: "Abre um desenho em branco; descreva ou anexe foto, print ou PDF no botão de IA do editor.",
  off: "A IA está desligada neste workspace. Quem administra pode ligá-la nas Configurações.",
  missing: "A IA não está configurada neste servidor.",
};

/**
 * A IA é o diálogo que já existe dentro do editor (só com a chave configurada no servidor): aqui
 * abre um quadro em branco e diz onde clicar. O código colado é desenhado no navegador, sem IA.
 */
export const NewDrawingDialog = ({
  ai,
  busy,
  onBlank,
  onTemplate,
  onCode,
  onClose,
}: {
  /** Por que a IA não serve aqui: não configurada no servidor, ou desligada no workspace. */
  ai: "on" | "off" | "missing";
  busy: boolean;
  onBlank: () => void;
  /** `code`: o código do modelo já com o estilo escolhido; sem ele (modelo de elementos), o modelo vale como está. */
  onTemplate: (t: Model, code?: string) => void;
  onCode: (code: string) => void;
  onClose: () => void;
}) => {
  const [pasting, setPasting] = useState(false);
  // Enquanto o código colado espera o pacote, as outras entradas criariam um segundo desenho.
  const [sending, setSending] = useState(false);
  // O modelo escolhido na galeria: com ele, a janela passa à escolha de estilo.
  const [chosen, setChosen] = useState<Model | null>(null);
  const waiting = busy || sending;
  return (
  <Modal title="Novo desenho" description="Comece do zero, peça à IA, cole código ou use um modelo." onClose={onClose} className="w-[min(50rem,calc(100%-2rem))]">
    <div className="flex flex-col gap-4">
      {chosen ? (
        <StyleStep model={chosen} busy={waiting} onBack={() => setChosen(null)} onCreate={(code) => onTemplate(chosen, code)} onClose={onClose} />
      ) : (
        <>
      <div className="grid gap-2 sm:grid-cols-3">
        <Start icon={Square} title="Em branco" hint="Papel vazio." disabled={waiting} onClick={onBlank} />
        <Start
          icon={Sparkles}
          title="Descrever para a IA"
          hint={AI_HINT[ai]}
          disabled={waiting || ai !== "on"}
          onClick={onBlank}
        />
        <Start icon={Code} title="Colar código" hint="Linguagem do Draw, Mermaid ou PlantUML." disabled={waiting} expanded={pasting} onClick={() => setPasting((v) => !v)} />
      </div>
      {pasting && <PasteCode busy={busy} onDraw={onCode} onSending={setSending} />}
      <h3 className="font-mono text-2xs uppercase tracking-[0.08em] text-muted-foreground">Modelos</h3>
      <Gallery models={MODELS} disabled={waiting} renderCard={(t) => <ModelCard model={t} />} onPick={setChosen} listClass="max-h-[min(26rem,52dvh)] sm:grid-cols-3" />
      <div className="flex justify-end">
        <Button type="button" variant="outline" onClick={onClose}>
          Cancelar
        </Button>
      </div>
        </>
      )}
    </div>
  </Modal>
  );
};
