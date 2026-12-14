// Formato `.draw`: a camada entre o arquivo nativo e o formato `.excalidraw`, que é o que o
// canvas lê e grava. Só renomeia e agrupa chaves; os valores passam como estão, então a volta
// é exata. `internal/scene/adapter.go` é a mesma tabela em Go, e os dois são conferidos contra os
// mesmos arquivos (`internal/scene/testdata`). Sem imports: os testes rodam isto direto no Node.

export const DRAW_TYPE = "oute-draw";
export const DRAW_VERSION = 1;

/** Limites de um arquivo que alguém abre; os mesmos de `internal/scene/document.go`. */
export const LIMITS = {
  bytes: 64 * 1024 * 1024,
  elements: 50_000,
  files: 1_000,
  dataURL: 28 * 1024 * 1024,
  depth: 64,
};

type Obj = Record<string, unknown>;

export interface DrawDocument {
  type: typeof DRAW_TYPE;
  version: typeof DRAW_VERSION;
  elements: Obj[];
  appState?: Obj;
  /** Ids dos slides na ordem da apresentação. */
  slides?: string[];
  files: Obj;
}

// [nome no modelo, nome no `.excalidraw`]
const TOP: [string, string][] = [
  ["id", "id"], ["x", "x"], ["y", "y"], ["width", "width"], ["height", "height"], ["angle", "angle"],
  ["version", "version"], ["nonce", "versionNonce"], ["order", "index"], ["deleted", "isDeleted"],
  ["updated", "updated"], ["groups", "groupIds"], ["slideId", "frameId"], ["bound", "boundElements"],
  ["name", "name"], ["link", "link"], ["locked", "locked"],
];

const NESTED: [string, [string, string][]][] = [
  ["style", [
    ["stroke", "strokeColor"], ["fill", "backgroundColor"], ["fillStyle", "fillStyle"],
    ["strokeWidth", "strokeWidth"], ["strokeStyle", "strokeStyle"], ["roughness", "roughness"],
    ["opacity", "opacity"], ["roundness", "roundness"], ["seed", "seed"],
  ]],
  ["text", [
    ["value", "text"], ["original", "originalText"], ["size", "fontSize"], ["font", "fontFamily"],
    ["align", "textAlign"], ["valign", "verticalAlign"], ["lineHeight", "lineHeight"],
    ["autoResize", "autoResize"], ["container", "containerId"],
  ]],
  ["connection", [
    ["from", "startBinding"], ["to", "endBinding"], ["startHead", "startArrowhead"],
    ["endHead", "endArrowhead"], ["elbowed", "elbowed"],
  ]],
  ["path", [
    ["points", "points"], ["pressures", "pressures"], ["simulatePressure", "simulatePressure"],
    ["lastCommittedPoint", "lastCommittedPoint"],
  ]],
  ["image", [["file", "fileId"], ["status", "status"], ["scale", "scale"], ["crop", "crop"]]],
];

const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const has = (o: Obj, k: string) => Object.prototype.hasOwnProperty.call(o, k);

/** Elemento do `.excalidraw` para o modelo. */
export const toModel = (element: Obj): Obj => {
  const src: Obj = { ...element };
  const take = (from: Obj, to: Obj, a: string, b: string) => {
    if (!has(from, a)) return;
    to[b] = from[a];
    delete from[a];
  };
  let kind = typeof src.type === "string" ? src.type : "";
  if (kind === "slide") kind = "";
  if (kind !== "") delete src.type;
  const out: Obj = { kind: kind === "frame" ? "slide" : kind };
  for (const [ours, theirs] of TOP) take(src, out, theirs, ours);
  for (const [key, fields] of NESTED) {
    const sub: Obj = {};
    for (const [ours, theirs] of fields) take(src, sub, theirs, ours);
    if (Object.keys(sub).length) out[key] = sub;
  }
  if (has(src, "customData")) {
    const raw = src.customData;
    delete src.customData;
    if (isObj(raw)) {
      const custom = { ...raw };
      const moved = typeof custom.role === "string" && custom.role !== "";
      if (moved) take(custom, out, "role", "role");
      // Só o papel: ele sozinho traz o customData de volta.
      if (!moved || Object.keys(custom).length) out.custom = custom;
    } else {
      out.custom = raw;
    }
  }
  if (Object.keys(src).length) out.ext = src;
  return out;
};

/** Elemento do modelo para o `.excalidraw`. */
export const toSceneElement = (element: Obj): Obj => {
  const out: Obj = isObj(element.ext) ? { ...element.ext } : {};
  const kind = element.kind;
  if (typeof kind === "string" && kind !== "") out.type = kind === "slide" ? "frame" : kind;
  for (const [ours, theirs] of TOP) if (has(element, ours)) out[theirs] = element[ours];
  for (const [key, fields] of NESTED) {
    const sub = element[key];
    if (!isObj(sub)) continue;
    for (const [ours, theirs] of fields) if (has(sub, ours)) out[theirs] = sub[ours];
  }
  let custom = isObj(element.custom) ? { ...element.custom } : null;
  if (typeof element.role === "string" && element.role !== "") custom = { ...custom, role: element.role };
  if (custom) out.customData = custom;
  else if (has(element, "custom")) out.customData = element.custom;
  return out;
};

