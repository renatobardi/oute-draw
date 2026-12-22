// A aba Documento (issue #21): texto rico com figuras vivas do canvas, editado a várias mãos.
// Não há print desta tela em docs/design/draw-v1; ela segue o vocabulário e o DS (seções 1 e 2).
import Collaboration from "@tiptap/extension-collaboration";
import CollaborationCaret from "@tiptap/extension-collaboration-caret";
import { Placeholder } from "@tiptap/extensions";
import { EditorContent, ReactNodeViewRenderer, useEditor, useEditorState, type Editor } from "@tiptap/react";
import { Bold, Code, Download, Image as ImageIcon, Italic, Link as LinkIcon, List, ListOrdered, SquareCode, Strikethrough, Table, TextQuote, Trash2, type LucideIcon } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type SyntheticEvent } from "react";

import { PRESENCE_HEX } from "../dsl/colors.ts";
import { IconButton, useEscape } from "../editor/Chrome";
import { renderArea, type AreaSource } from "../editor/renderArea";
import type { EngineElement } from "../engine";
import { Button, Dialog, Icon, Input } from "../ui/components";
import "./document.css";
import { FigureView } from "./FigureView";
import { FigureContext, type FigureHost } from "./figureContext";
import { areaOf, figureElements, figureFor, type FigureRef } from "./figures";
import { markdownFile } from "./markdown";
import { printDocument, printSheet } from "./print";
import { DOC_FIELD, Figure, baseExtensions, figuresIn, type FigureAttrs } from "./schema";
import type { DocState, DocSync } from "./sync";

/** Cores de presença do DS (--presence-blue e --presence-sakura), em hex: é o que a extensão aceita. */
const CARET_COLORS = PRESENCE_HEX;

export interface FigureRequest {
  figure: FigureAttrs;
}

export interface DocumentPaneProps {
  /** Nulo enquanto o código do documento carrega. */
  sync: DocSync | null;
  state: DocState;
  canEdit: boolean;
  userName: string;
  dark: boolean;
  active: boolean;
  source: () => AreaSource;
  subscribe: FigureHost["subscribe"];
  slides: { id: string; name: string }[];
  /** O que está selecionado no canvas. */
  selected: EngineElement[];
  /** Figura mandada pelo menu do canvas; `onInserted` avisa que ela entrou. */
  request: FigureRequest | null;
  onInserted: () => void;
  fileName: string;
  onDownload: (blob: Blob, name: string) => void;
  onNotice: (message: string) => void;
}

export const DocumentPane = (p: DocumentPaneProps) =>
  p.sync && p.state === "ready" ? (
    <DocumentEditor {...p} sync={p.sync} />
  ) : (
    <p role="status" className="p-6 text-center text-muted-foreground">
      {p.state === "failed" ? "Não foi possível abrir o documento. Tentando de novo…" : "Abrindo o documento…"}
    </p>
  );

const LiveFigure = Figure.extend({
  addNodeView() {
    return ReactNodeViewRenderer(FigureView);
  },
});

/** O canvas escuta teclado e área de transferência no documento da página: o que é daqui não chega lá. */
const keepInside = (e: SyntheticEvent) => e.stopPropagation();

