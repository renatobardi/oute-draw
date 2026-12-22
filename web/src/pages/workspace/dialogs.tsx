// Diálogos do workspace. As janelas de pergunta (confirmar, dar nome) vêm de `ui/dialogs.tsx`.
import { Upload } from "lucide-react";
import { useState } from "react";

import type { Collection } from "../../api";
import { cn } from "../../ui/cn";
import { Button, Icon, Label, Select } from "../../ui/components";
import { ConfirmDialog, Footer, Modal, NameDialog } from "../../ui/dialogs";

export { ConfirmDialog, Modal, NameDialog };

export type ExportFormat = "draw" | "excalidraw" | "drawio" | "vsdx" | "png" | "svg";

const FORMATS: { id: ExportFormat; label: string; hint: string }[] = [
  { id: "draw", label: "Arquivo do Draw (.draw)", hint: "Desenho completo, com as imagens." },
  { id: "excalidraw", label: "Outros quadros (.excalidraw)", hint: "Arquivo que outros quadros brancos abrem." },
  { id: "drawio", label: "draw.io (.drawio)", hint: "Formas, textos e setas editáveis no draw.io." },
  { id: "vsdx", label: "Visio (.vsdx)", hint: "Formas e setas para abrir no Visio." },
  { id: "png", label: "Imagem PNG", hint: "Fundo do papel, para colar em documentos." },
  { id: "svg", label: "Imagem SVG", hint: "Vetorial, amplia sem perder nitidez." },
];

/** Os formatos de outros programas: o editor os oferece numa lista só (#238). */
export const OTHER_FORMATS: ExportFormat[] = ["excalidraw", "drawio", "vsdx"];

export const ExportDialog = ({
  name,
  title = "Exportar desenho",
  formats,
  onPick,
  onClose,
}: {
  name: string;
  title?: string;
  /** Só estes formatos, na ordem da lista completa. Sem isto, todos. */
  formats?: ExportFormat[];
  onPick: (format: ExportFormat) => void;
  onClose: () => void;
}) => (
  <Modal title={title} description={name} onClose={onClose}>
    <div className="flex flex-col gap-2">
      {FORMATS.filter((f) => !formats || formats.includes(f.id)).map((f) => (
        <button
          key={f.id}
          type="button"
          className="rounded-xl px-3 py-2.5 text-left ring-1 ring-foreground/10 outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-focus-ring"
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
          <label className="cursor-pointer rounded-control border border-control-border px-3 py-1.5 text-sm font-medium hover:bg-muted has-focus-visible:ring-3 has-focus-visible:ring-focus-ring">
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
