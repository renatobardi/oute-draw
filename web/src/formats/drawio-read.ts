// Leitura de arquivos do draw.io: XML cru, conteúdo deflate+base64 e PNG/SVG com o diagrama
// embutido. Segue a extração de `third_party/diagram-design/scripts/drawio_extract.py` (MIT).
// O arquivo não é confiável: tamanho, descompressão, páginas, células e coordenadas têm teto.

import { DrawingFileError } from "../engine/draw.ts";
import { XmlError, parseXml, readTag, type XmlNode } from "./xml.ts";

export const DRAWIO_LIMITS = {
  bytes: 32 * 1024 * 1024,
  /** Soma de tudo que sai da descompressão de um arquivo. */
  inflated: 32 * 1024 * 1024,
  pages: 100,
  cells: 10_000,
  coord: 1e7,
  label: 20_000,
  style: 4_000 + 28 * 1024 * 1024,
};

export type Point = [number, number];

export interface Cell {
  id: string;
  parent: string;
  value: string;
  style: string;
  vertex: boolean;
  edge: boolean;
  visible: boolean;
  collapsed: boolean;
  source?: string;
  target?: string;
  /** Atributos de um `<object>`/`<UserObject>` (link, dica, campos próprios). */
  attrs: Record<string, string>;
  x: number;
  y: number;
  width: number;
  height: number;
  relative: boolean;
  offset?: Point;
  sourcePoint?: Point;
  targetPoint?: Point;
  points: Point[];
}

export interface Page {
  name: string;
  cells: Cell[];
}

const refuse = (why: string): never => {
  throw new DrawingFileError(`Não foi possível abrir o arquivo: ${why}.`);
};

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
export const isPng = (b: Uint8Array) => PNG.every((v, i) => b[i] === v);

interface Budget {
  left: number;
}

const inflate = async (data: Uint8Array, format: "deflate" | "deflate-raw", budget: Budget): Promise<Uint8Array> => {
  const reader = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream(format)).getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > budget.left) {
      await reader.cancel().catch(() => {});
      refuse("o conteúdo descompactado é grande demais");
    }
    parts.push(value);
  }
  budget.left -= size;
  const out = new Uint8Array(size);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
};

const utf8 = (b: Uint8Array) => new TextDecoder().decode(b);

// O draw.io codifica como URL antes de compactar; texto que não é URL válida passa como está.
const unescapeUrl = (s: string) => {
  if (!s.startsWith("%3C")) return s;
  try {
    return decodeURIComponent(s);
  } catch {
    return refuse("o diagrama está corrompido");
  }
};

