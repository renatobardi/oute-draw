// "Copiar como imagem" (issue #101): a mesma imagem da janela de exportar, então a seleção sem o
// slide sai cortada na borda dele. As dependências entram por parâmetro para o teste não precisar do motor.
import { copyArea, ExportTooLargeError, pickElements, tooLargeToRaster, type Composed, type ExportArea } from "./exportImage.ts";

export interface CopySource {
  elements: readonly { id: string; isDeleted: boolean; containerId?: unknown; frameId?: unknown }[];
}

export interface CopyDeps<S extends CopySource> {
  render: (source: S, area: ExportArea) => Promise<Composed>;
  raster: (image: Composed) => Promise<Blob>;
  /** Uma entrada por tipo; a promessa vai dentro do item porque o Safari exige que a escrita comece no clique. */
  write: (item: Record<string, Promise<Blob>>) => Promise<void>;
}

/** Copia e devolve o aviso para o usuário. */
export const copyImage = async <S extends CopySource>(
  format: "png" | "svg",
  selectedIds: readonly string[],
  source: S,
  deps: CopyDeps<S>,
): Promise<string> => {
  const area = copyArea(selectedIds);
  if (!pickElements(source.elements, area).length) return "Nada para copiar.";
  const image = deps.render(source, area);
  // O ClipboardItem rejeita com NotAllowedError, não com o erro da promessa: o motivo fica guardado aqui.
  let tooLarge = false;
  try {
    if (format === "png") {
      const png = image.then((img) => {
        if (tooLargeToRaster(img)) {
          tooLarge = true;
          throw new ExportTooLargeError();
        }
        return deps.raster(img);
      });
      await deps.write({ "image/png": png });
    } else {
      await deps.write({ "text/plain": image.then(({ svg }) => new Blob([svg], { type: "text/plain" })) });
    }
    return "Copiado.";
  } catch {
    if (tooLarge) return new ExportTooLargeError().message;
    return "Não foi possível copiar. O navegador pode ter bloqueado a área de transferência.";
  }
};
