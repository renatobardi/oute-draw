// Entrada e saída de arquivos do workspace: importar (.draw e de outros quadros) e exportar.
import { ApiError, api, memberDoor, sceneApi } from "../../api";
import { pickAppState } from "../../editor/appState";
// Direto do adaptador, que não tem imports: o motor de canvas continua fora do workspace.
import { checkSize, readDrawing, toDrawDocument } from "../../engine/draw";
import { previewIsCheap } from "../../engine/previewCost";
import type { SceneElement } from "../../formats/drawio-scene";
import type { ExportFormat } from "./dialogs";

const uploadEmbeddedFiles = async (sceneId: string, files: Record<string, { dataURL?: string }> | undefined) => {
  for (const [fileId, f] of Object.entries(files ?? {})) {
    if (!f?.dataURL) continue;
    const blob = await (await fetch(f.dataURL)).blob();
    // Pela porta do desenho: a recusa do servidor (por exemplo, a cota de imagens) chega com a frase dela.
    await sceneApi(memberDoor(sceneId)).putFile(fileId, blob);
  }
};

/**
 * Importing .draw and .excalidraw files; the latter is the migration path from other whiteboards.
 * A file is untrusted: the reader checks its size and content before anything is sent.
 */
const EXTENSION = /\.(draw|excalidraw|json|drawio|xml|png|svg|puml|plantuml|pu)$/i;

/** O que um arquivo vira: um desenho, ou um por página num arquivo do draw.io. */
interface Drawing {
  title: string;
  elements: unknown[];
  appState?: object;
  slides: string[];
  files?: Record<string, { dataURL?: string }>;
  notices: string[];
}

const drawingsOf = async (file: File): Promise<Drawing[]> => {
  checkSize(file.size);
  const title = file.name.replace(EXTENSION, "").replace(/\.drawio$/i, "");
  // Os leitores de fora e o motor de canvas só são baixados quando há o que importar.
  const { readForeign } = await import("../../formats/open");
  const foreign = await readForeign(file);
  if (!foreign) {
    const { scene, slides } = readDrawing(await file.text());
    const files = scene.files as Drawing["files"];
    return [{ title, elements: scene.elements as unknown[], appState: scene.appState as object | undefined, slides, files, notices: [] }];
  }
  if (foreign.kind === "plantuml") {
    const { applyCode } = await import("../../agent/apply");
    const out = await applyCode(foreign.source, []);
    if (!out.ok) throw new Error(`linha ${out.errors[0].line}: ${out.errors[0].message}`);
    return [{ title, elements: out.elements, slides: [], files: Object.fromEntries(out.files.map((f) => [f.id, f])), notices: out.warnings.map((w) => w.message) }];
  }
  const { settleImported } = await import("../../engine");
  return Promise.all(foreign.pages.map(async (page, i) => ({
    title: foreign.pages.length > 1 ? `${title} (${page.name || i + 1})` : title,
    elements: await settleImported(page.elements),
    slides: [],
    files: Object.fromEntries(page.files.map((f) => [f.id, f])),
    notices: page.warnings,
  })));
};

/**
 * A miniatura do desenho importado, para a lista mostrá-lo antes de alguém o abrir. Fica de fora o desenho
 * pesado, que travaria a aba no meio da importação: ganha a dele ao ser aberto. Uma falha aqui não desfaz
 * a importação.
 */
const savePreview = async (sceneId: string, drawing: Drawing) => {
  if (!previewIsCheap(drawing.elements, drawing.files)) return;
  try {
    const engine = await import("../../engine");
    const files = Object.entries(drawing.files ?? {}).flatMap(([id, f]) =>
      f?.dataURL ? [[id, { id, dataURL: f.dataURL, mimeType: /^data:([^;,]+)/.exec(f.dataURL)?.[1] ?? "image/png", created: Date.now() }]] : [],
    );
    const thumbnail = await engine.drawPreview({
      elements: engine.restoreScene(drawing.elements),
      appState: pickAppState(drawing.appState),
      files: Object.fromEntries(files),
    });
    if (thumbnail) await sceneApi(memberDoor(sceneId)).save({ elements: [], thumbnail });
  } catch {
    // Sem a miniatura, o desenho importado continua inteiro.
  }
};

