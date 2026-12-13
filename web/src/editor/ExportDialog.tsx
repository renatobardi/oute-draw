// Janela "Exportar imagem" (issue #19, print 05-editor-exportar). A prévia é o próprio SVG que
// gera o arquivo; a composição está em `exportImage.ts`.
import { ArrowUp, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { exportSvg, type CanvasEngine, type EngineElement } from "../engine";
import { withPngMetadata } from "../engine/brand";
import { Button, Dialog, Icon, Select, Switch } from "../ui/components";
import { cn } from "../ui/cn";
import { IconButton, useEscape } from "./Chrome";
import {
  ExportTooLargeError,
  composeSvg,
  fileName,
  paddingFor,
  pickElements,
  produce,
  type Composed,
  type ExportArea,
  type ExportBackground,
  type ExportDeps,
  type ExportFormat,
  type ExportScale,
} from "./exportImage";
import { slideName, slidesOf } from "./Presentation";

const FONT_URL = "/fonts/inter-latin-wght-normal.woff2";

const readAsDataURL = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });

/** A fonte do rodapé, baixada uma vez. Se falhar, o rodapé sai na fonte do sistema. */
let footerFont: Promise<string> | undefined;
const loadFooterFont = () =>
  (footerFont ??= fetch(FONT_URL)
    .then((r) => (r.ok ? r.blob() : Promise.reject(new Error(String(r.status)))))
    .then(readAsDataURL)
    .catch(() => {
      footerFont = undefined;
      return "";
    }));

const svgDataURL = (svg: string) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;

const raster = async (image: Composed): Promise<Blob> => {
  const img = new Image();
  img.src = svgDataURL(image.svg);
  await img.decode();
  const canvas = document.createElement("canvas");
  canvas.width = image.width;
  canvas.height = image.height;
  const context = canvas.getContext("2d");
  if (!context) throw new ExportTooLargeError();
  context.drawImage(img, 0, 0, image.width, image.height);
  const png = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!png) throw new ExportTooLargeError();
  return new Blob([withPngMetadata(new Uint8Array(await png.arrayBuffer()))], { type: "image/png" });
};

const pdf: ExportDeps["pdf"] = async (png, page) => {
  const { jsPDF } = await import("jspdf");
  const orientation = page.width >= page.height ? "landscape" : "portrait";
  const doc = new jsPDF({ unit: "px", format: [page.width, page.height], orientation, hotfixes: ["px_scaling"], compress: true });
  doc.addImage(await readAsDataURL(png), "PNG", 0, 0, page.width, page.height);
  return doc.output("blob");
};

const DEPS: ExportDeps = { raster, pdf };

const save = (blob: Blob, name: string) => {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};

const Segmented = <T extends string | number>({ label, value, options, onChange }: { label: string; value: T; options: [T, string][]; onChange: (v: T) => void }) => (
  <div className="flex flex-col gap-1.5">
    <span className="text-xs font-medium text-muted-foreground">{label}</span>
    <div role="radiogroup" aria-label={label} className="flex w-fit gap-0.5 rounded-lg bg-muted p-0.5">
      {options.map(([v, text]) => (
        <button
          key={v}
          type="button"
          role="radio"
          aria-checked={v === value}
          onClick={() => onChange(v)}
          className={cn(
            "h-8 rounded-control border px-2.5 text-sm transition",
            v === value ? "border-foreground/20 bg-background font-medium text-foreground shadow-sm" : "border-transparent bg-transparent text-muted-foreground hover:text-foreground",
          )}
        >
          {text}
        </button>
      ))}
    </div>
  </div>
);

interface Props {
  engine: CanvasEngine;
  title: string;
  slideOrder: string[];
  onClose: () => void;
}

