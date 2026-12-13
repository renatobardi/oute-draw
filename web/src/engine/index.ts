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
export { EngineCanvas, canvasColorFilter, exportBlob, exportCanvas, exportSvg, readSceneFile, restoreScene } from "./excalidraw";
export type { EngineCanvasProps } from "./excalidraw";
export { sceneToViewport, viewportToScene, type ViewState } from "./geometry";
