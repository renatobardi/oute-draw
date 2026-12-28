// Janela "Exportar imagem" (issue #19, print 05-editor-exportar). A prévia é o próprio SVG que
// gera o arquivo; a composição está em `exportImage.ts`.
import { ArrowUp } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import type { CanvasEngine } from "../engine";
import { Button, Dialog, Icon, Segmented, SegmentedItem, Select, Switch } from "../ui/components";
import { cn } from "../ui/cn";
import { useEscape } from "./Chrome";
import {
  ExportTooLargeError,
  fileName,
  pickElements,
  produce,
  type Composed,
  type ExportArea,
  type ExportBackground,
  type ExportDeps,
  type ExportFormat,
  type ExportScale,
} from "./exportImage";
import { useCalm } from "../motion/calm";
import { calmSvg } from "../motion/svg";
import { flowRefusal } from "../motion/start";
import { onSlide } from "../motion/path";
import { slideName, slidesOf } from "./Presentation";
import { rasterPng, renderArea, svgDataURL } from "./renderArea";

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

const pdf: ExportDeps["pdf"] = async (png, page) => {
  const { jsPDF } = await import("jspdf");
  const orientation = page.width >= page.height ? "landscape" : "portrait";
  const doc = new jsPDF({ unit: "px", format: [page.width, page.height], orientation, hotfixes: ["px_scaling"], compress: true });
  doc.addImage(await readAsDataURL(png), "PNG", 0, 0, page.width, page.height);
  return doc.output("blob");
};

const DEPS: ExportDeps = { raster: rasterPng, pdf };

const save = (blob: Blob, name: string) => {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};

const Choice = <T extends string | number>({ label, value, options, onChange }: { label: string; value: T; options: [T, string][]; onChange: (v: T) => void }) => (
  <div className="flex flex-col gap-1.5">
    <span className="text-xs font-medium text-muted-foreground">{label}</span>
    <Segmented role="radiogroup" aria-label={label} className="w-fit">
      {options.map(([v, text]) => (
        <SegmentedItem key={v} role="radio" selected={v === value} aria-checked={v === value} onClick={() => onChange(v)}>
          {text}
        </SegmentedItem>
      ))}
    </Segmented>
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
  const [flow, setFlow] = useState(false);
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

  // O fluxo animado só existe no SVG: PNG e PDF saem da composição de sempre.
  const refusal = useMemo(() => {
    if (format !== "svg") return "";
    const slide = area.kind === "slide" ? slides.find((f) => f.id === area.id) : undefined;
    const picked = pickElements(source.elements, area);
    return flowRefusal(slide ? onSlide(picked, slide) : picked);
  }, [format, source, area, slides]);
  const moving = format === "svg" && flow && !refusal;

  const render = useCallback(async (): Promise<Composed> => {
    const stamp = footer ? { title, date: new Date().toLocaleDateString("pt-BR"), font: await loadFooterFont() } : null;
    return renderArea(source, area, { margin, background, footer: stamp, flow: moving });
  }, [source, area, margin, background, footer, title, moving]);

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

  const calm = useCalm();
  const preview = useMemo(() => (image ? svgDataURL(calm ? calmSvg(image.svg) : image.svg) : ""), [image, calm]);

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
    ["board", "Desenho inteiro"],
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
      <div className="flex flex-wrap gap-5">
        <div className="flex min-h-40 min-w-0 flex-[1_1_440px] items-center justify-center rounded-xl bg-muted p-4 max-sm:basis-full">
          {image ? (
            <img
              src={preview}
              alt="Prévia da imagem exportada"
              data-background={background}
              className={cn(
                "max-h-[50vh] max-w-full rounded-lg ring-1 ring-foreground/10",
                background === "transparent" && "bg-[repeating-conic-gradient(#e7e5e4_0_25%,#ffffff_0_50%)] bg-[length:14px_14px]",
              )}
            />
          ) : (
            !error && <span className="text-muted-foreground">Gerando prévia…</span>
          )}
        </div>
        <div className="flex flex-[1_1_240px] flex-col gap-3">
          <Choice label="Formato" value={format} options={[["png", "PNG"], ["svg", "SVG"], ["pdf", "PDF"]]} onChange={setFormat} />
          <Choice label="Escala" value={scale} options={[[1, "1x"], [2, "2x"], [3, "3x"]]} onChange={setScale} />
          <Choice label="Fundo" value={background} options={[["paper", "Papel"], ["transparent", "Transparente"], ["dark", "Escuro"]]} onChange={setBackground} />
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
          {format === "svg" && (
            <div className="flex items-center justify-between gap-2">
              <span className="flex min-w-0 flex-col">
                <span>Fluxo animado</span>
                <span className="text-xs text-muted-foreground">{refusal || "Pontos andam pelas setas quando o arquivo abre num navegador."}</span>
              </span>
              <Switch checked={flow && !refusal} disabled={!!refusal} onCheckedChange={setFlow} label="Fluxo animado" />
            </div>
          )}
          {error && (
            <div role="alert" className="rounded-lg bg-destructive/10 px-3 py-2 text-destructive-ink">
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