export const ExportDialog = ({ engine, title, slideOrder, onClose }: Props) => {
  useEscape(true, onClose);

  // O desenho como estava quando a janela abriu: o que mudar depois não entra pela metade.
  const [source] = useState(() => {
    const elements = engine.elements().filter((e) => !e.isDeleted);
    const state = engine.appState();
    return { elements, appState: state, files: { ...engine.files() }, selected: elements.filter((e) => state.selectedElementIds[e.id]).map((e) => e.id) };
  });
  const slides = useMemo(() => slidesOf(source.elements, slideOrder), [source, slideOrder]);

  const [format, setFormat] = useState<ExportFormat>("png");
  const [scale, setScale] = useState<ExportScale>(2);
  const [background, setBackground] = useState<ExportBackground>("paper");
  const [margin, setMargin] = useState(true);
  const [footer, setFooter] = useState(true);
  const [areaKey, setAreaKey] = useState(source.selected.length ? "selection" : "board");
  const [image, setImage] = useState<Composed | null>(null);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const turn = useRef(0);

  const slideIndex = slides.findIndex((f) => `slide:${f.id}` === areaKey);
  const area = useMemo<ExportArea>(() => {
    if (areaKey === "selection") return { kind: "selection", ids: source.selected };
    if (areaKey.startsWith("slide:")) return { kind: "slide", id: areaKey.slice("slide:".length) };
    return { kind: "board" };
  }, [areaKey, source]);

  const render = useCallback(async (): Promise<Composed> => {
    const elements = pickElements<EngineElement>(source.elements, area);
    const frame = area.kind === "slide" ? source.elements.find((e) => e.id === area.id) : null;
    const padding = paddingFor(area, margin);
    const svg = await exportSvg({
      elements,
      appState: { ...source.appState, exportBackground: false, exportWithDarkMode: background === "dark" },
      files: source.files,
      exportPadding: padding.engine,
      exportingFrame: frame,
    });
    // O filtro do tema escuro vai no grupo da composição.
    svg.removeAttribute("filter");
    const width = Number(svg.getAttribute("width"));
    const height = Number(svg.getAttribute("height"));
    if (area.kind !== "slide") svg.setAttribute("overflow", "visible");
    return composeSvg({
      content: new XMLSerializer().serializeToString(svg),
      width,
      height,
      padding: padding.compose,
      background,
      footer: footer ? { title, date: new Date().toLocaleDateString("pt-BR"), font: await loadFooterFont() } : null,
    });
  }, [source, area, margin, background, footer, title]);

  useEffect(() => {
    const mine = ++turn.current;
    setImage(null);
    setError("");
    setStatus("");
    if (!source.elements.length) {
      setError("Não há nada para exportar.");
      return;
    }
    render()
      .then((next) => mine === turn.current && setImage(next))
      .catch(() => mine === turn.current && setError("Não foi possível gerar a prévia."));
  }, [render, source]);

  const preview = useMemo(() => (image ? svgDataURL(image.svg) : ""), [image]);

  const run = async (action: () => Promise<void>, fallback: string) => {
    setBusy(true);
    setError("");
    setStatus("");
    try {
      await action();
    } catch (e) {
      setError(e instanceof ExportTooLargeError ? e.message : fallback);
    } finally {
      setBusy(false);
    }
  };

  const download = () =>
    run(async () => {
      if (!image) return;
      const part = slideIndex >= 0 ? slideName(slides[slideIndex], slideIndex) : "";
      save(await produce(format, image, scale, DEPS), fileName(title, part, format));
    }, "Não foi possível exportar o desenho.");

  const copy = () =>
    run(async () => {
      if (!image) return;
      if (format === "svg") {
        // Como texto: é o que os navegadores aceitam e o que um editor de vetor cola.
        await navigator.clipboard.writeText(await (await produce("svg", image, scale, DEPS)).text());
      } else {
        // A promessa vai dentro do item: o navegador exige que a escrita comece no clique.
        await navigator.clipboard.write([new ClipboardItem({ "image/png": produce("png", image, scale, DEPS) })]);
      }
      setStatus("Copiado.");
    }, "Não foi possível copiar. O navegador pode ter bloqueado a área de transferência.");

  const areas: [string, string][] = [
    ["board", "Quadro inteiro"],
    ...(source.selected.length ? [["selection", `Seleção (${source.selected.length})`] as [string, string]] : []),
    ...slides.map((f, i) => [`slide:${f.id}`, `Slide: ${slideName(f, i)}`] as [string, string]),
  ];

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title="Exportar imagem"
      description="Margem automática e acabamento de apresentação. Sem marca d'água."
      className="max-h-[calc(100dvh-2rem)] w-[min(820px,calc(100%-1rem))]"
    >
      <IconButton label="Fechar" onClick={onClose} className="absolute right-4 top-4 size-8">
        <Icon icon={X} />
      </IconButton>
      <div className="flex flex-wrap gap-5">
        <div className="flex min-h-40 min-w-0 flex-[1_1_440px] items-center justify-center rounded-xl bg-muted p-4 max-sm:basis-full">
          {image ? (
            <img
              src={preview}
              alt="Prévia da imagem exportada"
              data-background={background}
              className={cn(
                "max-h-[50vh] max-w-full rounded-md shadow-sm",
                background === "transparent" && "bg-[repeating-conic-gradient(#e7e5e4_0_25%,#ffffff_0_50%)] bg-[length:14px_14px]",
              )}
            />
          ) : (
            !error && <span className="text-muted-foreground">Gerando prévia…</span>
          )}
        </div>
        <div className="flex flex-[1_1_240px] flex-col gap-3">
          <Segmented label="Formato" value={format} options={[["png", "PNG"], ["svg", "SVG"], ["pdf", "PDF"]]} onChange={setFormat} />
          <Segmented label="Escala" value={scale} options={[[1, "1x"], [2, "2x"], [3, "3x"]]} onChange={setScale} />
          <Segmented label="Fundo" value={background} options={[["paper", "Papel"], ["transparent", "Transparente"], ["dark", "Escuro"]]} onChange={setBackground} />
          {areas.length > 1 && (
            <label className="flex flex-col gap-1.5">
              <span className="text-xs font-medium text-muted-foreground">Área</span>
              <Select value={areaKey} onChange={(e) => setAreaKey(e.target.value)}>
                {areas.map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </Select>
            </label>
          )}
          <div className="flex items-center justify-between gap-2">
            <span>Margem automática</span>
            <Switch checked={margin} onCheckedChange={setMargin} label="Margem automática" />
          </div>
          <div className="flex items-center justify-between gap-2">
            <span>Rodapé com título e data</span>
            <Switch checked={footer} onCheckedChange={setFooter} label="Rodapé com título e data" />
          </div>
          {error && (
            <div role="alert" className="rounded-lg bg-destructive/10 px-3 py-2 text-destructive">
              {error}
            </div>
          )}
          <div className="mt-auto flex items-center justify-end gap-2">
            <span role="status" className="mr-auto text-xs text-muted-foreground">
              {status}
            </span>
            <Button variant="outline" disabled={!image || busy || format === "pdf"} title={format === "pdf" ? "Copiar vale para PNG e SVG" : undefined} onClick={() => void copy()}>
              Copiar
            </Button>
            <Button disabled={!image || busy} onClick={() => void download()}>
              <Icon icon={ArrowUp} />
              {/* Mesmo motivo de `Action` em controls.tsx. */}
              <span className="text-primary-foreground">Exportar</span>
            </Button>
          </div>
        </div>
      </div>
    </Dialog>
  );
};
