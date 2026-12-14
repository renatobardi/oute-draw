// Diálogos do workspace. Todos usam o Dialog do DS (<dialog> modal: Esc fecha e o foco fica preso).
import { Upload } from "lucide-react";
import { useEffect, useState, type FormEvent, type ReactNode } from "react";

import type { Collection } from "../../api";
import { cn } from "../../ui/cn";
import { Button, Dialog, Icon, Input, Label, Select } from "../../ui/components";

/** Diálogo montado só enquanto está aberto; ao sair, o foco volta para quem o abriu. */
export const Modal = ({
  title,
  description,
  onClose,
  className,
  children,
}: {
  title: string;
  description?: string;
  onClose: () => void;
  className?: string;
  children: ReactNode;
}) => {
  const [opener] = useState(() => document.activeElement as HTMLElement | null);
  useEffect(
    () => () => {
      // Depois do fechamento: um diálogo aberto em seguida já tem o foco, e este pedido não o tira.
      if (opener?.isConnected) opener.focus();
    },
    [opener],
  );
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={title} description={description} className={className}>
      {children}
    </Dialog>
  );
};

const Footer = ({ onClose, children }: { onClose: () => void; children: ReactNode }) => (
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

export const ConfirmDialog = ({
  title,
  description,
  confirm,
  onConfirm,
  onClose,
}: {
  title: string;
  description: string;
  confirm: string;
  onConfirm: () => void;
  onClose: () => void;
}) => (
  <Modal title={title} description={description} onClose={onClose}>
    <Footer onClose={onClose}>
      <Button
        type="button"
        variant="destructive"
        onClick={() => {
          onClose();
          onConfirm();
        }}
      >
        {confirm}
      </Button>
    </Footer>
  </Modal>
);

export type ExportFormat = "draw" | "excalidraw" | "drawio" | "vsdx" | "png" | "svg";

const FORMATS: { id: ExportFormat; label: string; hint: string }[] = [
  { id: "draw", label: "Arquivo do Draw (.draw)", hint: "Desenho completo, com as imagens." },
  { id: "excalidraw", label: "Compatível (.excalidraw)", hint: "Para abrir em outros quadros." },
  { id: "drawio", label: "draw.io (.drawio)", hint: "Formas, textos e setas editáveis no draw.io." },
  { id: "vsdx", label: "Visio (.vsdx)", hint: "Formas e setas para abrir no Visio." },
  { id: "png", label: "Imagem PNG", hint: "Fundo do papel, para colar em documentos." },
  { id: "svg", label: "Imagem SVG", hint: "Vetorial, amplia sem perder nitidez." },
];

export const ExportDialog = ({ name, onPick, onClose }: { name: string; onPick: (format: ExportFormat) => void; onClose: () => void }) => (
  <Modal title="Exportar desenho" description={name} onClose={onClose}>
    <div className="flex flex-col gap-2">
      {FORMATS.map((f) => (
        <button
          key={f.id}
          type="button"
          className="rounded-xl px-3 py-2.5 text-left ring-1 ring-foreground/10 outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50"
          onClick={() => {
            onClose();
            onPick(f.id);
          }}
        >
          <span className="block text-sm font-medium">{f.label}</span>
          <span className="block text-xs text-muted-foreground">{f.hint}</span>
        </button>
      ))}
      <Footer onClose={onClose}>{null}</Footer>
    </div>
  </Modal>
);

export const ImportDialog = ({
  collections,
  initialCollection,
  onImport,
  onClose,
}: {
  collections: Collection[];
  initialCollection: string | null;
  onImport: (files: File[], collectionId: string | null) => void;
  onClose: () => void;
}) => {
  const [files, setFiles] = useState<File[]>([]);
  const [target, setTarget] = useState(initialCollection ?? "");
  const [over, setOver] = useState(false);
  return (
    <Modal title="Importar desenhos" description="Vários arquivos de uma vez, com as imagens. Aceita o formato do Draw, draw.io, PlantUML e outros quadros." onClose={onClose}>
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (!files.length) return;
          onClose();
          onImport(files, target || null);
        }}
      >
        <div
          className={cn("flex flex-col items-center gap-2 rounded-2xl border border-dashed border-border px-4 py-8 text-center", over && "bg-muted")}
          onDragOver={(e) => {
            e.preventDefault();
            setOver(true);
          }}
          onDragLeave={() => setOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setOver(false);
            setFiles(Array.from(e.dataTransfer.files));
          }}
        >
          <Icon icon={Upload} size={20} className="text-muted-foreground" />
          <span className="font-medium">Arraste os arquivos aqui</span>
          <span className="text-xs text-muted-foreground">ou</span>
          <label className="cursor-pointer rounded-control border border-input px-3 py-1.5 text-sm font-medium hover:bg-muted has-focus-visible:ring-3 has-focus-visible:ring-ring/50">
            Escolher arquivos
            <input
              className="sr-only"
              type="file"
              accept=".draw,.excalidraw,.json,.drawio,.xml,.png,.svg,.puml,.plantuml,.pu,application/json"
              multiple
              autoFocus
              onChange={(e) => setFiles(Array.from(e.target.files ?? []))}
            />
          </label>
          <span className="max-w-full text-xs text-muted-foreground [overflow-wrap:anywhere]" role="status">
            {files.map((f) => f.name).join(", ")}
          </span>
        </div>
        <Label className="flex flex-col gap-2">
          Coleção de destino
          <Select value={target} onChange={(e) => setTarget(e.target.value)}>
            <option value="">Sem coleção</option>
            {collections.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>
        </Label>
        <Footer onClose={onClose}>
          <Button type="submit" disabled={!files.length}>
            Importar
          </Button>
        </Footer>
      </form>
    </Modal>
  );
};