/** Monta o `.draw` a partir do conteúdo `.excalidraw` e da ordem dos slides. */
export const toDrawDocument = (scene: Obj, slideOrder: string[] = []): DrawDocument => {
  const elements = (scene.elements as Obj[]).map(toModel);
  const frames = new Set(elements.filter((el) => el.kind === "slide").map((el) => el.id as string));
  const slides = slideOrder.filter((id) => frames.has(id));
  const position = new Map(slides.map((id, i) => [id, i]));
  for (const el of elements) {
    const i = el.kind === "slide" ? position.get(el.id as string) : undefined;
    if (i !== undefined) el.slideIndex = i;
  }
  return {
    type: DRAW_TYPE,
    version: DRAW_VERSION,
    elements,
    ...(isObj(scene.appState) ? { appState: scene.appState } : {}),
    ...(slides.length ? { slides } : {}),
    files: isObj(scene.files) ? scene.files : {},
  };
};

export class DrawingFileError extends Error {}

const refuse = (why: string): never => {
  throw new DrawingFileError(`Não foi possível abrir o arquivo: ${why}.`);
};

// Começos de arquivo compactado ou binário (gzip, zip, e o caractere de substituição que sobra
// quando um binário é lido como texto). Os formatos são JSON: nada é descompactado.
const BINARY = ["\u001f", "PK\u0003\u0004", "\ufffd"];

const checkDepth = (text: string) => {
  let depth = 0;
  let inString = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inString) {
      if (c === "\\") i++;
      else if (c === '"') inString = false;
    } else if (c === '"') inString = true;
    else if (c === "{" || c === "[") {
      if (++depth > LIMITS.depth) refuse("estrutura aninhada demais");
    } else if (c === "}" || c === "]") depth--;
  }
};

const IMAGE_TYPES = new Set(
  ["png", "jpeg", "gif", "webp", "svg+xml", "bmp", "avif", "x-icon", "jfif"].map((t) => `image/${t}`),
);

const checkFiles = (files: unknown) => {
  if (files === undefined || files === null) return;
  if (!isObj(files)) return refuse("lista de imagens inválida");
  const entries = Object.entries(files);
  if (entries.length > LIMITS.files) refuse("imagens demais");
  for (const [id, f] of entries) {
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(id) || !isObj(f)) refuse("imagem inválida");
    const { mimeType, dataURL } = f as { mimeType?: unknown; dataURL?: unknown };
    if (typeof mimeType !== "string" || !IMAGE_TYPES.has(mimeType)) refuse("tipo de imagem não aceito");
    if (typeof dataURL !== "string" || !dataURL.startsWith(`data:${mimeType as string};base64,`)) refuse("imagem inválida");
    if ((dataURL as string).length > LIMITS.dataURL) refuse("imagem grande demais");
  }
};

const checkElements = (elements: unknown, key: "kind" | "type") => {
  if (!Array.isArray(elements)) return refuse("o arquivo não tem um desenho");
  if (elements.length > LIMITS.elements) refuse("elementos demais");
  const seen = new Set<string>();
  for (const el of elements) {
    if (!isObj(el) || typeof el.id !== "string" || !el.id || typeof el[key] !== "string" || !el[key]) refuse("elemento inválido");
    const id = (el as Obj).id as string;
    if (seen.has(id)) refuse("elemento repetido");
    seen.add(id);
  }
};

/** Recusa pelo tamanho antes de ler o arquivo para a memória. */
export const checkSize = (bytes: number) => {
  if (bytes > LIMITS.bytes) refuse("arquivo grande demais");
};

/** Lê o texto de um arquivo não confiável e devolve o conteúdo `.excalidraw` e a ordem dos slides. */
export const readDrawing = (text: string): { scene: Obj; slides: string[] } => {
  checkSize(text.length);
  if (BINARY.some((start) => text.startsWith(start))) refuse("o arquivo não é um desenho em texto");
  checkDepth(text);
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return refuse("o arquivo está corrompido");
  }
  if (!isObj(data)) return refuse("o arquivo não tem um desenho");
  checkFiles(data.files);
  if (data.type === "excalidraw") {
    checkElements(data.elements, "type");
    return { scene: data, slides: [] };
  }
  if (data.type !== DRAW_TYPE) return refuse("o arquivo não tem um desenho");
  if (data.version !== DRAW_VERSION) return refuse("versão do formato não suportada");
  checkElements(data.elements, "kind");
  const elements = data.elements as Obj[];
  const frames = new Set(elements.filter((el) => el.kind === "slide").map((el) => el.id as string));
  const listed = Array.isArray(data.slides) ? data.slides : [];
  return {
    scene: {
      type: "excalidraw",
      version: 2,
      source: "",
      elements: elements.map(toSceneElement),
      appState: isObj(data.appState) ? data.appState : {},
      files: isObj(data.files) ? data.files : {},
    },
    slides: listed.filter((id): id is string => typeof id === "string" && frames.has(id)),
  };
};