/** Desfaz o base64 + deflate de um `<diagram>`; `null` quando o texto não é isso. */
const inflatePayload = async (payload: string, budget: Budget): Promise<string | null> => {
  let raw: Uint8Array;
  try {
    raw = Uint8Array.from(atob(payload.replace(/\s+/g, "")), (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
  for (const format of ["deflate-raw", "deflate"] as const) {
    const left = budget.left;
    try {
      return unescapeUrl(utf8(await inflate(raw, format, budget)));
    } catch (e) {
      if (e instanceof DrawingFileError) throw e;
      budget.left = left;
    }
  }
  return null;
};

/** O `mxfile` gravado num pedaço de texto do PNG. */
const pngDiagram = async (data: Uint8Array, budget: Budget): Promise<string> => {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  let pos = PNG.length;
  while (pos + 8 <= data.length) {
    const length = view.getUint32(pos);
    const type = String.fromCharCode(...data.subarray(pos + 4, pos + 8));
    const end = pos + 8 + length;
    if (end + 4 > data.length) refuse("o PNG está truncado");
    const body = data.subarray(pos + 8, end);
    pos = end + 4;
    if (type === "IEND") break;
    if (type !== "tEXt" && type !== "zTXt" && type !== "iTXt") continue;
    const zero = body.indexOf(0);
    const key = zero < 0 ? "" : utf8(body.subarray(0, zero)).toLowerCase();
    if (key !== "mxfile" && key !== "mxgraphmodel") continue;
    let value = body.subarray(zero + 1);
    let packed = type === "zTXt";
    if (type === "zTXt") value = value.subarray(1);
    if (type === "iTXt") {
      packed = value[0] === 1;
      const lang = value.indexOf(0, 2);
      const translated = lang < 0 ? -1 : value.indexOf(0, lang + 1);
      if (translated < 0) refuse("o PNG tem um diagrama inválido");
      value = value.subarray(translated + 1);
    }
    if (packed) {
      try {
        value = await inflate(value, "deflate", budget);
      } catch (e) {
        if (e instanceof DrawingFileError) throw e;
        refuse("o PNG tem um diagrama inválido");
      }
    }
    return unescapeUrl(utf8(value));
  }
  return refuse("o PNG não traz um diagrama do draw.io");
};

/** O `content` da etiqueta `<svg>`. O resto do SVG (que costuma ter DOCTYPE) não é lido. */
const svgDiagram = (text: string): string => {
  const at = text.indexOf("<svg");
  const content = at < 0 ? undefined : readTag(text, at).node.attrs.content;
  return content?.trim() || refuse("o SVG não traz um diagrama do draw.io");
};

/** O texto parece um arquivo do draw.io? (usado para escolher o leitor) */
export const looksLikeDrawio = (text: string) => {
  const head = text.slice(0, 4000);
  return head.includes("<mxfile") || head.includes("<mxGraphModel") || head.includes("<svg");
};

const num = (s: string | undefined): number => {
  const v = Number(s || 0);
  if (!Number.isFinite(v) || Math.abs(v) > DRAWIO_LIMITS.coord) return refuse("há uma coordenada inválida");
  return v;
};

const point = (n: XmlNode): Point => [num(n.attrs.x), num(n.attrs.y)];

const readCell = (node: XmlNode): Cell | null => {
  let cell = node;
  let id = node.attrs.id ?? "";
  let value = node.attrs.value ?? "";
  const attrs: Record<string, string> = {};
  if (node.name === "object" || node.name === "UserObject") {
    const inner = node.children.find((c) => c.name === "mxCell");
    if (!inner) return null;
    cell = inner;
    id = node.attrs.id || inner.attrs.id || "";
    value = node.attrs.label ?? "";
    for (const [k, v] of Object.entries(node.attrs)) if (k !== "id" && k !== "label") attrs[k] = v;
  } else if (node.name !== "mxCell") return null;
  if (!id) return null;
  const style = cell.attrs.style ?? "";
  if (value.length > DRAWIO_LIMITS.label || style.length > DRAWIO_LIMITS.style) refuse("há um texto ou estilo grande demais");
  const out: Cell = {
    id,
    parent: cell.attrs.parent ?? "",
    value,
    style,
    vertex: cell.attrs.vertex === "1",
    edge: cell.attrs.edge === "1",
    visible: cell.attrs.visible !== "0",
    collapsed: cell.attrs.collapsed === "1",
    attrs,
    x: 0,
    y: 0,
    width: 0,
    height: 0,
    relative: false,
    points: [],
  };
  if (cell.attrs.source) out.source = cell.attrs.source;
  if (cell.attrs.target) out.target = cell.attrs.target;
  const geo = cell.children.find((c) => c.name === "mxGeometry");
  if (!geo) return out;
  out.x = num(geo.attrs.x);
  out.y = num(geo.attrs.y);
  out.width = Math.abs(num(geo.attrs.width));
  out.height = Math.abs(num(geo.attrs.height));
  out.relative = geo.attrs.relative === "1";
  for (const child of geo.children) {
    if (child.name === "mxPoint" && child.attrs.as === "offset") out.offset = point(child);
    if (child.name === "mxPoint" && child.attrs.as === "sourcePoint") out.sourcePoint = point(child);
    if (child.name === "mxPoint" && child.attrs.as === "targetPoint") out.targetPoint = point(child);
    if (child.name === "Array" && child.attrs.as === "points") out.points = child.children.filter((p) => p.name === "mxPoint").slice(0, 500).map(point);
  }
  return out;
};

const readModel = (model: XmlNode | undefined, name: string): Page => {
  const root = model?.children.find((c) => c.name === "root");
  if (!root) return { name, cells: [] };
  if (root.children.length > DRAWIO_LIMITS.cells) refuse("células demais numa página");
  const cells: Cell[] = [];
  const seen = new Map<string, Cell>();
  for (const node of root.children) {
    const cell = readCell(node);
    if (!cell) continue;
    if (seen.has(cell.id)) refuse("há células repetidas");
    seen.set(cell.id, cell);
    cells.push(cell);
  }
  // Uma célula que é pai de si mesma, direta ou não, prenderia a conta das posições.
  const clear = new Set<string>();
  for (const cell of cells) {
    const path = new Set<string>();
    let current: Cell | undefined = cell;
    while (current && !clear.has(current.id)) {
      if (path.has(current.id)) refuse("há um ciclo entre grupos");
      path.add(current.id);
      if (path.size > 64) refuse("grupos aninhados demais");
      current = seen.get(current.parent);
    }
    for (const id of path) clear.add(id);
  }
  return { name, cells };
};

const xmlOf = (text: string): XmlNode => {
  try {
    return parseXml(text);
  } catch (e) {
    if (e instanceof XmlError) return refuse(`o XML não é válido (${e.message})`);
    throw e;
  }
};

/** Lê os bytes de um arquivo não confiável e devolve as páginas com as células como o arquivo diz. */
export const readDrawio = async (data: Uint8Array): Promise<Page[]> => {
  if (data.length > DRAWIO_LIMITS.bytes) refuse("arquivo grande demais");
  const budget = { left: DRAWIO_LIMITS.inflated };
  let text: string;
  try {
    text = isPng(data) ? await pngDiagram(data, budget) : utf8(data).trim();
    if (text.startsWith("<") && !/<(mxfile|mxGraphModel)[\s/>]/.test(text.slice(0, 4000))) text = svgDiagram(text);
  } catch (e) {
    if (e instanceof XmlError) return refuse(`o XML não é válido (${e.message})`);
    throw e;
  }
  if (!text.startsWith("<")) text = (await inflatePayload(text, budget)) ?? refuse("não é um arquivo do draw.io");
  const root = xmlOf(text);
  if (root.name === "mxGraphModel") return [readModel(root, "Página 1")];
  if (root.name !== "mxfile") return refuse("não é um arquivo do draw.io");
  const diagrams = root.children.filter((c) => c.name === "diagram");
  if (!diagrams.length) refuse("o arquivo não tem nenhuma página");
  if (diagrams.length > DRAWIO_LIMITS.pages) refuse("páginas demais");
  const pages: Page[] = [];
  for (const [i, diagram] of diagrams.entries()) {
    const name = diagram.attrs.name || `Página ${i + 1}`;
    let model = diagram.children.find((c) => c.name === "mxGraphModel");
    if (!model && diagram.text.trim()) {
      const inner = (await inflatePayload(diagram.text.trim(), budget)) ?? refuse("o diagrama está corrompido");
      const parsed = xmlOf(inner);
      model = parsed.name === "mxGraphModel" ? parsed : refuse("o diagrama está corrompido");
    }
    pages.push(readModel(model, name));
  }
  return pages;
};