const DocumentEditor = (p: DocumentPaneProps & { sync: DocSync }) => {
  const { sync, canEdit, source, subscribe, dark, active, onNotice } = p;
  const [figureOpen, setFigureOpen] = useState(false);
  const [linkOpen, setLinkOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  const editor = useEditor(
    {
      editable: canEdit,
      extensions: [
        ...baseExtensions,
        LiveFigure,
        Placeholder.configure({ placeholder: "Escreva aqui. # e espaço abre um título, - e espaço uma lista." }),
        Collaboration.configure({ fragment: sync.doc.getXmlFragment(DOC_FIELD) }),
        CollaborationCaret.configure({
          provider: { awareness: sync.awareness },
          user: { name: p.userName, color: CARET_COLORS[sync.doc.clientID % CARET_COLORS.length] },
        }),
      ],
      editorProps: {
        attributes: { class: "doc-content mx-auto min-h-full w-full max-w-[760px] px-6 pb-32 pt-8 max-sm:px-4", "aria-label": "Documento", role: "textbox", "aria-multiline": "true" },
      },
    },
    [sync],
  );

  const host = useMemo<FigureHost>(() => ({ source, subscribe, dark, active }), [source, subscribe, dark, active]);

  const insertFigure = useCallback(
    (figure: FigureAttrs) => {
      // Depois do bloco onde está o cursor: a figura não parte um parágrafo nem apaga o que está marcado.
      const { $to } = editor.state.selection;
      const at = $to.depth ? $to.after(1) : $to.pos;
      editor.chain().insertContentAt(at, { type: "figure", attrs: figure }).focus().scrollIntoView().run();
    },
    [editor],
  );

  const { request, onInserted } = p;
  const handled = useRef<FigureRequest | null>(null);
  useEffect(() => {
    if (!request || handled.current === request) return;
    handled.current = request;
    insertFigure(request.figure);
    onInserted();
  }, [request, insertFigure, onInserted]);

  /** As figuras em claro, como estão no canvas agora; `null` é a que não existe mais. */
  const drawFigures = () => {
    const scene = source();
    return Promise.all(
      figuresIn(editor.getJSON()).map(async (figure) =>
        figureElements(scene.elements, figure).length
          ? (await renderArea(scene, areaOf(figure), { margin: false, background: "paper", footer: null })).svg
          : null,
      ),
    );
  };

  const run = async (action: (figures: (string | null)[]) => Promise<void> | void) => {
    if (busy) return;
    setBusy(true);
    try {
      const figures = await drawFigures();
      await action(figures);
      const gone = figures.filter((f) => !f).length;
      if (gone) onNotice(gone === 1 ? "Uma figura não existe mais no canvas e saiu sem imagem." : `${gone} figuras não existem mais no canvas e saíram sem imagem.`);
    } catch {
      onNotice("Não foi possível exportar o documento.");
    } finally {
      setBusy(false);
    }
  };
  const toMarkdown = () =>
    run((figures) => {
      const file = markdownFile(editor.getJSON(), figures);
      p.onDownload(file.blob, `${p.fileName}.${file.ext}`);
    });
  const toPdf = () => run((figures) => printDocument(printSheet(editor.getHTML(), figures), p.fileName));

  // Ctrl/Cmd+P na aba imprime o documento, não a tela do app.
  const pdfRef = useRef(toPdf);
  pdfRef.current = toPdf;
  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || e.key.toLowerCase() !== "p") return;
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat) void pdfRef.current();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [active]);

  return (
    <FigureContext.Provider value={host}>
      <div className="flex h-full min-h-0 flex-col" onKeyDown={keepInside} onKeyUp={keepInside} onCopy={keepInside} onCut={keepInside} onPaste={keepInside}>
        <div className="flex shrink-0 items-center gap-1 border-b border-border px-3 py-1.5">
          {/* Clicar num botão não tira o foco do texto: dá para continuar escrevendo. */}
          <div
            className="flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto"
            onMouseDown={(e) => (e.target as HTMLElement).closest("button") && e.preventDefault()}
          >
            {canEdit && <FormatBar editor={editor} onLink={() => setLinkOpen(true)} />}
          </div>
          {canEdit && (
            <Button size="sm" variant="secondary" onClick={() => setFigureOpen(true)}>
              <Icon icon={ImageIcon} />
              <span className="max-sm:sr-only">Inserir figura</span>
            </Button>
          )}
          <Button size="sm" variant="outline" disabled={busy} title="Baixar em Markdown" aria-label="Exportar em Markdown" onClick={() => void toMarkdown()}>
            <Icon icon={Download} className="max-sm:hidden" />
            <span className="max-sm:hidden">Markdown</span>
            <span className="sm:hidden">MD</span>
          </Button>
          <Button size="sm" variant="outline" disabled={busy} title="Abre a impressão: escolha Salvar como PDF" aria-label="Exportar em PDF" onClick={() => void toPdf()}>
            <Icon icon={Download} className="max-sm:hidden" />
            <span>PDF</span>
          </Button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto">
          <EditorContent editor={editor} className="h-full" />
        </div>
        {figureOpen && (
          <FigureDialog
            slides={p.slides}
            selected={p.selected}
            onClose={() => setFigureOpen(false)}
            onPick={(figure) => {
              setFigureOpen(false);
              insertFigure(figure);
            }}
          />
        )}
        {linkOpen && <LinkDialog editor={editor} onClose={() => setLinkOpen(false)} />}
      </div>
    </FigureContext.Provider>
  );
};

