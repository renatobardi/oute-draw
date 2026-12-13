// Janela "Novo desenho": em branco, IA, código ou um modelo.
import { Code, Sparkles, Square, type LucideIcon } from "lucide-react";

import { Button, Icon } from "../../ui/components";
import { Modal } from "./dialogs";
import { TEMPLATES, type Template } from "./templates";

const card =
  "rounded-2xl text-left ring-1 ring-foreground/10 outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50";

const Start = ({ icon, title, hint, disabled, onClick }: { icon: LucideIcon; title: string; hint: string; disabled?: boolean; onClick: () => void }) => (
  <button type="button" className={`${card} flex flex-col gap-2 p-4`} disabled={disabled} onClick={onClick}>
    <Icon icon={icon} />
    <span className="font-medium">{title}</span>
    <span className="text-xs text-muted-foreground">{hint}</span>
  </button>
);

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

/**
 * IA e código Mermaid são desenhados pelo diálogo que já existe dentro do editor (só com a chave da
 * IA configurada no servidor). Aqui os dois abrem um quadro em branco e dizem onde clicar.
 */
export const NewDrawingDialog = ({
  ai,
  busy,
  onBlank,
  onTemplate,
  onClose,
}: {
  ai: boolean;
  busy: boolean;
  onBlank: () => void;
  onTemplate: (t: Template) => void;
  onClose: () => void;
}) => (
  <Modal title="Novo desenho" description="Comece do zero, peça à IA, cole código ou use um modelo." onClose={onClose} className="w-[min(50rem,calc(100%-2rem))]">
    <div className="flex flex-col gap-4">
      <div className="grid gap-2 sm:grid-cols-3">
        <Start icon={Square} title="Em branco" hint="Quadro vazio." disabled={busy} onClick={onBlank} />
        <Start
          icon={Sparkles}
          title="Descrever para a IA"
          hint={ai ? "Abre um quadro em branco; descreva no botão de IA do editor." : "A IA não está configurada neste servidor."}
          disabled={busy || !ai}
          onClick={onBlank}
        />
        <Start
          icon={Code}
          title="Colar código"
          hint={ai ? "Abre um quadro em branco; cole o Mermaid no botão de IA, aba Mermaid." : "Disponível quando a IA estiver configurada."}
          disabled={busy || !ai}
          onClick={onBlank}
        />
      </div>
      <h3 className="font-mono text-[10px] uppercase tracking-[0.08em] text-muted-foreground">Modelos</h3>
      <div className="grid gap-2 sm:grid-cols-3">
        {TEMPLATES.map((t) => (
          <button key={t.id} type="button" className={`${card} overflow-hidden`} disabled={busy} onClick={() => onTemplate(t)}>
            <div className="border-b border-border p-2">
              <Preview elements={t.elements()} />
            </div>
            <div className="px-4 py-3">
              <span className="block font-medium">{t.name}</span>
              <span className="block text-xs text-muted-foreground">{t.hint}</span>
            </div>
          </button>
        ))}
      </div>
      <div className="flex justify-end">
        <Button type="button" variant="outline" onClick={onClose}>
          Cancelar
        </Button>
      </div>
    </div>
  </Modal>
);