/**
 * Importing .draw, .excalidraw, draw.io and PlantUML files. A file is untrusted: each reader
 * checks its size and content before anything is sent.
 */
export const importFiles = async (files: File[], collectionId: string | null) => {
  let ok = 0;
  const failed: string[] = [];
  const notices: string[] = [];
  for (const file of files) {
    try {
      for (const drawing of await drawingsOf(file)) {
        const { id } = await api.createScene({
          title: drawing.title,
          collectionId,
          elements: drawing.elements,
          appState: pickAppState(drawing.appState),
        });
        if (drawing.slides.length) await api.patchScene(id, { slideOrder: drawing.slides });
        await uploadEmbeddedFiles(id, drawing.files);
        await savePreview(id, drawing);
        notices.push(...drawing.notices.map((n) => `${drawing.title}: ${n}`));
        ok++;
      }
    } catch (e) {
      failed.push(e instanceof Error && e.message ? `${file.name} (${e.message.replace(/^Não foi possível abrir o arquivo: |\.$/g, "")})` : file.name);
    }
  }
  return { ok, failed, notices };
};

const toDataURL = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });

const save = (blob: Blob, name: string) => {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};

/** O mesmo arquivo sai do workspace e do menu do editor. */
export const exportForeign = async (format: "drawio" | "vsdx", elements: unknown[], files: Record<string, { id: string; dataURL: string; mimeType: string; created: number }>, title: string): Promise<Blob> => {
  const source = { elements: elements as SceneElement[], files, title };
  if (format === "drawio") {
    const { writeDrawio } = await import("../../formats/drawio-write");
    return new Blob([writeDrawio(source)], { type: "application/vnd.jgraph.mxfile" });
  }
  const { writeVsdx } = await import("../../formats/vsdx");
  return new Blob([writeVsdx(source) as BlobPart], { type: "application/vnd.ms-visio.drawing" });
};

/**
 * Baixa um desenho sem abrir o editor. Falta de qualquer imagem interrompe a exportação:
 * um arquivo incompleto não sai calado.
 */
export const exportScene = async (sceneId: string, title: string, format: ExportFormat) => {
  const door = sceneApi(memberDoor(sceneId));
  const { scene } = await door.load();
  const elements = (scene.elements as { isDeleted?: boolean; fileId?: string }[]).filter((e) => !e.isDeleted);
  if (!elements.length && (format === "png" || format === "svg")) throw new ApiError(0, "Não há nada para exportar.");
  const used = new Set(elements.map((e) => e.fileId).filter(Boolean));
  const files: Record<string, { id: string; dataURL: string; mimeType: string; created: number }> = {};
  for (const id of scene.fileIds) {
    if (!used.has(id)) continue;
    const blob = await door.getFile(id);
    files[id] = { id, dataURL: await toDataURL(blob), mimeType: blob.type, created: Date.now() };
  }
  const filename = `${title.replace(/[\\/:*?"<>|]+/g, "-").trim() || "desenho"}.${format}`;

  if (format === "drawio" || format === "vsdx") return save(await exportForeign(format, elements, files, title), filename);

  if (format === "draw" || format === "excalidraw") {
    const data = { type: "excalidraw", version: 2, source: location.origin, elements, appState: pickAppState(scene.appState), files };
    const content = format === "draw" ? toDrawDocument(data, scene.slideOrder) : data;
    save(new Blob([JSON.stringify(content, null, 2)], { type: "application/json" }), filename);
    return;
  }

  // O motor de canvas só é baixado para as imagens.
  const engine = await import("../../engine");
  const opts = {
    elements: engine.restoreScene(elements),
    appState: { ...pickAppState(scene.appState), exportBackground: true, exportWithDarkMode: false },
    files,
    exportPadding: 24,
  };
  if (format === "png") return save(await engine.exportBlob({ ...opts, mimeType: "image/png" }), filename);
  const svg = await engine.exportSvg(opts);
  save(new Blob([new XMLSerializer().serializeToString(svg)], { type: "image/svg+xml" }), filename);
};