const BLOCKS: [string, string][] = [
  ["0", "Texto"],
  ["1", "Título 1"],
  ["2", "Título 2"],
  ["3", "Título 3"],
  ["4", "Título 4"],
];

const FormatBar = ({ editor, onLink }: { editor: Editor; onLink: () => void }) => {
  const on = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      level: String([1, 2, 3, 4].find((level) => e.isActive("heading", { level })) ?? 0),
      bold: e.isActive("bold"),
      italic: e.isActive("italic"),
      strike: e.isActive("strike"),
      code: e.isActive("code"),
      link: e.isActive("link"),
      bullets: e.isActive("bulletList"),
      numbers: e.isActive("orderedList"),
      quote: e.isActive("blockquote"),
      block: e.isActive("codeBlock"),
      table: e.isActive("table"),
    }),
  });
  const chain = () => editor.chain().focus();
  const tool = (label: string, icon: LucideIcon, pressed: boolean, onClick: () => void) => (
    <IconButton label={label} pressed={pressed} onClick={onClick} className="size-8">
      <Icon icon={icon} />
    </IconButton>
  );
  const tableAction = (label: string, onClick: () => void) => (
    <Button size="xs" variant="ghost" onClick={onClick}>
      {label}
    </Button>
  );
  const line = <span role="separator" className="mx-1 h-5 w-px shrink-0 bg-border" />;

  return (
    <>
      <select
        aria-label="Estilo do bloco"
        value={on.level}
        onChange={(e) => {
          const level = Number(e.target.value);
          if (level) chain().setHeading({ level: level as 1 | 2 | 3 | 4 }).run();
          else chain().setParagraph().run();
        }}
        className="h-8 shrink-0 rounded-xl border-0 bg-transparent px-2 text-sm hover:bg-accent focus-visible:outline-3 focus-visible:outline-ring"
      >
        {BLOCKS.map(([value, label]) => (
          <option key={value} value={value}>
            {label}
          </option>
        ))}
      </select>
      {line}
      {tool("Negrito", Bold, on.bold, () => chain().toggleBold().run())}
      {tool("Itálico", Italic, on.italic, () => chain().toggleItalic().run())}
      {tool("Riscado", Strikethrough, on.strike, () => chain().toggleStrike().run())}
      {tool("Código na linha", Code, on.code, () => chain().toggleCode().run())}
      {tool("Link", LinkIcon, on.link, onLink)}
      {line}
      {tool("Lista", List, on.bullets, () => chain().toggleBulletList().run())}
      {tool("Lista numerada", ListOrdered, on.numbers, () => chain().toggleOrderedList().run())}
      {tool("Citação", TextQuote, on.quote, () => chain().toggleBlockquote().run())}
      {tool("Bloco de código", SquareCode, on.block, () => chain().toggleCodeBlock().run())}
      {!on.table && tool("Inserir tabela", Table, false, () => chain().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run())}
      {on.table && (
        <>
          {line}
          {tableAction("+ Linha", () => chain().addRowAfter().run())}
          {tableAction("+ Coluna", () => chain().addColumnAfter().run())}
          {tableAction("− Linha", () => chain().deleteRow().run())}
          {tableAction("− Coluna", () => chain().deleteColumn().run())}
          {tool("Excluir tabela", Trash2, false, () => chain().deleteTable().run())}
        </>
      )}
    </>
  );
};

