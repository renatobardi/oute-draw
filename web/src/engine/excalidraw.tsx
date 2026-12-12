// Adaptador do motor: o único arquivo de `web/src` que importa a biblioteca de desenho
// (`@excalidraw/excalidraw`). Traduz `CanvasEngine` para a API imperativa dela e esconde a UI dela.
import {
  CaptureUpdateAction,
  Excalidraw,
  TTDDialog,
  exportToBlob,
  exportToCanvas,
  exportToSvg,
  loadSceneOrLibraryFromBlob,
  newElementWith,
  reconcileElements,
  restoreElements,
  serializeAsJSON,
  useHandleLibrary,
} from "@excalidraw/excalidraw";
import "@excalidraw/excalidraw/index.css";
import "./engine.css";
import type { ExcalidrawElement, OrderedExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type { RemoteExcalidrawElement } from "@excalidraw/excalidraw/data/reconcile";
import type {
  AppState,
  BinaryFileData,
  BinaryFiles,
  Collaborator,
  ExcalidrawImperativeAPI,
  SocketId,
  ToolType,
} from "@excalidraw/excalidraw/types";
import { memo, useEffect, useMemo, useRef, useState } from "react";

import type {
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
} from "./types";

const ZOOM_MIN = 0.1;
const ZOOM_MAX = 8;

// Campos de estilo do elemento e os nomes que a biblioteca usa para o padrão de novos elementos.
const DEFAULT_KEYS: Record<keyof EngineStyle, string> = {
  strokeColor: "currentItemStrokeColor",
  backgroundColor: "currentItemBackgroundColor",
  fillStyle: "currentItemFillStyle",
  strokeWidth: "currentItemStrokeWidth",
  strokeStyle: "currentItemStrokeStyle",
  roundness: "currentItemRoundness",
  opacity: "currentItemOpacity",
  customData: "currentItemCustomData",
};

// Atalhos que a biblioteca já escuta; o comando do app dispara o mesmo evento de teclado.
const COMMAND_KEYS: Record<EngineCommand, { key: string; code?: string; ctrl?: boolean; shift?: boolean }> = {
  undo: { key: "z", code: "KeyZ", ctrl: true },
  redo: { key: "z", code: "KeyZ", ctrl: true, shift: true },
  duplicate: { key: "d", code: "KeyD", ctrl: true },
  delete: { key: "Delete", code: "Delete" },
  bringToFront: { key: "}", code: "BracketRight", ctrl: true, shift: true },
  bringForward: { key: "]", code: "BracketRight", ctrl: true },
  sendBackward: { key: "[", code: "BracketLeft", ctrl: true },
  sendToBack: { key: "{", code: "BracketLeft", ctrl: true, shift: true },
  group: { key: "g", code: "KeyG", ctrl: true },
  ungroup: { key: "G", code: "KeyG", ctrl: true, shift: true },
  selectAll: { key: "a", code: "KeyA", ctrl: true },
  copy: { key: "c", code: "KeyC", ctrl: true },
  zoomIn: { key: "=", code: "Equal", ctrl: true },
  zoomOut: { key: "-", code: "Minus", ctrl: true },
  zoomReset: { key: "0", code: "Digit0", shift: true },
};

const LAYER_COMMANDS: EngineCommand[] = ["bringToFront", "bringForward", "sendBackward", "sendToBack"];

const press = (cmd: EngineCommand) => {
  const k = COMMAND_KEYS[cmd];
  document.dispatchEvent(
    new KeyboardEvent("keydown", {
      key: k.key,
      code: k.code,
      ctrlKey: !!k.ctrl,
      shiftKey: !!k.shift,
      bubbles: true,
      cancelable: true,
    }),
  );
};

const asElements = (els: readonly unknown[]) => els as unknown as EngineElement[];
const asLib = (els: readonly EngineElement[]) => els as unknown as readonly ExcalidrawElement[];

/** Elementos vindos de fora (servidor, colaborador, modelo): completa os campos que faltam. */
export const restoreScene = (raw: unknown[]): EngineElement[] =>
  asElements(restoreElements(raw as ExcalidrawElement[], null));

const selectionOf = (ids: string[]) => Object.fromEntries(ids.map((id) => [id, true as const]));

/** Liga o contrato do motor à instância da biblioteca. */
/** Marca como apagados os elementos dados: o servidor recebe a remoção, e o histórico desfaz. */
const softDelete = (els: readonly ExcalidrawElement[]) =>
  els.map((el) => (el.isDeleted ? el : newElementWith(el, { isDeleted: true })));

/** Lê um arquivo de desenho (`.excalidraw` ou `.json`). Arquivos de biblioteca são recusados. */
export const readSceneFile = async (file: Blob) => {
  const res = await loadSceneOrLibraryFromBlob(file, null, null);
  if (res.type !== "application/vnd.excalidraw+json") throw new Error("Este arquivo não tem um desenho.");
  return { elements: asElements(res.data.elements), files: res.data.files as unknown as EngineFiles };
};

export interface EngineHooks {
  /** Abre o diálogo de texto para diagrama (o gatilho fica escondido no canvas). */
  openAi: () => void;
}

export const createEngine = (api: ExcalidrawImperativeAPI, hooks: EngineHooks): CanvasEngine => {
  const appState = () => api.getAppState() as unknown as EngineAppState;

  return {
    elements: () => asElements(api.getSceneElementsIncludingDeleted()),
    appState,
    files: () => api.getFiles() as unknown as EngineFiles,

    select(ids) {
      api.updateScene({
        appState: { selectedElementIds: selectionOf(ids) } as never,
        captureUpdate: CaptureUpdateAction.NEVER,
      });
    },

    setStyle(ids, style) {
      const { customData, ...rest } = style;
      const picked = new Set(ids);
      const patch = Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== undefined));
      const elements = api.getSceneElementsIncludingDeleted().map((el) => {
        if (!picked.has(el.id)) return el;
        const extra = customData ? { customData: { ...(el.customData ?? {}), ...customData } } : {};
        return newElementWith(el, { ...patch, ...extra } as Parameters<typeof newElementWith>[1]);
      });
      api.updateScene({ elements, captureUpdate: CaptureUpdateAction.IMMEDIATELY });
    },

    setDefaultStyle(style) {
      const patch: Record<string, unknown> = {};
      for (const [key, value] of Object.entries(style)) {
        if (value !== undefined) patch[DEFAULT_KEYS[key as keyof EngineStyle]] = value;
      }
      api.updateScene({ appState: patch as never, captureUpdate: CaptureUpdateAction.NEVER });
    },

    setTool(tool: EngineTool, locked = false) {
      api.setActiveTool({ type: tool as ToolType, locked });
    },

    zoomTo(zoom) {
      const s = api.getAppState();
      const value = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, zoom));
      // Keep the scene point at the centre of the viewport where it was.
      const cx = s.width / 2 / s.zoom.value - s.scrollX;
      const cy = s.height / 2 / s.zoom.value - s.scrollY;
      api.updateScene({
        appState: { zoom: { value }, scrollX: s.width / 2 / value - cx, scrollY: s.height / 2 / value - cy } as never,
        captureUpdate: CaptureUpdateAction.NEVER,
      });
    },

    zoomToFit() {
      api.scrollToContent(undefined, { fitToContent: true, animate: true, duration: 300 });
    },

    centerOn(sceneX, sceneY) {
      const s = api.getAppState();
      api.updateScene({
        appState: { scrollX: s.width / 2 / s.zoom.value - sceneX, scrollY: s.height / 2 / s.zoom.value - sceneY } as never,
        captureUpdate: CaptureUpdateAction.NEVER,
      });
    },

    setViewBackground(color) {
      api.updateScene({ appState: { viewBackgroundColor: color } as never, captureUpdate: CaptureUpdateAction.NEVER });
    },

    fitElement(id, animate) {
      const el = api.getSceneElements().find((e) => e.id === id);
      if (el) api.scrollToContent(el, { fitToViewport: true, viewportZoomFactor: 1, animate, duration: 350 });
    },

    command(cmd) {
      if (!LAYER_COMMANDS.includes(cmd)) {
        press(cmd);
        return;
      }
      // Layer changes move only the fractional index; bump the version of what moved, or the sync skips it.
      const before = new Map(api.getSceneElementsIncludingDeleted().map((el) => [el.id, el.index]));
      press(cmd);
      setTimeout(() => {
        const els = api.getSceneElementsIncludingDeleted();
        const moved = els.filter((el) => before.has(el.id) && before.get(el.id) !== el.index);
        if (!moved.length) return;
        const movedIds = new Set(moved.map((el) => el.id));
        api.updateScene({
          elements: els.map((el) => (movedIds.has(el.id) ? newElementWith(el, {}) : el)) as readonly OrderedExcalidrawElement[],
          captureUpdate: CaptureUpdateAction.IMMEDIATELY,
        });
      }, 60);
    },

    addElements(raw) {
      const added = restoreElements(raw as ExcalidrawElement[], null);
      api.updateScene({
        elements: [...api.getSceneElementsIncludingDeleted(), ...added] as readonly OrderedExcalidrawElement[],
        captureUpdate: CaptureUpdateAction.IMMEDIATELY,
      });
    },

    applyRemote(raw) {
      const remote = restoreElements(raw as ExcalidrawElement[], null);
      const merged = reconcileElements(
        api.getSceneElementsIncludingDeleted() as readonly OrderedExcalidrawElement[],
        remote as RemoteExcalidrawElement[],
        api.getAppState(),
      );
      api.updateScene({ elements: merged, captureUpdate: CaptureUpdateAction.NEVER });
      return asElements(remote);
    },

    addFiles(files: EngineFile[]) {
      api.addFiles(files as unknown as BinaryFileData[]);
    },

    setCollaborators(list: EngineCollaborator[]) {
      const map = new Map(
        list.map((c) => [
          c.id as SocketId,
          {
            id: c.id,
            socketId: c.id as SocketId,
            username: c.name,
            pointer: c.pointer,
            button: c.button,
            selectedElementIds: c.selectedElementIds,
            isInCall: c.isInCall,
            isMuted: c.isMuted,
          } as Collaborator,
        ]),
      );
      api.updateScene({ collaborators: map, captureUpdate: CaptureUpdateAction.NEVER });
    },

    setFrameRendering(opts) {
      api.updateFrameRendering(opts);
    },

    replaceScene(raw, files) {
      const current = api.getSceneElementsIncludingDeleted();
      const known = new Map(current.map((el) => [el.id, el.version]));
      const incoming = restoreElements(raw as ExcalidrawElement[], null);
      const incomingIds = new Set(incoming.map((el) => el.id));
      // The server keeps, for each id, the copy with the higher version (ties: lower nonce).
      // An incoming element must outrank the copy the scene already holds for its id, and
      // only one copy per id may be sent, or the live element is lost.
      const kept = incoming.map((el) => ({
        ...el,
        version: Math.max(el.version, known.get(el.id) ?? 0) + 1,
        versionNonce: Math.floor(Math.random() * 2 ** 31),
        updated: Date.now(),
      }));
      const gone = softDelete(current.filter((el) => !incomingIds.has(el.id)));
      api.updateScene({
        elements: [...gone, ...kept] as readonly OrderedExcalidrawElement[],
        captureUpdate: CaptureUpdateAction.IMMEDIATELY,
      });
      api.addFiles(files as unknown as BinaryFileData[]);
    },

    clear() {
      api.updateScene({
        elements: softDelete(api.getSceneElementsIncludingDeleted()) as readonly OrderedExcalidrawElement[],
        captureUpdate: CaptureUpdateAction.IMMEDIATELY,
      });
    },

    serialize() {
      return serializeAsJSON(api.getSceneElements(), api.getAppState() as never, api.getFiles(), "local");
    },

    openTextToDiagram() {
      hooks.openAi();
    },
  };
};

