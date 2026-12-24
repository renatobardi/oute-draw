// A miniatura de um desenho, como aparece na lista do workspace: a do editor e a da importação são a mesma.
import { exportBlob } from "./excalidraw";
import type { EngineExportOptions } from "./types";

export const blobToDataURL = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result as string);
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });

/** O PNG da miniatura em data URL; `undefined` se não há o que mostrar ou se o desenho não pôde ser pintado. */
export const drawPreview = async ({ elements, appState, files }: Pick<EngineExportOptions, "elements" | "appState" | "files">): Promise<string | undefined> => {
  const visible = elements.filter((el) => !el.isDeleted);
  if (!visible.length) return undefined;
  try {
    return await blobToDataURL(
      await exportBlob({
        elements: visible,
        appState: { ...appState, exportBackground: true, exportWithDarkMode: false },
        files,
        maxWidthOrHeight: 480,
        mimeType: "image/png",
      }),
    );
  } catch {
    return undefined; // a preview is never worth failing a save for
  }
};
