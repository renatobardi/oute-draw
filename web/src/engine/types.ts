// Contrato do motor de canvas (issue #12). O resto do app fala só com estes tipos e com
// `CanvasEngine`; quem traduz para a biblioteca de desenho é o adaptador em `excalidraw.tsx`.

/** Ferramentas que a barra da interface oferece. Os nomes são os do motor, traduzidos só na UI. */
export type EngineTool =
  | "selection"
  | "hand"
  | "rectangle"
  | "diamond"
  | "ellipse"
  | "arrow"
  | "line"
  | "freedraw"
  | "text"
  | "image"
  | "eraser"
  | "frame"
  | "laser";

/** Um elemento do desenho. Campos de forma e de estilo são os que o app lê e grava; o resto passa intacto. */
export interface EngineElement {
  id: string;
  type: string;
  x: number;
  y: number;
  width: number;
  height: number;
  version: number;
  versionNonce: number;
  isDeleted: boolean;
  fileId?: string;
  name?: string | null;
  strokeColor: string;
  backgroundColor: string;
  fillStyle: string;
  strokeWidth: number;
  strokeStyle: string;
  roughness: number;
  opacity: number;
  roundness: { type: number; value?: number } | null;
  customData?: Record<string, unknown>;
  [key: string]: unknown;
}

/** Estilo aplicável a elementos (painel de propriedades). */
export interface EngineStyle {
  strokeColor?: string;
  backgroundColor?: string;
  fillStyle?: "hachure" | "cross-hatch" | "solid" | "zigzag";
  strokeWidth?: 1 | 2 | 4;
  strokeStyle?: "solid" | "dashed" | "dotted";
  roundness?: { type: number } | null;
  opacity?: number;
  customData?: Record<string, unknown>;
}

export interface EngineViewport {
  zoom: { value: number };
  scrollX: number;
  scrollY: number;
  offsetLeft: number;
  offsetTop: number;
  width: number;
  height: number;
}

/** Estado de tela que o app consulta. Chaves extras existem, mas não são contrato. */
export interface EngineAppState extends EngineViewport {
  viewBackgroundColor: string;
  theme: "light" | "dark";
  selectedElementIds: Record<string, true>;
  activeTool: { type: EngineTool; locked: boolean };
  [key: string]: unknown;
}

export interface EngineFile {
  id: string;
  dataURL: string;
  mimeType: string;
  created: number;
}

export type EngineFiles = Record<string, EngineFile>;

/** Comandos que o app dispara pela própria interface; o motor executa o equivalente dele. */
export type EngineCommand =
  | "undo"
  | "redo"
  | "duplicate"
  | "delete"
  | "bringToFront"
  | "bringForward"
  | "sendBackward"
  | "sendToBack"
  | "group"
  | "ungroup"
  | "selectAll"
  | "copy"
  | "zoomIn"
  | "zoomOut"
  | "zoomReset";

export interface EngineCollaborator {
  id: string;
  name: string;
  pointer?: { x: number; y: number; tool: "pointer" | "laser" };
  button?: "up" | "down";
  selectedElementIds?: Record<string, true>;
  isInCall?: boolean;
  isMuted?: boolean;
}

export interface EngineExportOptions {
  elements: readonly EngineElement[];
  appState: Partial<EngineAppState>;
  files: EngineFiles;
  exportPadding?: number;
  exportingFrame?: EngineElement | null;
  maxWidthOrHeight?: number;
}

export interface CanvasEngine {
  /** Todos os elementos, apagados inclusive (o histórico de sincronia precisa deles). */
  elements(): readonly EngineElement[];
  appState(): EngineAppState;
  files(): EngineFiles;

  /** Seleção e estilo. `setStyle` vale para os ids dados; sem ids, vira o padrão dos próximos elementos. */
  select(ids: string[]): void;
  setStyle(ids: string[], style: EngineStyle): void;
  setDefaultStyle(style: EngineStyle): void;

  /** Ferramenta ativa; `locked` mantém a ferramenta depois de cada desenho. */
  setTool(tool: EngineTool, locked?: boolean): void;

  /** Vista: zoom mantém o centro da tela; `centerOn` leva um ponto da cena para o meio. */
  zoomTo(zoom: number): void;
  zoomToFit(): void;
  centerOn(sceneX: number, sceneY: number): void;
  /** Leva um elemento (ex.: um slide) a caber na tela; `animate` suaviza. */
  fitElement(id: string, animate: boolean): void;
  setViewBackground(color: string): void;

  /** Comandos de edição (desfazer, duplicar, camadas, zoom…). */
  command(cmd: EngineCommand): void;

  /** Criação e merge: `addElements` recebe elementos completos ou parciais (o motor completa). */
  addElements(raw: unknown[]): void;
  /** Mescla o que veio de outra pessoa ou do servidor; devolve o que foi restaurado. */
  applyRemote(raw: unknown[]): EngineElement[];
  addFiles(files: EngineFile[]): void;

  /** Troca a cena pelo conteúdo de um arquivo. O que havia antes é apagado (fica no histórico e sincroniza). */
  replaceScene(raw: unknown[], files: EngineFile[]): void;
  /** Apaga todos os elementos (fica no histórico e sincroniza). */
  clear(): void;
  /** Conteúdo do desenho no formato de arquivo `.excalidraw`. */
  serialize(): string;
  /** Abre o diálogo de texto para diagrama, se a IA estiver ligada. */
  openTextToDiagram(): void;

  setCollaborators(list: EngineCollaborator[]): void;
  setFrameRendering(opts: { enabled: boolean; name: boolean; outline: boolean; clip: boolean }): void;
}