// ---------------------------------------------------------------- import / export

/** Exportações do desenho (PNG, SVG, canvas para PDF/PPTX). Só leem; nunca mudam a cena. */
export const exportBlob = (opts: EngineExportOptions & { mimeType: "image/png" | "image/svg+xml" }) =>
  exportToBlob({
    elements: asLib(opts.elements),
    appState: opts.appState as never,
    files: opts.files as unknown as BinaryFiles,
    exportPadding: opts.exportPadding,
    maxWidthOrHeight: opts.maxWidthOrHeight,
    mimeType: opts.mimeType,
  });

export const exportSvg = (opts: EngineExportOptions) =>
  exportToSvg({
    elements: asLib(opts.elements.filter((el) => !el.isDeleted)) as readonly never[],
    appState: opts.appState as never,
    files: opts.files as unknown as BinaryFiles,
    exportPadding: opts.exportPadding,
  });

export const exportCanvas = (
  opts: EngineExportOptions & { getDimensions: (w: number, h: number) => { width: number; height: number; scale: number } },
) =>
  exportToCanvas({
    elements: asLib(opts.elements) as readonly never[],
    appState: opts.appState as unknown as AppState,
    files: opts.files as unknown as BinaryFiles,
    exportingFrame: opts.exportingFrame as unknown as ExcalidrawElement | undefined,
    exportPadding: opts.exportPadding,
    getDimensions: opts.getDimensions,
  });

