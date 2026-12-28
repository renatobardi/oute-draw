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
  startArrowhead?: EngineArrowhead;
  endArrowhead?: EngineArrowhead;
  link?: string | null;
}

export type EngineArrowhead = "arrow" | "triangle" | "bar" | "circle" | "circle_outline" | "crowfoot_one" | "crowfoot_one_or_many" | "crowfoot_many" | null;

/** Fonte e alinhamento de um texto. As famílias são as do motor: Inter, manuscrita própria e mono. */
export interface EngineTextStyle {
  fontFamily?: 6 | 5 | 3;
  fontSize?: number;
  textAlign?: "left" | "center" | "right";
  /** Só vale para texto dentro de uma forma. */
  verticalAlign?: "top" | "middle" | "bottom";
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
  | "toggleLock"
  | "flipHorizontal"
  | "flipVertical"
  | "alignLeft"
  | "alignCenterX"
  | "alignRight"
  | "alignTop"
  | "alignCenterY"
  | "alignBottom"
  | "distributeX"
  | "distributeY"
  /** Envolve a seleção num slide (quadro); o slide entra antes do primeiro elemento envolvido. */
  | "wrapInFrame";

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
  /** Slides fora de `elements` que só emprestam a borda para recortar o que é deles (só no SVG). */
  clipFrames?: readonly EngineElement[];
  maxWidthOrHeight?: number;
}

export interface CanvasEngine {
  /** Todos os elementos, apagados inclusive (o histórico de sincronia precisa deles). */
  elements(): readonly EngineElement[];
  appState(): EngineAppState;
  files(): EngineFiles;

  /** Seleção e estilo. `setStyle` altera só os elementos com os ids dados; lista vazia não muda nada. */
  select(ids: string[]): void;
  setStyle(ids: string[], style: EngineStyle): void;
  /** Fonte e alinhamento dos textos com esses ids (ou presos às formas com esses ids), remedidos. */
  setTextStyle(ids: string[], style: EngineTextStyle): Promise<void>;
  /**
   * Aplica de uma vez mudanças já calculadas (estilo do diagrama, desfazer da conversa): um passo só no desfazer.
   * `rebind` são as formas cujas setas presas têm de ser recalculadas depois.
   */
  patchElements(patches: ReadonlyMap<string, Record<string, unknown>>, files: EngineFile[], rebind?: readonly string[]): void;

  /** Ferramenta ativa; `locked` mantém a ferramenta depois de cada desenho. */
  setTool(tool: EngineTool, locked?: boolean): void;

  /** Vista: zoom mantém o centro da tela; `centerOn` leva um ponto da cena para o meio. */
  zoomTo(zoom: number): void;
  /** Faz o desenho inteiro caber; `room` são os px de cada borda que a interface cobre (barra, dock, painel). */
  zoomToFit(room?: { left: number; top: number; right: number; bottom: number }): void;
  centerOn(sceneX: number, sceneY: number): void;
  /**
   * Leva um elemento (ex.: um slide) a caber na tela; `animate` suaviza. `room.factor` é a fração da
   * área que ele ocupa e `room.bottom`, os px de baixo que um painel cobre.
   */
  fitElement(id: string, animate: boolean, room?: { factor: number; bottom: number }): void;

  /** Comandos de edição (desfazer, duplicar, camadas…). */
  command(cmd: EngineCommand): void;
  /** Copia a seleção para a área de transferência, no formato do desenho. */
  copy(): void;
  /**
   * Cola o que estiver na área de transferência (texto ou imagem). Com `at` (ponto da tela), entra
   * ali. Rejeita quando o navegador nega a leitura ou a área de transferência não tem nada útil.
   */
  paste(at?: { x: number; y: number }): Promise<void>;

  /** Criação e merge: `addElements` recebe elementos completos ou parciais (o motor completa). */
  addElements(raw: unknown[]): void;
  /** Mescla o que veio de outra pessoa ou do servidor; devolve o que foi restaurado. */
  applyRemote(raw: unknown[]): EngineElement[];
  addFiles(files: EngineFile[]): void;

  /** Troca a cena pelo conteúdo de um arquivo. O que havia antes é apagado (fica no histórico e sincroniza). */
  replaceScene(raw: unknown[], files: EngineFile[]): void;
  /** Destrava o que estiver travado (um arquivo importado pode trazer elementos assim). */
  unlockAll(): void;
  /** Apaga todos os elementos (fica no histórico e sincroniza). */
  clear(): void;
  /** Conteúdo do desenho para gravar em arquivo; `slides` é a ordem que o `.draw` leva junto. */
  serialize(format: "draw" | "excalidraw", slides: string[]): string;
  /**
   * Troca o diagrama feito por código: `remove` são os elementos do anterior e `model` os novos,
   * no formato `.draw`, com a origem em (0, 0). Eles entram onde o anterior estava (ou no meio da
   * tela); o que foi feito à mão fica como está.
   */
  applyDiagram(model: readonly unknown[], files: EngineFile[], remove: readonly string[]): void;
  /**
   * Desenha um diagrama Mermaid no meio da tela e o deixa selecionado. Código que não dá para ler
   * rejeita a promessa; com `signal` abortado antes do fim da conversão, nada entra na cena.
   */
  insertMermaid(source: string, signal?: AbortSignal): Promise<void>;

  setCollaborators(list: EngineCollaborator[]): void;
  setFrameRendering(opts: { enabled: boolean; name: boolean; outline: boolean; clip: boolean }): void;
}