const FigureDialog = ({
  slides,
  selected,
  onPick,
  onClose,
}: {
  slides: DocumentPaneProps["slides"];
  selected: EngineElement[];
  onPick: (figure: FigureAttrs) => void;
  onClose: () => void;
}) => {
  useEscape(true, onClose);
  const choice = (key: string, label: string, hint: string, ref: FigureRef, caption: string) => (
    <li key={key}>
      <button type="button" onClick={() => onPick({ ...ref, caption })} className="flex w-full items-center justify-between gap-3 rounded-xl px-3 py-2 text-left hover:bg-accent focus-visible:outline-3 focus-visible:outline-ring">
        <span className="truncate">{label}</span>
        <span className="shrink-0 text-xs text-muted-foreground">{hint}</span>
      </button>
    </li>
  );
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title="Inserir figura" description="A figura acompanha o canvas: quando o desenho muda, ela muda no documento.">
      {slides.length || selected.length ? (
        <ul className="-mx-3 max-h-[50vh] overflow-y-auto">
          {selected.length > 0 && choice("selection", `Seleção do canvas (${selected.length})`, "Seleção", figureFor(selected), "")}
          {slides.map((s) => choice(s.id, s.name, "Slide", { source: "slide", ids: [s.id] }, s.name))}
        </ul>
      ) : (
        <p className="text-muted-foreground">Crie um slide no canvas (tecla F) ou selecione elementos lá e volte aqui.</p>
      )}
      <div className="mt-5 flex justify-end">
        <Button size="sm" variant="outline" onClick={onClose}>
          Cancelar
        </Button>
      </div>
    </Dialog>
  );
};

/** "exemplo.com" vira "https://exemplo.com"; o que já tem esquema, âncora ou caminho fica como está. */
const withScheme = (href: string) => (/^([a-z][a-z0-9+.-]*:|[#/])/i.test(href) ? href : `https://${href}`);

const LinkDialog = ({ editor, onClose }: { editor: Editor; onClose: () => void }) => {
  useEscape(true, onClose);
  const current = (editor.getAttributes("link").href as string | undefined) ?? "";
  const [href, setHref] = useState(current);
  const [error, setError] = useState("");
  const apply = () => {
    const url = href.trim();
    if (!url) return setError("Escreva o endereço.");
    const target = withScheme(url);
    const chain = editor.chain().focus();
    const marked = current || !editor.state.selection.empty;
    const ok = marked
      ? chain.extendMarkRange("link").setLink({ href: target }).run()
      : editor.can().setLink({ href: target }) && chain.insertContent({ type: "text", text: url, marks: [{ type: "link", attrs: { href: target } }] }).run();
    if (!ok) return setError("Este endereço não pode virar link.");
    onClose();
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title="Link">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          apply();
        }}
      >
        <Input autoFocus value={href} aria-label="Endereço" placeholder="https://" onChange={(e) => setHref(e.target.value)} />
        {error && (
          <p role="alert" className="mt-2 text-destructive">
            {error}
          </p>
        )}
        <div className="mt-5 flex justify-end gap-2">
          {current && (
            <Button
              type="button"
              size="sm"
              variant="destructive"
              className="mr-auto"
              onClick={() => {
                editor.chain().focus().extendMarkRange("link").unsetLink().run();
                onClose();
              }}
            >
              Tirar link
            </Button>
          )}
          <Button type="button" size="sm" variant="outline" onClick={onClose}>
            Cancelar
          </Button>
          <Button type="submit" size="sm">
            <span className="text-primary-foreground">Aplicar</span>
          </Button>
        </div>
      </form>
    </Dialog>
  );
};

export default DocumentPane;
