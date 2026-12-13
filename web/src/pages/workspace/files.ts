// Entrada e saída de arquivos do workspace: importar (.draw e de outros quadros) e exportar.
import { ApiError, api, memberDoor, sceneApi } from "../../api";
import { pickAppState } from "../../editor/appState";
// Direto do adaptador, que não tem imports: o motor de canvas continua fora do workspace.
import { checkSize, readDrawing, toDrawDocument } from "../../engine/draw";
import type { ExportFormat } from "./dialogs";

const uploadEmbeddedFiles = async (sceneId: string, files: Record<string, { dataURL?: string }> | undefined) => {
  for (const [fileId, f] of Object.entries(files ?? {})) {
    if (!f?.dataURL) continue;
    const blob = await (await fetch(f.dataURL)).blob();
    const res = await fetch(`/api/scenes/${sceneId}/files/${fileId}`, {
      method: "PUT",
      headers: { "Content-Type": blob.type },
      body: blob,
    });
    if (!res.ok) throw new Error("upload failed");
  }
};

/**
 * Importing .draw and .excalidraw files; the latter is the migration path from other whiteboards.
 * A file is untrusted: the reader checks its size and content before anything is sent.
 */
export const importFiles = async (files: File[], collectionId: string | null) => {
  let ok = 0;
  const failed: string[] = [];
  for (const file of files) {
    try {
      checkSize(file.size);
      const { scene, slides } = readDrawing(await file.text());
      const { id } = await api.createScene({
        title: file.name.replace(/\.(draw|excalidraw|json)$/i, ""),
        collectionId,
        elements: scene.elements as unknown[],
        appState: pickAppState(scene.appState as object | undefined),
      });
      if (slides.length) await api.patchScene(id, { slideOrder: slides });
      await uploadEmbeddedFiles(id, scene.files as Record<string, { dataURL?: string }> | undefined);
      ok++;
    } catch {
      failed.push(file.name);
    }
  }
  return { ok, failed };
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
