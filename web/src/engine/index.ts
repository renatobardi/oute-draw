// Porta de entrada do motor de canvas. O app importa daqui, nunca da biblioteca de desenho.
export type {
  CanvasEngine,
  EngineArrowhead,
  EngineAppState,
  EngineCollaborator,
  EngineCommand,
  EngineElement,
  EngineExportOptions,
  EngineFile,
  EngineFiles,
  EngineStyle,
  EngineTextStyle,
  EngineTool,
  EngineViewport,
} from "./types";
export { EngineCanvas, canvasColor, elementBounds, exportBlob, exportCanvas, exportSvg, focusCanvasRoot, readSceneFile, restoreScene, settleImported } from "./excalidraw";
export type { EngineCanvasProps } from "./excalidraw";
export { blobToDataURL, drawPreview } from "./preview";
export { IS_MAC, commandKey, formatHint, type KeyCommand, type KeySpec, type ShortcutCommand } from "./keys";
export { arrangement, type Arrangement } from "./selection";
export { sceneToViewport, viewportToScene, type ViewState } from "./geometry";
export { glide } from "./glide";
