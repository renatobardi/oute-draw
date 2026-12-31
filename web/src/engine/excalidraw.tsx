// Adaptador do motor: o único arquivo de `web/src` que importa a biblioteca de desenho
// (`@excalidraw/excalidraw`). Traduz `CanvasEngine` para a API imperativa dela e esconde a UI dela.
import {
  CaptureUpdateAction,
  Excalidraw,
  convertToExcalidrawElements,
  exportToBlob,
  exportToCanvas,
  exportToSvg,
  getCommonBounds,
  loadSceneOrLibraryFromBlob,
  newElementWith,
  reconcileElements,
  restoreElements,
  serializeAsJSON,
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
import { memo, useEffect, useMemo, useRef, useState, type DragEvent } from "react";

import { placeTexts } from "./textStyle";
import { INK, SLIDE_FRAME } from "../dsl/colors.ts";
import { centerAction, centerKey } from "./center";
import { plainClipPaths } from "./clip";
import { brandSvg, shortcutAction, withPngMetadata } from "./brand";
import { darkColor, darkHooks } from "./dark";
import { migrateLegacyCaptions } from "../dsl/legacyCaption";
import { isAnnotation } from "../dsl/decompile";
import { inkOnFill, watchFill } from "../dsl/ink.ts";
import { toDrawDocument, toSceneElement } from "./draw";
import { createOpeners } from "./open";
import { allowedType, hasForeign, safeElements, safeLibrary } from "./safe";
import { IS_MAC, arrowReleasedElsewhere, commandKey, type ShortcutCommand } from "./keys";
import { isElementMenu, keepThroughRelease, layerUnit, withBoundText } from "./selection";
import { orderKeys } from "./order";
import { isoPaintOrder } from "./isoOrder";
import { followLifelines, type Lifelines } from "./lifelines";
import { followArrowLabels, type ArrowLabels } from "./arrowLabels";
import { followDiagram, type DiagramFollower } from "./diagram";
import { heldBindings, retargetToTiles, restoreBindings, type Held } from "./nodeBinding";
import { containerSizes, fontSizeAction, fontSizeKey, fontSizeStep, grownWithArrows, rebindAction, rebindKey } from "./rebind";
import { PresenceLayer, type PresenceBox, type PresenceScene } from "./Presence";
import { FlowLayer, type FlowScene } from "./Flow";
import { DIRECTION_KEYS, arrowPath, bottomOf, opensNameEditor, isFlowShape, isNextKey, liftAboveSheet, nextAllowed, nodeFrom, nodeOf, splitArrow, splitTarget, takenSides, type Direction, type FlowItem } from "./flow";
import { createPresenceStore, enginePresence, type PresenceStore } from "./presence";
import type {
  CanvasEngine,
  EngineAppState,
  EngineCollaborator,
  EngineElement,
  EngineExportOptions,
  EngineFile,
  EngineFiles,
  EngineTextStyle,
  EngineTool,
} from "./types";

/**
 * A cor com que o canvas pinta uma cor salva; as cores salvas continuam as do papel claro. A
 * interface usa nas amostras, para mostrar a cor que aparece no desenho.
 */
export const canvasColor = (theme: "light" | "dark", color: string) => (theme === "dark" ? darkColor(color) : color);

// Os ganchos de pintura que o build põe na biblioteca (`engine-assets.mjs`).
(globalThis as { __drawDark?: typeof darkHooks }).__drawDark = darkHooks;

// Padrões de quem desenha: tinta do DS, texto em Inter e traço limpo, no lugar dos da biblioteca.
// A família 6 é a que o build troca por Inter (`engine-assets.mjs`).
const DEFAULT_STYLE = { currentItemStrokeColor: INK, currentItemFontFamily: 6, currentItemRoughness: 0 };

const ZOOM_MIN = 0.1;
const ZOOM_MAX = 8;

// Atalhos que a biblioteca já escuta, por plataforma (`keys.ts`): o comando do app dispara o mesmo
// evento de teclado, com o modificador que o sistema usa.
const press = (cmd: ShortcutCommand) => {
  const k = commandKey(cmd, IS_MAC);
  document.dispatchEvent(
    new KeyboardEvent("keydown", {
      key: k.key,
      code: k.code,
      ctrlKey: !IS_MAC && !!k.mod,
      metaKey: IS_MAC && !!k.mod,
      shiftKey: !!k.shift,
      altKey: !!k.alt,
      bubbles: true,
      cancelable: true,
    }),
  );
};

const fire = (key: string) => document.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));

const MOD_KEY = IS_MAC ? "Meta" : "Control";

/** Ctrl/Cmd + seta e a soltura da tecla: o que a biblioteca espera para criar o nó ligado ao selecionado. */
const nextNode = (dir: Direction) => {
  const key = DIRECTION_KEYS[dir];
  document.dispatchEvent(new KeyboardEvent("keydown", { key, code: key, ctrlKey: !IS_MAC, metaKey: IS_MAC, bubbles: true, cancelable: true }));
  document.dispatchEvent(new KeyboardEvent("keyup", { key: MOD_KEY, code: IS_MAC ? "MetaLeft" : "ControlLeft", bubbles: true, cancelable: true }));
};

/** As formas selecionadas, como o motor as guarda. */
const selectedShapes = (lib: ExcalidrawImperativeAPI) => {
  const picked = lib.getAppState().selectedElementIds;
  return lib.getSceneElements().filter((el) => picked[el.id]) as unknown as FlowItem[];
};

const dialogIsOpen = () => !!document.querySelector("dialog[open], [data-modal]");

// O pedido de recálculo em curso: a ação registrada no motor o lê quando a tecla dela chega.
let rebinding: { ids: readonly string[]; capture: unknown } = { ids: [], capture: CaptureUpdateAction.EVENTUALLY };
const rebindArrows = (ids: readonly string[], capture: unknown) => {
  if (!ids.length) return;
  rebinding = { ids, capture };
  fire(rebindKey);
};

const asElements = (els: readonly unknown[]) => els as unknown as EngineElement[];

/**
 * O ponto único por onde elementos vindos de fora chegam à biblioteca: só os tipos da lista do app
 * (`safe.ts`), sem dado extra e sem link fora do aceito. Nada mais neste arquivo chama `restoreElements`.
 */
const restore = (raw: readonly unknown[], options?: { refreshDimensions: boolean; repairBindings: boolean }) =>
  restoreElements(safeElements(raw) as ExcalidrawElement[], null, options);
const asLib = (els: readonly EngineElement[]) => els as unknown as readonly ExcalidrawElement[];

/** Elementos vindos de fora (servidor, colaborador, modelo): completa os campos que faltam. */
export const restoreScene = (raw: unknown[]): EngineElement[] =>
  asElements(migrateLegacyCaptions(restore(raw)));

const selectionOf = (ids: string[]) => Object.fromEntries(ids.map((id) => [id, true as const]));

/** Liga o contrato do motor à instância da biblioteca. */
/** Marca como apagados os elementos dados: o servidor recebe a remoção, e o histórico desfaz. */
const softDelete = (els: readonly ExcalidrawElement[]) =>
  els.map((el) => (el.isDeleted ? el : newElementWith(el, { isDeleted: true })));

