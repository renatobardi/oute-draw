// Porta de entrada do motor de canvas. O app importa daqui, nunca da biblioteca de desenho.
export type {
  CanvasEngine,
  EngineAppState,
  EngineCollaborator,
  EngineCommand,
  EngineElement,
  EngineExportOptions,
  EngineFile,
  EngineFiles,
  EngineStyle,
  EngineTool,
  EngineViewport,
} from "./types";
export { EngineCanvas, canvasColorFilter, exportBlob, exportCanvas, exportSvg, focusCanvasRoot, readSceneFile, restoreScene, settleImported } from "./excalidraw";
export type { EngineCanvasProps } from "./excalidraw";
export { IS_MAC, commandKey, formatHint, type KeyCommand, type KeySpec } from "./keys";
export { sceneToViewport, viewportToScene, type ViewState } from "./geometry";