// ---------------------------------------------------------------- componente

export interface EngineCanvasProps {
  /** Cena inicial (carregada uma vez pelo editor). */
  initialData: { elements: unknown[]; appState: Record<string, unknown>; libraryItems: unknown[] };
  /** Quem só vê: sem edição, sem seleção de ferramentas de criação. */
  readOnly: boolean;
  collaborating: boolean;
  /** Texto para diagrama (IA). Desligado, o diálogo não aparece. */
  ai: { enabled: boolean; onTextSubmit: (prompt: string) => Promise<{ generatedResponse?: string; error?: Error }> };
  onReady: (engine: CanvasEngine | null) => void;
  onChange: (elements: readonly EngineElement[], appState: EngineAppState, files: EngineFiles) => void;
  onPointer: (p: { pointer: { x: number; y: number; tool: "pointer" | "laser" }; button: "up" | "down" }) => void;
  onLibraryChange: (items: unknown[]) => void;
}

/**
 * O canvas. A UI da biblioteca fica desligada (zen mode e canvasActions): quem desenha a barra,
 * o painel e o menu é o app, pelo `CanvasEngine`.
 */
export const EngineCanvas = memo(function EngineCanvas(props: EngineCanvasProps) {
  const [api, setApi] = useState<ExcalidrawImperativeAPI | null>(null);
  const latest = useRef(props);
  latest.current = props;

  const engine = useMemo(
    () =>
      api
        ? createEngine(api, {
            openAi: () => api.updateScene({ appState: { openDialog: { name: "ttd", tab: "text-to-diagram" } } as never }),
          })
        : null,
    [api],
  );
  useEffect(() => {
    latest.current.onReady(engine);
    return () => latest.current.onReady(null);
  }, [engine]);

  useHandleLibrary({ excalidrawAPI: api });

  const initialData = useMemo(
    () => ({
      elements: restoreScene(props.initialData.elements) as unknown as ExcalidrawElement[],
      appState: props.initialData.appState as never,
      libraryItems: props.initialData.libraryItems as never,
      scrollToContent: true,
    }),
    // The scene is read once; later changes come through the engine.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  return (
    <div className="engine-canvas">
      <Excalidraw
        excalidrawAPI={setApi}
        initialData={initialData}
        // The library always draws light: its dark theme inverts the canvas, so the app paints the dark paper itself.
        theme="light"
        viewModeEnabled={props.readOnly}
        isCollaborating={props.collaborating}
        aiEnabled={props.ai.enabled}
        langCode="pt-BR"
        autoFocus
        handleKeyboardGlobally
        UIOptions={{
          dockedSidebarBreakpoint: 0,
          canvasActions: {
            changeViewBackgroundColor: false,
            clearCanvas: false,
            export: false,
            loadScene: false,
            saveToActiveFile: false,
            saveAsImage: false,
            toggleTheme: false,
            searchMenu: false,
          } as never,
        }}
        onChange={(els, state, files) =>
          latest.current.onChange(asElements(els), state as unknown as EngineAppState, files as unknown as EngineFiles)
        }
        onPointerUpdate={(payload) =>
          latest.current.onPointer({
            pointer: payload.pointer as { x: number; y: number; tool: "pointer" | "laser" },
            button: payload.button,
          })
        }
        onLibraryChange={(items) => latest.current.onLibraryChange(items as unknown[])}
      >
        {props.ai.enabled && (
          <>
            {/* The app opens it through openDialog (openTextToDiagram), not through a library button. */}
            <TTDDialog onTextSubmit={props.ai.onTextSubmit as never} />
          </>
        )}
      </Excalidraw>
    </div>
  );
});
