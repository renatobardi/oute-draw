// Os três caminhos que trazem um desenho de fora para o editor: um arquivo `.draw`/`.excalidraw`
// (`readSceneFile`), um arquivo do draw.io ou um PlantUML (também dentro de `readSceneFile`) e os
// elementos de uma página importada (`settleImported`, que o workspace também chama). Todos passam
// pela migração da legenda antiga (#136, #153): desenho salvo antes do PR #134 abre com a legenda
// em contraste AA, qualquer que seja a porta de entrada.
//
// A biblioteca de desenho entra por `OpenLib`: o adaptador (`excalidraw.tsx`) passa a de verdade, e
// o teste passa uma de mentira, porque a biblioteca não carrega no Node.
import { migrateLegacyCaptions } from "../dsl/legacyCaption.ts";
import { resnapshot, type SceneElement } from "../formats/drawio-scene.ts";
import { readForeign } from "../formats/open.ts";
import { checkSize, readDrawing } from "./draw.ts";
import { safeElements } from "./safe.ts";
import type { EngineElement, EngineFiles } from "./types.ts";

type RestoreOptions = { refreshDimensions: boolean; repairBindings: boolean };

/** O que a biblioteca de desenho faz por estes caminhos. */
export type OpenLib = {
  /** `restoreElements(raw, null, options)`: completa o que falta nos elementos. */
  restore: (raw: readonly unknown[], options?: RestoreOptions) => readonly unknown[];
  /** `loadSceneOrLibraryFromBlob`: lê o JSON do desenho e diz se é desenho ou biblioteca. */
  loadScene: (blob: Blob) => Promise<{ type: string; data: { elements: readonly unknown[]; files: unknown } }>;
  /** Carrega as fontes dos textos, para o motor medi-los com a fonte de verdade. */
  loadFonts: (elements: readonly unknown[]) => Promise<void>;
};

/** Uma biblioteca de formas, pelo conteúdo: um desenho com o nome trocado não passa por uma. */
const isShapeLibrary = async (file: Blob) => {
  try {
    return JSON.parse(await file.text())?.type === "excalidrawlib";
  } catch {
    return false;
  }
};

const asElements = (els: readonly unknown[]) => els as unknown as EngineElement[];

/**
 * O texto solto centralizado e no meio é o único que o motor, ao medir outra largura, deixa em `x`, `y`: ele correria
 * para o lado. Aqui ele volta a ter o meio que o arquivo lhe deu. Os outros o motor segura pelo lado do alinhamento e
 * pelo alto, e com mais linhas na quebra dele crescem para baixo, como antes.
 */
const keepCentre = (before: SceneElement, after: SceneElement): SceneElement => {
  if (before.textAlign !== "center" || before.verticalAlign !== "middle" || before.autoResize === false) return after;
  return { ...after, x: before.x + (before.width - after.width) / 2, y: before.y + (before.height - after.height) / 2 };
};

export const createOpeners = (lib: OpenLib) => {
  /**
   * Elementos vindos de um arquivo de fora: o motor mede os textos com as fontes de verdade e
   * completa o que falta; o retrato que a exportação compara é tirado depois disso, já com a
   * legenda migrada.
   */
  const settleImported = async (imported: readonly unknown[]): Promise<EngineElement[]> => {
    const raw = safeElements(imported);
    await lib.loadFonts(lib.restore(raw));
    // O retrato de antes da medida: a biblioteca mexe nos elementos dela.
    const loose = new Map((raw as SceneElement[]).filter((el) => el.type === "text" && !el.containerId).map((el) => [el.id, { ...el }]));
    const restored = (lib.restore(raw, { refreshDimensions: true, repairBindings: true }) as SceneElement[]).map((el) => {
      const before = loose.get(el.id);
      return before ? keepCentre(before, el) : el;
    });
    return asElements(resnapshot(migrateLegacyCaptions(restored)));
  };

  /** Um arquivo do draw.io ou um PlantUML, já em elementos; `null` quando não é nenhum dos dois. */
  const readOtherFile = async (file: Blob) => {
    const foreign = await readForeign(file);
    if (!foreign) return null;
    if (foreign.kind === "plantuml") {
      const { applyCode } = await import("../agent/apply.ts");
      const out = await applyCode(foreign.source, []);
      if (!out.ok) throw new Error(`Não foi possível abrir o arquivo: linha ${out.errors[0].line}: ${out.errors[0].message}`);
      return {
        elements: asElements(migrateLegacyCaptions(lib.restore(safeElements(out.elements)) as Record<string, any>[])),
        files: Object.fromEntries(out.files.map((f) => [f.id, f])) as unknown as EngineFiles,
        slides: [] as string[],
        notices: out.warnings.map((w) => w.message),
      };
    }
    const [page, ...rest] = foreign.pages;
    const notices = [...page.warnings];
    if (rest.length) notices.push(`o arquivo tem ${rest.length + 1} páginas e só a primeira abriu aqui; importe pelo workspace para trazer todas`);
    return { elements: await settleImported(page.elements), files: Object.fromEntries(page.files.map((f) => [f.id, f])) as unknown as EngineFiles, slides: [] as string[], notices };
  };

  /**
   * Lê um arquivo de desenho (`.draw`, `.excalidraw` ou `.json`), tratado como não confiável.
   * Arquivos de biblioteca são recusados. `slides` é a ordem da apresentação que o `.draw` traz.
   */
  const readSceneFile = async (file: Blob) => {
    checkSize(file.size);
    const other = await readOtherFile(file);
    if (other) return other;
    const { scene, slides } = readDrawing(await file.text());
    // O arquivo é de fora: só os tipos de elemento do app chegam à biblioteca, na ida e na volta.
    scene.elements = safeElements(scene.elements as unknown[]);
    const blob = new Blob([JSON.stringify(scene)], { type: "application/json" });
    const res = await lib.loadScene(blob);
    if (res.type !== "application/vnd.excalidraw+json") throw new Error("Este arquivo não tem um desenho.");
    return { elements: asElements(migrateLegacyCaptions(safeElements(res.data.elements) as Record<string, any>[])), files: res.data.files as EngineFiles, slides, notices: [] as string[] };
  };

  /**
   * O desenho que há num arquivo solto sobre o canvas, com os elementos conferidos; `null` quando é só uma imagem ou uma
   * biblioteca de formas. A
   * biblioteca de desenho leria o arquivo sozinha e poria na cena o que houvesse nele, sem passar por `safeElements`.
   */
  const readDropped = async (file: Blob) => {
    if (!file.type.startsWith("image/")) return (await isShapeLibrary(file)) ? null : readSceneFile(file);
    if (!/^image\/(png|svg)/.test(file.type)) return null;
    // PNG e SVG podem trazer um desenho dentro, marcado com este tipo.
    const bytes = new TextDecoder("latin1").decode(await file.arrayBuffer());
    if (!bytes.includes("application/vnd.excalidraw+json")) return null;
    const { data } = await lib.loadScene(file);
    return { elements: asElements(migrateLegacyCaptions(safeElements(data.elements) as Record<string, any>[])), files: data.files as EngineFiles, slides: [] as string[], notices: [] as string[] };
  };

  return { readSceneFile, settleImported, readDropped };
};