/**
 * Carrega as fontes dos textos. Sem o canvas montado (no workspace) nada as carregou ainda, e o motor
 * mediria com a fonte reserva do navegador: textos mais estreitos que o desenho, cortados. Ele não
 * publica o carregador; desenhar numa tela de 1 px passa por ele.
 */
const loadFonts = async (elements: readonly ExcalidrawElement[]) => {
  const texts = elements.filter((el) => el.type === "text");
  if (!texts.length) return;
  await exportToCanvas({ elements: texts as unknown as readonly never[], files: null, getDimensions: () => ({ width: 1, height: 1, scale: 1 }) });
};

const { readSceneFile, settleImported, readDropped } = createOpeners({
  restore: (raw, options) => restore(raw, options),
  loadScene: (blob) => loadSceneOrLibraryFromBlob(blob, null, null) as never,
  loadFonts: (elements) => loadFonts(elements as ExcalidrawElement[]),
});
export { readSceneFile, settleImported };

/** Converte Mermaid em elementos do motor; o conversor só é baixado no primeiro uso. */
const fromMermaid = async (source: string) => {
  const { parseMermaidToExcalidraw } = await import("@excalidraw/mermaid-to-excalidraw");
  // Aspas duplas dentro de rótulos quebram o leitor; a segunda tentativa usa aspas simples.
  const parsed = await parseMermaidToExcalidraw(source).catch(() => parseMermaidToExcalidraw(source.replace(/"/g, "'")));
  const elements = convertToExcalidrawElements(parsed.elements, { regenerateIds: true });
  return {
    elements: elements.map((el) => ({ ...el, roughness: 0, ...(el.type === "text" ? { fontFamily: 6 } : {}) })),
    files: Object.values(parsed.files ?? {}),
  };
};

/** Devolve o foco ao canvas: a biblioteca só trata copiar, colar e os atalhos com o foco ali. */
export const focusCanvasRoot = () => document.querySelector<HTMLElement>(".engine-canvas .excalidraw")?.focus({ preventScroll: true });

/**
 * `root` é o elemento do canvas; dele o motor acha o contêiner da biblioteca, onde põe o foco. A biblioteca
 * só trata copiar, colar e alguns atalhos com o foco ali: um botão do app ou um menu deixariam o comando sem efeito.
 */
export const createEngine = (
  api: ExcalidrawImperativeAPI,
  root: () => HTMLElement | null = () => null,
  presence: PresenceStore = createPresenceStore(),
  labels: ArrowLabels = followArrowLabels(),
  lifelines: Lifelines = followLifelines(),
  diagram: DiagramFollower = followDiagram(),
): CanvasEngine => {
  for (const cmd of ["alignCenterX", "alignCenterY"] as const) api.registerAction(centerAction(cmd) as never);
  api.registerAction(rebindAction(() => rebinding) as never);
  for (const step of ["increaseFontSize", "decreaseFontSize"] as const) api.registerAction(fontSizeAction(step) as never);
  const appState = () => api.getAppState() as unknown as EngineAppState;
  const focusCanvas = () => root()?.querySelector<HTMLElement>(".excalidraw")?.focus({ preventScroll: true });

  // Copiar: o evento de cópia é o da biblioteca, que grava o desenho selecionado na área de transferência
  // do sistema. Colar: o texto ou a imagem da área de transferência entra pela colagem da biblioteca.
  const copySelection = () => {
    focusCanvas();
    document.dispatchEvent(new ClipboardEvent("copy", { clipboardData: new DataTransfer(), bubbles: true, cancelable: true }));
  };

  const readClipboard = async (): Promise<DataTransfer> => {
    let items: ClipboardItems;
    try {
      items = await navigator.clipboard.read();
    } catch {
      throw new Error("Não foi possível ler a área de transferência. Confira a permissão do navegador.");
    }
    const dt = new DataTransfer();
    for (const item of items) {
      if (item.types.includes("text/plain")) {
        dt.setData("text/plain", await (await item.getType("text/plain")).text());
        continue;
      }
      const image = item.types.find((t) => t.startsWith("image/"));
      if (image) dt.items.add(new File([await item.getType(image)], "colado", { type: image }));
    }
    return dt;
  };

  // A colagem da biblioteca usa a última posição do ponteiro, e só aceita se houver canvas ali. Com um
  // ponto do clique direito, ela é levada para lá; se ali há painel, leva para o centro do canvas.
  const pointAt = (at: { x: number; y: number }) => {
    const box = root()?.getBoundingClientRect();
    const onCanvas = document.elementFromPoint(at.x, at.y) instanceof HTMLCanvasElement;
    const target = onCanvas || !box ? at : { x: box.left + box.width / 2, y: box.top + box.height / 2 };
    document.dispatchEvent(new PointerEvent("pointermove", { clientX: target.x, clientY: target.y, bubbles: true }));
  };

  const paste = async (at?: { x: number; y: number }) => {
    const dt = await readClipboard();
    if (!dt.types.length) throw new Error("A área de transferência não tem texto nem imagem para colar.");
    focusCanvas();
    if (at) pointAt(at);
    document.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
  };

  // Slide (quadro da biblioteca) com a margem da biblioteca, à volta da seleção e do texto preso a ela.
  // O slide entra antes do primeiro elemento envolvido, para que os elementos fiquem por cima dele.
  const wrapInFrame = () => {
    const picked = Object.keys(api.getAppState().selectedElementIds);
    const scene = api.getSceneElementsIncludingDeleted();
    const ids = withBoundText(scene, picked);
    const members = scene.filter((el) => !el.isDeleted && ids.has(el.id));
    if (!members.length || members.some((el) => el.type === "frame")) return;
    const PAD = 16;
    const [x1, y1, x2, y2] = getCommonBounds(members);
    const [frame] = restore(
      [
        {
          id: crypto.randomUUID(),
          type: "frame",
          name: null,
          x: x1 - PAD,
          y: y1 - PAD,
          width: x2 - x1 + PAD * 2,
          height: y2 - y1 + PAD * 2,
          angle: 0,
          strokeColor: SLIDE_FRAME,
          backgroundColor: "transparent",
          fillStyle: "solid",
          strokeWidth: 2,
          strokeStyle: "solid",
          roughness: 0,
          opacity: 100,
          roundness: null,
          frameId: null,
          groupIds: [],
          boundElements: null,
          link: null,
          locked: false,
          seed: Math.floor(Math.random() * 2 ** 31),
          version: 1,
          versionNonce: Math.floor(Math.random() * 2 ** 31),
          isDeleted: false,
          updated: Date.now(),
          index: null,
        },
      ],
    );
    const first = scene.findIndex((el) => ids.has(el.id));
    const elements = [
      ...scene.slice(0, first),
      frame,
      ...scene.slice(first).map((el) => (ids.has(el.id) ? newElementWith(el, { frameId: frame.id }) : el)),
    ];
    api.updateScene({
      elements: elements as readonly OrderedExcalidrawElement[],
      appState: { selectedElementIds: { [frame.id]: true } } as never,
      captureUpdate: CaptureUpdateAction.IMMEDIATELY,
    });
  };

  // Topo e fundo calculados aqui, não pela biblioteca: no Mac o atalho dela (Cmd+Alt+[ ou ]) casa com
  // duas ações e ela cancela os dois, e nos outros sistemas ela move só a seleção e deixa o slide para trás.
  // O índice fracionário decide a ordem; o bloco que se move mantém a ordem entre si.
  const restack = (toFront: boolean) => {
    const scene = api.getSceneElementsIncludingDeleted();
    const unit = layerUnit(scene, Object.keys(api.getAppState().selectedElementIds));
    const moved = orderKeys(scene as never, unit, toFront);
    if (!moved.size) return;
    const elements = scene
      .map((el) => (moved.has(el.id) ? newElementWith(el, { index: moved.get(el.id) as never }) : el))
      // Índice fracionário ordena por código de caractere, não pela ordem do idioma.
      .sort((a, b) => ((a.index as string) ?? "") < ((b.index as string) ?? "") ? -1 : 1);
    api.updateScene({ elements: elements as readonly OrderedExcalidrawElement[], captureUpdate: CaptureUpdateAction.IMMEDIATELY });
  };

  // Fonte e alinhamento: a biblioteca não tem atalho para escolher um valor. O texto é remedido por
  // ela (`restoreElements`), com a fonte já carregada, e posto de novo dentro da forma que o contém.
  const setTextStyle = async (ids: string[], style: EngineTextStyle) => {
    const patched = () => {
      const scene = api.getSceneElementsIncludingDeleted();
      const picked = withBoundText(scene, ids);
      const next = scene.map((el) =>
        el.type === "text" && !el.isDeleted && picked.has(el.id)
          ? // O texto quebrado volta ao original: a quebra é refeita para a largura e a fonte novas.
            newElementWith(el, { ...style, text: el.originalText } as never)
          : el,
      );
      return { scene, next, texts: next.filter((el, i) => el !== scene[i]) };
    };
    const before = patched();
    if (!before.texts.length) return;
    await loadFonts(before.texts);
    // Outra pessoa pode ter mexido enquanto a fonte carregava: parte da cena de agora.
    const { next, texts } = patched();
    const changed = new Set(texts.map((el) => el.id));
    const measured = new Map(
      restore(next, { repairBindings: true, refreshDimensions: true })
        .filter((el) => changed.has(el.id))
        .map((el) => [el.id, el]),
    );
    placeTexts(next as never, texts as never, measured as never, {
      patch: (el, update) => newElementWith(el as never, update as never) as never,
      show: (elements, captureUpdate) => api.updateScene({ elements, captureUpdate } as never),
      rebind: rebindArrows,
      capture: { now: CaptureUpdateAction.IMMEDIATELY as unknown, later: CaptureUpdateAction.EVENTUALLY as unknown },
    });
  };

  const engine: CanvasEngine = {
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

    setTextStyle,

    patchElements(patches, files, rebind = []) {
      if (!patches.size) return;
      const elements: readonly ExcalidrawElement[] = api.getSceneElementsIncludingDeleted().map((el) => {
        const patch = patches.get(el.id);
        return patch ? newElementWith(el, patch as Parameters<typeof newElementWith>[1]) : el;
      });
      // Quem muda de camada muda também de lugar na lista: a ordem da lista é a dos índices.
      const layered = [...patches.values()].some((p) => "index" in p);
      const sorted = layered ? [...elements].sort((a, b) => (((a.index as string) ?? "") < ((b.index as string) ?? "") ? -1 : 1)) : elements;
      api.addFiles(files as unknown as BinaryFileData[]);
      api.updateScene({ elements: sorted, captureUpdate: CaptureUpdateAction.IMMEDIATELY });
      rebindArrows(rebind, CaptureUpdateAction.EVENTUALLY);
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

    zoomToFit(room) {
      api.scrollToContent(undefined, { fitToContent: true, canvasOffsets: room, animate: true, duration: 300 });
    },

    centerOn(sceneX, sceneY) {
      const s = api.getAppState();
      api.updateScene({
        appState: { scrollX: s.width / 2 / s.zoom.value - sceneX, scrollY: s.height / 2 / s.zoom.value - sceneY } as never,
        captureUpdate: CaptureUpdateAction.NEVER,
      });
    },

    fitElement(id, animate, room) {
      const el = api.getSceneElements().find((e) => e.id === id);
      if (el) api.scrollToContent(el, { fitToViewport: true, viewportZoomFactor: room?.factor ?? 1, canvasOffsets: { bottom: room?.bottom ?? 0 }, animate, duration: 350 });
    },

    command(cmd) {
      focusCanvas();
      if (cmd === "wrapInFrame") wrapInFrame();
      else if (cmd === "bringToFront" || cmd === "sendToBack") restack(cmd === "bringToFront");
      else if (cmd === "alignCenterX" || cmd === "alignCenterY") {
        document.dispatchEvent(new KeyboardEvent("keydown", { key: centerKey(cmd), bubbles: true, cancelable: true }));
      }
      else press(cmd);
    },

    copy: copySelection,
    paste,

    addElements(raw) {
      const added = restore(raw);
      api.updateScene({
        elements: [...api.getSceneElementsIncludingDeleted(), ...added] as readonly OrderedExcalidrawElement[],
        captureUpdate: CaptureUpdateAction.IMMEDIATELY,
      });
    },

    applyRemote(raw) {
      const remote = restore(raw);
      labels.accept(remote);
      lifelines.accept(remote);
      diagram.accept(remote);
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
      // Cursor e seleção vão para a camada do app; o motor só recebe o que o rastro do laser usa.
      presence.set(list);
      const map = new Map(
        list.map((c) => [c.id as SocketId, { ...enginePresence(c), socketId: c.id as SocketId } as Collaborator]),
      );
      api.updateScene({ collaborators: map, captureUpdate: CaptureUpdateAction.NEVER });
    },

    setFrameRendering(opts) {
      api.updateFrameRendering(opts);
    },

    replaceScene(raw, files) {
      const current = api.getSceneElementsIncludingDeleted();
      const known = new Map(current.map((el) => [el.id, el.version]));
      const incoming = restore(raw);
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
      diagram.reset();
      api.updateScene({
        elements: [...gone, ...kept] as readonly OrderedExcalidrawElement[],
        captureUpdate: CaptureUpdateAction.IMMEDIATELY,
      });
      api.addFiles(files as unknown as BinaryFileData[]);
    },

    unlockAll() {
      const elements = api
        .getSceneElementsIncludingDeleted()
        .map((el) => (el.locked && !el.isDeleted ? newElementWith(el, { locked: false }) : el));
      api.updateScene({ elements, captureUpdate: CaptureUpdateAction.IMMEDIATELY });
    },

    clear() {
      api.updateScene({
        elements: softDelete(api.getSceneElementsIncludingDeleted()) as readonly OrderedExcalidrawElement[],
        captureUpdate: CaptureUpdateAction.IMMEDIATELY,
      });
    },

    serialize(format, slides) {
      const json = serializeAsJSON(api.getSceneElements(), api.getAppState() as never, api.getFiles(), "local");
      return format === "excalidraw" ? json : JSON.stringify(toDrawDocument(JSON.parse(json), slides), null, 2);
    },

    applyDiagram(model, files, remove) {
      const current = api.getSceneElementsIncludingDeleted();
      const old = new Map(current.map((el) => [el.id, el]));
      const gone = new Set(remove);
      const raw = model.map((el) => toSceneElement(el as Record<string, unknown>)) as unknown as ExcalidrawElement[];
      const incoming = restore(raw);
      const ids = new Set(incoming.map((el) => el.id));

      // Onde o diagrama anterior começava; sem anterior, o novo vai para o meio da tela.
      const before = current.filter((el) => gone.has(el.id) && !el.isDeleted);
      let dx = 0;
      let dy = 0;
      if (incoming.length) {
        const [minX, minY, maxX, maxY] = getCommonBounds(incoming);
        // Os nós ficam onde estavam: um título ou uma nota a mais não os empurra.
        const core = before.filter((el) => !isAnnotation(el));
        if (core.length) {
          const [x, y] = getCommonBounds(core);
          const [ix, iy] = getCommonBounds(incoming.filter((el) => !isAnnotation(el)));
          dx = x - ix;
          dy = y - iy;
        } else {
          const s = api.getAppState();
          dx = s.width / 2 / s.zoom.value - s.scrollX - (minX + maxX) / 2;
          dy = s.height / 2 / s.zoom.value - s.scrollY - (minY + maxY) / 2;
        }
      }

      const placed = incoming.map((el) => {
        const previous = old.get(el.id);
        // Setas feitas à mão que continuam presas a um nó seguem na lista dele.
        const hand = (previous?.boundElements ?? []).filter((b) => !gone.has(b.id) && !ids.has(b.id));
        return {
          ...el,
          x: el.x + dx,
          y: el.y + dy,
          boundElements: hand.length ? [...(el.boundElements ?? []), ...hand] : el.boundElements,
          // Mesma regra de `replaceScene`: o que entra tem que ganhar da cópia que já existe.
          version: Math.max(el.version, previous?.version ?? 0) + 1,
          versionNonce: Math.floor(Math.random() * 2 ** 31),
          updated: Date.now(),
        };
      });
      const kept = current.filter((el) => !ids.has(el.id)).map((el) => (gone.has(el.id) && !el.isDeleted ? newElementWith(el, { isDeleted: true }) : el));
      api.addFiles(files as unknown as BinaryFileData[]);
      diagram.reset();
      api.updateScene({
        elements: [...kept, ...placed] as readonly OrderedExcalidrawElement[],
        appState: { selectedElementIds: {}, selectedGroupIds: {} } as never,
        captureUpdate: CaptureUpdateAction.IMMEDIATELY,
      });
      if (!before.length && incoming.length) {
        api.scrollToContent(api.getSceneElements().filter((el) => ids.has(el.id)), { fitToViewport: true, viewportZoomFactor: 0.85, maxZoom: 1, animate: false } as never);
      }
    },

    async insertMermaid(source, signal) {
      const { elements, files } = await fromMermaid(source);
      if (signal?.aborted) return;
      if (!elements.length) throw new Error("O diagrama veio vazio.");
      const s = api.getAppState();
      const [minX, minY, maxX, maxY] = getCommonBounds(elements);
      const dx = s.width / 2 / s.zoom.value - s.scrollX - (minX + maxX) / 2;
      const dy = s.height / 2 / s.zoom.value - s.scrollY - (minY + maxY) / 2;
      api.addFiles(files);
      engine.addElements(elements.map((el) => ({ ...el, x: el.x + dx, y: el.y + dy })));
      const ids = elements.map((el) => el.id);
      engine.setTool("selection");
      engine.select(ids);
      api.scrollToContent(
        api.getSceneElements().filter((el) => ids.includes(el.id)),
        { fitToContent: true, animate: true, duration: 300 },
      );
    },
  };
  return engine;
};

// ---------------------------------------------------------------- import / export

/** Exportações do desenho (PNG, SVG, canvas para PDF/PPTX). Só leem; nunca mudam a cena. */
export const exportBlob = async (opts: EngineExportOptions & { mimeType: "image/png" }) => {
  const blob = await exportToBlob({
    elements: asLib(opts.elements),
    appState: opts.appState as never,
    files: opts.files as unknown as BinaryFiles,
    exportPadding: opts.exportPadding,
    maxWidthOrHeight: opts.maxWidthOrHeight,
    mimeType: opts.mimeType,
  });
  return new Blob([withPngMetadata(new Uint8Array(await blob.arrayBuffer()))], { type: opts.mimeType });
};

export const exportSvg = async (opts: EngineExportOptions) => {
  const elements = [...opts.elements.filter((el) => !el.isDeleted), ...(opts.clipFrames ?? []).map(hiddenFrame)];
  const svg = await exportToSvg({
    elements: asLib(elements) as readonly never[],
    appState: opts.appState as never,
    files: opts.files as unknown as BinaryFiles,
    exportPadding: opts.exportPadding,
    exportingFrame: opts.exportingFrame as unknown as ExcalidrawElement | undefined,
  } as Parameters<typeof exportToSvg>[0]);
  const frameIds = elements.filter((el) => el.type === "frame" || el.type === "magicframe").map((el) => el.id);
  const imageIds = elements.filter((el) => el.type === "image").map((el) => el.id);
  return brandSvg(plainClipPaths(svg, frameIds, imageIds));
};

/** Um slide que só recorta: apagado não é desenhado, e sem nome não ganha rótulo. */
const hiddenFrame = (frame: EngineElement) => ({ ...frame, isDeleted: true, name: "" });

/** A caixa do elemento na cena, já girada: `[x1, y1, x2, y2]`. */
export const elementBounds = (element: EngineElement): [number, number, number, number] => {
  const [x1, y1, x2, y2] = getCommonBounds(asLib([element]) as never);
  return [x1, y1, x2, y2];
};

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

/** O que a camada de presença lê da cena: a vista e a caixa de cada elemento. */
const presenceScene = (api: ExcalidrawImperativeAPI): PresenceScene => ({
  view: () => {
    const s = api.getAppState();
    return { scrollX: s.scrollX, scrollY: s.scrollY, zoom: s.zoom.value, width: s.width, height: s.height };
  },
  boxes: (ids) => {
    const boxes = new Map<string, PresenceBox>();
    if (!ids.size) return boxes;
    for (const el of api.getSceneElements()) {
      if (!ids.has(el.id)) continue;
      // Linha, seta e traço começam num ponto, não no canto: vale a caixa já girada.
      if ("points" in el) {
        const [x1, y1, x2, y2] = elementBounds(el as unknown as EngineElement);
        boxes.set(el.id, { x: x1, y: y1, width: x2 - x1, height: y2 - y1, angle: 0 });
      } else {
        boxes.set(el.id, { x: el.x, y: el.y, width: el.width, height: el.height, angle: el.angle });
      }
    }
    return boxes;
  },
  subscribe: (listener) => api.onChange(listener),
});

export interface EngineCanvasProps {
  /** Tema da interface. Só muda a pintura: elementos e cores salvas ficam como estão. */
  theme: "light" | "dark";
  /** Cena inicial (carregada uma vez pelo editor). */
  initialData: { elements: unknown[]; appState: Record<string, unknown>; libraryItems: unknown[] };
  /** Quem só vê: sem edição, sem seleção de ferramentas de criação. */
  readOnly: boolean;
  collaborating: boolean;
  onReady: (engine: CanvasEngine | null) => void;
  onChange: (elements: readonly EngineElement[], appState: EngineAppState, files: EngineFiles) => void;
  onPointer: (p: { pointer: { x: number; y: number; tool: "pointer" | "laser" }; button: "up" | "down" }) => void;
  onLibraryChange: (items: unknown[]) => void;
  /** A tecla `?`: a ajuda é do app. */
  onHelp: () => void;
  /** Ctrl/Cmd+K: a janela do link é do app, não da biblioteca. */
  onLink: () => void;
  /** O link de um elemento foi acionado. Quem abre, ou não, é o app: o motor nunca abre nada. */
  onLinkOpen: (link: string, pointerType: string) => void;
  /** Botão direito sobre o canvas: o menu de contexto é do app, não da biblioteca. */
  onContextMenu: (p: { x: number; y: number }) => void;
  /** Um arquivo de desenho foi solto sobre o canvas: o app o abre, como o do menu. A promessa recusa quando não dá para ler. */
  onOpenDropped: (scene: ReturnType<typeof readSceneFile>) => void;
}

/**
 * O canvas. A UI da biblioteca fica desligada (zen mode e canvasActions): quem desenha a barra,
 * o painel e o menu é o app, pelo `CanvasEngine`.
 */
export const EngineCanvas = memo(function EngineCanvas(props: EngineCanvasProps) {
  const [api, setApi] = useState<ExcalidrawImperativeAPI | null>(null);
  const latest = useRef(props);
  latest.current = props;

  const box = useRef<HTMLDivElement>(null);
  const pointerType = useRef("");
  const libraryMenuOpen = useRef(false);
  // A forma do texto em digitação, com o tamanho que ela tinha na última conferida.
  const typing = useRef<{ id: string; sizes: Map<string, string> } | null>(null);
  const engineRef = useRef<CanvasEngine | null>(null);
  const apiRef = useRef<ExcalidrawImperativeAPI | null>(null);
  apiRef.current = api;
  // O próximo nó em criação: a forma de origem e os ids que já existiam, para achar o que a biblioteca criou.
  const flow = useRef<{ source: FlowItem; before: Set<string> } | null>(null);
  const [presence] = useState(createPresenceStore);
  const [labels] = useState(followArrowLabels);
  const [lifelines] = useState(followLifelines);
  const [diagram] = useState(() => followDiagram());
  const scene = useMemo(() => (api ? presenceScene(api) : null), [api]);
  const engine = useMemo(
    () =>
      api
        ? createEngine(api, () => box.current, presence, labels, lifelines, diagram)
        : null,
    [api, presence, labels, lifelines, diagram],
  );
  engineRef.current = engine;
  useEffect(() => {
    latest.current.onReady(engine);
    return () => latest.current.onReady(null);
  }, [engine]);

  // Antes da biblioteca: os atalhos que abririam telas dela não chegam ao ouvinte dela.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest?.("input, textarea, select, [contenteditable=true]")) return;
      // Mac: Cmd+Alt+[ e ] são topo e fundo; a biblioteca cancela esses dois atalhos, então o app os trata.
      // Só com edição e sem janela aberta: em apresentação ou somente leitura, o atalho não muda nada.
      const dialogOpen = !!document.querySelector("dialog[open], [data-modal]");
      if (IS_MAC && !latest.current.readOnly && !dialogOpen && e.metaKey && e.altKey && (e.code === "BracketRight" || e.code === "BracketLeft")) {
        e.preventDefault();
        e.stopPropagation();
        if (!e.repeat) engineRef.current?.command(e.code === "BracketRight" ? "bringToFront" : "sendToBack");
        return;
      }
      // Tamanho de fonte: a ação da biblioteca, seguida do recálculo das setas (`rebind.ts`).
      const step = fontSizeStep(e);
      if (step && !latest.current.readOnly && !dialogOpen) {
        e.preventDefault();
        e.stopPropagation();
        fire(fontSizeKey(step));
        return;
      }
      // Próximo nó: Ctrl/Cmd + seta é da biblioteca. Quem só lê, ou com uma janela aberta, não muda o desenho atrás dela.
      if (isNextKey(e, IS_MAC)) {
        const lib = apiRef.current;
        const selected = lib ? selectedShapes(lib) : [];
        if (latest.current.readOnly || dialogOpen) {
          e.stopPropagation();
          e.preventDefault();
          return;
        }
        const node = nodeOf(selected);
        if (!flow.current && lib && node && nextAllowed({ readOnly: false, dialogOpen, selected })) {
          flow.current = { source: node, before: new Set(lib.getSceneElementsIncludingDeleted().map((el) => el.id)) };
          // Um nó do código se seleciona com as partes dele (nome, ícone), e a biblioteca só liga uma forma sozinha: a seleção
          // passa para a forma, e o atalho é refeito já com ela.
          if (selected.length > 1) {
            e.preventDefault();
            e.stopPropagation();
            lib.updateScene({ appState: { selectedElementIds: { [node.id]: true }, selectedGroupIds: {} } as never, captureUpdate: CaptureUpdateAction.NEVER });
            const dir = (Object.keys(DIRECTION_KEYS) as Direction[]).find((d) => DIRECTION_KEYS[d] === e.key) as Direction;
            setTimeout(() => nextNode(dir), 30);
          }
        }
        return;
      }
      const action = shortcutAction(e);
      if (!action) return;
      e.preventDefault();
      e.stopPropagation();
      if (action === "link" && !e.repeat && !latest.current.readOnly && !dialogOpen) latest.current.onLink();
      if (action === "help" && !e.repeat) latest.current.onHelp();
    };
    const onKeyUp = (e: KeyboardEvent) => {
      // Soltar Ctrl/Cmd é o que faz a biblioteca inserir o nó; depois dela, o texto do nó novo entra em edição.
      if ((e.key === "Control" || e.key === "Meta") && flow.current) {
        const made = flow.current;
        flow.current = null;
        setTimeout(() => finishNext(made), 0);
      }
      if (arrowReleasedElsewhere(e.key, e.target, !!document.querySelector("dialog[open], [data-modal]"))) e.stopPropagation();
    };
    // Soltar uma seta do teclado faz a biblioteca religar as setas selecionadas (#538). O retrato é tirado antes dela
    // (captura) e reposto depois (borbulha), no mesmo evento: o que ela solta ou troca não chega a ser salvo.
    let held: Held[] = [];
    const holdBindings = (e: KeyboardEvent) => {
      const lib = apiRef.current;
      held = e.key.startsWith("Arrow") && lib && !latest.current.readOnly ? heldBindings(lib.getSceneElements() as never, lib.getAppState().selectedElementIds) : [];
    };
    const releaseBindings = () => {
      const lib = apiRef.current;
      const elements = lib && held.length ? restoreBindings(lib.getSceneElementsIncludingDeleted() as never, held) : null;
      held = [];
      if (elements) lib!.updateScene({ elements: elements as never, captureUpdate: CaptureUpdateAction.EVENTUALLY });
    };
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("keyup", onKeyUp, true);
    window.addEventListener("keyup", holdBindings, true);
    window.addEventListener("keyup", releaseBindings);
    // A janela perdeu o foco com Ctrl apertado: o soltar não chega, e o próximo nó em curso não pode ficar preso.
    const onBlur = () => {
      flow.current = null;
    };
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("keyup", onKeyUp, true);
      window.removeEventListener("keyup", holdBindings, true);
      window.removeEventListener("keyup", releaseBindings);
      window.removeEventListener("blur", onBlur);
    };
  }, []);

  // Depois que a biblioteca criou o nó: ele entra no código se a origem era um nó do código (`nodeFrom`) e o texto abre em edição.
  const finishNext = (made: { source: FlowItem; before: Set<string> }) => {
    const lib = apiRef.current;
    if (!lib) return;
    const scene = lib.getSceneElementsIncludingDeleted() as unknown as FlowItem[];
    const added = scene.filter((el) => !made.before.has(el.id) && isFlowShape(el));
    if (!added.length) return;
    let working = scene;
    const patches = new Map<string, Record<string, unknown>>();
    for (const el of added) {
      const customData = nodeFrom(made.source, working);
      if (!customData) continue;
      patches.set(el.id, customData);
      working = working.map((w) => (w.id === el.id ? { ...w, customData } : w));
    }
    if (patches.size) {
      lib.updateScene({
        elements: lib.getSceneElementsIncludingDeleted().map((el) => (patches.has(el.id) ? newElementWith(el, { customData: patches.get(el.id) } as never) : el)),
        captureUpdate: CaptureUpdateAction.EVENTUALLY,
      });
    }
    fire("Enter");
  };

  // A forma arrastada que está sobre uma seta presa a duas formas: o alvo da divisão.
  const splitFor = (lib: ExcalidrawImperativeAPI) => {
    const state = lib.getAppState();
    const ids = Object.keys(state.selectedElementIds);
    if (latest.current.readOnly || !state.selectedElementsAreBeingDragged || ids.length !== 1) return null;
    const scene = lib.getSceneElementsIncludingDeleted() as unknown as FlowItem[];
    const shape = scene.find((el) => el.id === ids[0]);
    // Um grupo, uma forma travada ou a que já tem texto em edição não divide seta: só a forma solta.
    if (!shape || !isFlowShape(shape) || (shape.groupIds as unknown[] | undefined)?.length) return null;
    const arrow = splitTarget(shape, scene);
    return arrow ? { shape, arrow, scene } : null;
  };

  // Duplo clique no nome de um nó do código: a biblioteca entra no grupo e o texto fica selecionado; o Enter abre o editor (#485).
  // Depois do ouvinte da biblioteca (que está na raiz do React), por isso no `window`, em fase de bolha.
  useEffect(() => {
    const onDouble = () => {
      // Um tique depois: o estado da biblioteca já assentou, e um editor que o segundo duplo clique abriu não é aberto de novo.
      setTimeout(() => {
        const lib = apiRef.current;
        if (!lib || document.activeElement?.closest(".excalidraw-wysiwyg")) return;
        const state = lib.getAppState() as unknown as { editingGroupId?: unknown; editingTextElement?: unknown };
        const picked = lib.getAppState().selectedElementIds;
        const selected = lib.getSceneElements().filter((el) => picked[el.id]) as unknown as FlowItem[];
        if (!opensNameEditor({ readOnly: latest.current.readOnly, dialogOpen: dialogIsOpen(), editingGroupId: state.editingGroupId, editingText: !!state.editingTextElement, selected })) return;
        fire("Enter");
        // Até 760 px a folha Propriedades fica embaixo e pode cobrir o nome: sobe o desenho para o editor ficar à mostra.
        const s = lib.getAppState();
        const sheet = [...document.querySelectorAll<HTMLElement>('[data-fit-cover="sheet"]')].find((el) => el.getBoundingClientRect().width > 0);
        const bottom = s.offsetTop + (selected[0].y + selected[0].height + s.scrollY) * s.zoom.value;
        const lift = liftAboveSheet(bottom, sheet && matchMedia("(max-width: 760px)").matches ? sheet.getBoundingClientRect().top : null);
        if (lift > 0) lib.updateScene({ appState: { scrollY: s.scrollY - lift / s.zoom.value } as never });
      }, 0);
    };
    window.addEventListener("dblclick", onDouble);
    return () => window.removeEventListener("dblclick", onDouble);
  }, []);

  // Soltar a forma sobre a seta: A → forma → B, no mesmo passo do desfazer que a soltura. Antes da biblioteca fechar o arrasto.
  useEffect(() => {
    const onUp = () => {
      const lib = apiRef.current;
      const found = lib && splitFor(lib);
      if (!lib || !found) return;
      const out = splitArrow(found.arrow, found.shape, found.scene, crypto.randomUUID(), Math.floor(Math.random() * 2 ** 31));
      lib.updateScene({ elements: out.elements as never, captureUpdate: CaptureUpdateAction.EVENTUALLY });
      rebindArrows(out.rebind, CaptureUpdateAction.EVENTUALLY);
    };
    window.addEventListener("pointerup", onUp, true);
    return () => window.removeEventListener("pointerup", onUp, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const flowScene = useMemo<FlowScene | null>(
    () =>
      api
        ? {
            view: () => {
              const s = api.getAppState();
              return { scrollX: s.scrollX, scrollY: s.scrollY, zoom: s.zoom.value };
            },
            shape: () => {
              const s = api.getAppState() as unknown as Record<string, unknown> & ReturnType<typeof api.getAppState>;
              const busy = s.selectedElementsAreBeingDragged || s.resizingElement || s.newElement || s.editingTextElement || s.editingLinearElement || s.contextMenu;
              if (latest.current.readOnly || busy || dialogIsOpen() || s.activeTool.type !== "selection") return null;
              const one = nodeOf(selectedShapes(api));
              if (!one || one.locked) return null;
              const all = api.getSceneElements() as unknown as FlowItem[];
              return { x: one.x, y: one.y, width: one.width, height: one.height, taken: takenSides(one, all), bottom: bottomOf(one, all) };
            },
            hint: () => {
              const found = splitFor(api);
              return found ? arrowPath(found.arrow) : null;
            },
            subscribe: (listener) => api.onChange(listener),
          }
        : null,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [api],
  );

  const initialData = useMemo(
    () => ({
      elements: restoreScene(props.initialData.elements) as unknown as ExcalidrawElement[],
      appState: { ...DEFAULT_STYLE, ...props.initialData.appState } as never,
      libraryItems: safeLibrary(props.initialData.libraryItems) as never,
      scrollToContent: true,
    }),
    // The scene is read once; later changes come through the engine.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  // Digitar numa forma a faz crescer sem passar por nenhuma ação: as setas são recalculadas aqui, também
  // na última mudança, a de quando a edição termina.
  const followTyping = (elements: readonly EngineElement[], editing: { containerId?: string | null } | null) => {
    const now = typing.current;
    if (now) {
      const ids = grownWithArrows(now.sizes, elements.filter((el) => el.id === now.id) as never);
      if (ids.length) {
        now.sizes = containerSizes(elements.filter((el) => el.id === now.id) as never);
        queueMicrotask(() => rebindArrows(ids, CaptureUpdateAction.EVENTUALLY));
      }
    }
    const id = editing?.containerId ?? null;
    if (!id) typing.current = null;
    else if (now?.id !== id) typing.current = { id, sizes: containerSizes(elements.filter((el) => el.id === id) as never) };
  };

  // O que acompanha a peça que andou: o que está dentro do quadro de um grupo, o traçado das ligações do código e o
  // rótulo das setas (`diagram.ts`, `arrowLabels.ts`). Num arrasto entra no mesmo passo do desfazer que ele: enquanto a mão
  // arrasta e, por fim, quando solta, antes de a biblioteca registrar o passo (`EVENTUALLY`). Fora de um arrasto (teclado,
  // alinhar) o passo já foi registrado: o acerto não entra no histórico (`NEVER`), e o desfazer do movimento o refaz ao
  // contrário. Com `EVENTUALLY` ali, o desfazer da ação seguinte o devolvia ao lugar antigo (#483).
  // Durante o arrasto só se guarda que setas em cotovelo da biblioteca ela tem de recalcular; o recálculo é ao soltar.
  const toRebind = useRef(new Set<string>());
  const settle = (when: "drag" | "drop" | "rest") => {
    const lib = apiRef.current;
    if (!lib || latest.current.readOnly) return;
    const captureUpdate = when === "rest" ? CaptureUpdateAction.NEVER : CaptureUpdateAction.EVENTUALLY;
    const apply = (patches: ReadonlyMap<string, object>) =>
      patches.size && lib.updateScene({ elements: lib.getSceneElementsIncludingDeleted().map((el) => (patches.has(el.id) ? newElementWith(el, patches.get(el.id) as never) : el)), captureUpdate });
    const { patches, edges, rebind } = diagram.behind(lib.getSceneElementsIncludingDeleted(), when === "rest", when === "drop");
    apply(patches);
    for (const id of rebind) toRebind.current.add(id);
    if (when === "drag") return;
    if (toRebind.current.size) {
      const ids = [...toRebind.current];
      toRebind.current.clear();
      rebindArrows(ids, captureUpdate);
      apply(diagram.redraw(lib.getSceneElementsIncludingDeleted()));
    }
    apply(labels.behind(lib.getSceneElementsIncludingDeleted(), edges));
  };
  const settleRef = useRef(settle);
  settleRef.current = settle;
  useEffect(
    () =>
      api?.onPointerUp(() => {
        const { newElement, editingTextElement } = api.getAppState();
        if (!newElement && !editingTextElement) settleRef.current("drop");
      }),
    [api],
  );
  const settleMoved = (state: { cursorButton?: string; editingTextElement?: unknown; newElement?: unknown; selectedElementsAreBeingDragged?: boolean }) => {
    if (state.editingTextElement || state.newElement) return;
    if (state.cursorButton !== "down") queueMicrotask(() => settleRef.current("rest"));
    else if (state.selectedElementsAreBeingDragged) queueMicrotask(() => apiRef.current?.getAppState().cursorButton === "down" && settleRef.current("drag"));
  };

  // Sequência (#415): o participante que andou leva a linha de vida e as mensagens. O que vai junto é consequência da
  // posição dele e não entra no histórico (`NEVER`; a biblioteca não absorve a mudança ainda não registrada): o desfazer
  // e o refazer movem o participante, e isto o acompanha de novo. Com `EVENTUALLY`, o desfazer de outra ação os devolvia.
  // Sem atalho por identidade da lista: o empurrão pelas setas do teclado muda os elementos no lugar.
  const settleLifelines = (elements: readonly EngineElement[]) => {
    const lib = apiRef.current;
    if (latest.current.readOnly || !lib) return;
    const moves = lifelines.behind(elements);
    if (!moves.size) return;
    lib.updateScene({
      elements: lib.getSceneElementsIncludingDeleted().map((el) => {
        const patch = moves.get(el.id);
        return patch ? newElementWith(el, patch as never) : el;
      }),
      captureUpdate: CaptureUpdateAction.NEVER,
    });
  };

  // Vista isométrica (#447): quem está mais perto da tela é pintado depois. O editor não reordena sozinho depois de
  // arrastar, colar, duplicar ou desfazer; os blocos trocam entre si os índices que já tinham, quando a mão solta.
  // Sem passo próprio no desfazer.
  const settlePaint = (elements: readonly EngineElement[], state: { cursorButton?: string; editingTextElement?: unknown; newElement?: unknown }) => {
    if (latest.current.readOnly || state.cursorButton === "down" || state.editingTextElement || state.newElement) return;
    if (!isoPaintOrder(elements as never).size) return;
    queueMicrotask(() => {
      const keys = api && isoPaintOrder(api.getSceneElementsIncludingDeleted() as never);
      if (!api || !keys?.size) return;
      const elements = api
        .getSceneElementsIncludingDeleted()
        .map((el) => (keys.has(el.id) ? newElementWith(el, { index: keys.get(el.id) as never }) : el))
        .sort((a, b) => (((a.index as string) ?? "") < ((b.index as string) ?? "") ? -1 : 1));
      api.updateScene({ elements: elements as readonly OrderedExcalidrawElement[], captureUpdate: CaptureUpdateAction.EVENTUALLY });
    });
  };

  // Ctrl+A e arrastar: a biblioteca religa as pontas das setas ao nome do nó, que está a poucos pixels do
  // quadrado (#402). A ligação volta para o quadrado e a ponta é recalculada. Sem passo próprio no desfazer.
  const scanned = useRef<readonly EngineElement[] | null>(null);
  const settleBindings = (elements: readonly EngineElement[], state: { cursorButton?: string; editingTextElement?: unknown; newElement?: unknown }) => {
    if (latest.current.readOnly || state.cursorButton === "down" || state.editingTextElement || state.newElement || scanned.current === elements) return;
    scanned.current = elements;
    if (!retargetToTiles(elements as never)) return;
    queueMicrotask(() => {
      const now = api && retargetToTiles(api.getSceneElementsIncludingDeleted() as never);
      if (!api || !now) return;
      api.updateScene({ elements: now.elements as never, captureUpdate: CaptureUpdateAction.EVENTUALLY });
      rebindArrows(now.tiles, CaptureUpdateAction.EVENTUALLY);
    });
  };

  // A trama trocada à mão (painel, "colar estilo", desfazer) leva junto a tinta de dentro (#425): sem isso o nome claro do
  // quadro Forte sumia na hachura. É consequência da trama, como a linha de vida: não entra no histórico.
  const fills = useRef<ReturnType<typeof watchFill> | null>(null);
  const settleInk = (elements: readonly EngineElement[]) => {
    const changed = (fills.current ??= watchFill())(elements as never);
    if (latest.current.readOnly || !changed.size) return;
    queueMicrotask(() => {
      const lib = apiRef.current;
      if (!lib) return;
      const now = lib.getSceneElementsIncludingDeleted();
      const { patches, files } = inkOnFill(now as never, changed);
      if (!patches.size) return;
      lib.addFiles(files as unknown as BinaryFileData[]);
      lib.updateScene({
        elements: now.map((el) => {
          const patch = patches.get(el.id);
          return patch ? newElementWith(el, patch as never) : el;
        }),
        captureUpdate: CaptureUpdateAction.NEVER,
      });
    });
  };

  // Abre o menu do app. `buttons` diz se o botão (ou o dedo) ainda está apertado.
  const openMenu = (at: { x: number; y: number }, buttons: number) => {
    latest.current.onContextMenu(at);
    const elementMenu = () =>
      isElementMenu((api?.getAppState() as unknown as { contextMenu?: { items?: unknown[] } | null } | undefined)?.contextMenu?.items);
    const select = (selectedElementIds: object) =>
      api?.updateScene({ appState: { selectedElementIds } as never, captureUpdate: CaptureUpdateAction.NEVER });
    // Em somente leitura a biblioteca limpa a seleção quando o botão é solto: ela é reposta.
    if (api && latest.current.readOnly) {
      keepThroughRelease(window, buttons, () => api.getAppState().selectedElementIds, (kept) => {
        if (elementMenu()) select(kept);
      });
    }
    // Depois da biblioteca, que escolhe o menu do elemento ou o do canvas com o acerto dela. O menu do
    // canvas deixa a seleção antiga: ali a seleção é limpa (ver `isElementMenu`).
    setTimeout(() => {
      if (api && !elementMenu() && Object.keys(api.getAppState().selectedElementIds).length) select({});
    }, 0);
  };

  // No toque longo a biblioteca abre o menu dela chamando a própria função, sem evento `contextmenu`
  // do navegador (iOS e iPadOS não emitem um). O menu do app abre quando o dela aparece depois de um toque.
  const followLibraryMenu = (menu: { top: number; left: number } | null) => {
    const opened = !!menu && !libraryMenuOpen.current;
    libraryMenuOpen.current = !!menu;
    const origin = box.current?.querySelector(".excalidraw-container")?.getBoundingClientRect();
    if (opened && origin && pointerType.current === "touch") openMenu({ x: origin.left + menu.left, y: origin.top + menu.top }, 1);
  };

  // Um arquivo solto no canvas: o desenho que houver nele entra pelo app, conferido; a imagem e a biblioteca de formas seguem
  // para a biblioteca de desenho, num segundo evento, porque saber o que o arquivo traz pede lê-lo: o nome não basta.
  const toLibrary = useRef(false);
  const onDrop = (e: DragEvent) => {
    const files = [...e.dataTransfer.files];
    if (toLibrary.current || !files.length) return;
    e.preventDefault();
    e.stopPropagation();
    if (latest.current.readOnly) return;
    const { target, clientX, clientY } = e;
    const scene = readDropped(files[0]);
    const passOn = () => {
      const dataTransfer = new DataTransfer();
      for (const f of files) dataTransfer.items.add(f);
      toLibrary.current = true;
      target.dispatchEvent(new window.DragEvent("drop", { bubbles: true, cancelable: true, clientX, clientY, dataTransfer }));
      toLibrary.current = false;
    };
    const open = () => latest.current.onOpenDropped(scene as ReturnType<typeof readSceneFile>);
    scene.then((s) => (s ? open() : passOn()), open);
  };

  return (
    // O menu de contexto é o do app: o da biblioteca não abre. Dentro do texto em edição vale o do navegador.
    <div
      ref={box}
      className="engine-canvas"
      onDropCapture={onDrop}
      onPointerDownCapture={(e) => (pointerType.current = e.pointerType)}
      onContextMenuCapture={(e) => {
        if ((e.target as HTMLElement).tagName === "TEXTAREA") return;
        // Sem parar a propagação: o menu da biblioteca seleciona o elemento sob o ponteiro depois deste
        // ouvinte. No espaço vazio ela mantém a seleção antiga, então ela é limpa em `openMenu`.
        e.preventDefault();
        openMenu({ x: e.clientX, y: e.clientY }, e.buttons);
      }}
    >
      <Excalidraw
        excalidrawAPI={setApi}
        initialData={initialData}
        theme={props.theme}
        viewModeEnabled={props.readOnly}
        isCollaborating={props.collaborating}
        aiEnabled={false}
        // Nada de página de terceiros no canvas: nenhum endereço é aceito para embutir, e o que
        // chegasse a existir não desenha nada. Os tipos em si já ficam de fora em `safe.ts`.
        validateEmbeddable={false}
        renderEmbeddable={() => null}
        onPaste={(data) => {
          // Elementos colados vêm da área de transferência, que outra página pode ter escrito.
          const pasted = data as { elements?: readonly unknown[] };
          if (pasted.elements) pasted.elements = safeElements(pasted.elements);
          return true;
        }}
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
        onChange={(els, state, files) => {
          // Rede de segurança: um elemento de tipo fora da lista que tenha entrado por um caminho da
          // biblioteca que não passa por `restore` sai da cena, e não é salvo nem repassado.
          if (hasForeign(els)) {
            queueMicrotask(() =>
              api?.updateScene({
                elements: api.getSceneElementsIncludingDeleted().filter((el) => allowedType(el.type)),
                captureUpdate: CaptureUpdateAction.NEVER,
              }),
            );
            els = els.filter((el) => allowedType(el.type)) as typeof els;
          }
          followLibraryMenu(state.contextMenu);
          followTyping(asElements(els), (state as unknown as { editingTextElement: { containerId?: string | null } | null }).editingTextElement);
          // Com a mão solta: o fim do arrasto, o teclado, alinhar, desfazer e refazer.
          if ((state as { cursorButton?: string }).cursorButton !== "down" && !state.editingTextElement) {
            const now = asElements(els);
            queueMicrotask(() => settleLifelines((apiRef.current?.getSceneElementsIncludingDeleted() as never) ?? now));
          }
          settleMoved(state as never);
          settleBindings(asElements(els), state as never);
          settlePaint(asElements(els), state as never);
          settleInk(asElements(els));
          latest.current.onChange(asElements(els), state as unknown as EngineAppState, files as unknown as EngineFiles);
        }}
        onPointerUpdate={(payload) =>
          latest.current.onPointer({
            pointer: payload.pointer as { x: number; y: number; tool: "pointer" | "laser" },
            button: payload.button,
          })
        }
        onLinkOpen={(element, event) => {
          // A biblioteca nunca abre o link: ela abriria um endereço do próprio app na aba do app.
          event.preventDefault();
          if (element.link) latest.current.onLinkOpen(element.link, pointerType.current);
        }}
        onLibraryChange={(items) => {
          // A mesma rede para as formas: a biblioteca que chega por arquivo solto fica só com elementos aceitos.
          const safe = safeLibrary(items);
          if (items.some((i) => hasForeign(i.elements))) queueMicrotask(() => void api?.updateLibrary({ libraryItems: safe, merge: false }));
          latest.current.onLibraryChange(safe as unknown[]);
        }}
      />
      {scene && <PresenceLayer scene={scene} store={presence} />}
      {flowScene && !props.readOnly && (
        <FlowLayer
          scene={flowScene}
          onNext={(dir) => {
            focusCanvasRoot();
            nextNode(dir);
          }}
        />
      )}
    </div>
  );
});
