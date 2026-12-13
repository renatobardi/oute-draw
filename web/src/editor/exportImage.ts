// A imagem exportada (issue #19): o que sai, o fundo, a margem, o rodapé e o tamanho.
// Uma só composição em SVG alimenta a prévia e os três formatos, então a prévia é o arquivo.
// Sem DOM e sem o motor de canvas: os testes rodam isto direto no Node.

export type ExportFormat = "png" | "svg" | "pdf";
export type ExportScale = 1 | 2 | 3;
export type ExportBackground = "paper" | "transparent" | "dark";

export const MARGIN = 48;
/** Folga quando a margem está desligada: o traço passa metade da espessura para fora do elemento. */
const STROKE_SLACK = 4;

// Cores de docs/design/draw-v1 (seção 3 e tokens), em hex.
const LOOK: Record<ExportBackground, { fill: string | null; text: string; line: string }> = {
  paper: { fill: "#fbfaf8", text: "#79716b", line: "#1c1917" },
  transparent: { fill: null, text: "#79716b", line: "#1c1917" },
  dark: { fill: "#131110", text: "#a6a09b", line: "#fafaf9" },
};

const FOOTER_HEIGHT = 40;
const FOOTER_SIZE = 12;
const FOOTER_MIN_WIDTH = 320;
/** Família própria: a Inter que o motor embute é recortada só com as letras do desenho. */
const FOOTER_FAMILY = "Draw Footer";

export interface ExportFooter {
  title: string;
  date: string;
  /** A Inter como `data:` URL; vazia quando não deu para baixar (vale a fonte do sistema). */
  font: string;
}

// ---------------------------------------------------------------- tema escuro

// No canvas o tema escuro é o filtro CSS `invert(93%) hue-rotate(180deg)`. Na imagem a conta é feita
// cor a cor: o WebKit só aplica filtro de SVG no elemento raiz, e outros visualizadores, em nenhum.

/** Matriz do `hue-rotate(180deg)` da especificação de filtros. */
const HUE_180 = [
  [-0.574, 1.43, 0.144],
  [0.426, 0.43, 0.144],
  [0.426, 1.43, -0.856],
];

const hex2 = (v: number) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, "0");

const invertRotate = (rgb: number[]) => {
  const inverted = rgb.map((c) => 0.93 * 255 - 0.86 * c);
  return `#${HUE_180.map((row) => hex2(row[0] * inverted[0] + row[1] * inverted[1] + row[2] * inverted[2])).join("")}`;
};

const NAMED: Record<string, string> = { black: "#000000", white: "#ffffff" };

/** A cor no tema escuro. `none`, `transparent`, `url(…)` e nomes que não sejam preto e branco ficam como estão. */
export const darkColor = (value: string): string => {
  const color = NAMED[value.trim().toLowerCase()] ?? value.trim();
  const hex = /^#([0-9a-f]{3,8})$/i.exec(color)?.[1];
  if (hex && (hex.length === 3 || hex.length === 4 || hex.length === 6 || hex.length === 8)) {
    const full = hex.length < 6 ? [...hex].map((c) => c + c).join("") : hex;
    const rgb = [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16));
    return invertRotate(rgb) + full.slice(6);
  }
  const call = /^rgba?\(([^)]*)\)$/i.exec(color)?.[1];
  const parts = call?.split(/[\s,/]+/).filter(Boolean);
  if (!parts || parts.length < 3 || parts.slice(0, 3).some((p) => !/^[0-9.]+$/.test(p))) return value;
  const out = invertRotate(parts.slice(0, 3).map(Number));
  return parts.length > 3 ? out + hex2(parseFloat(parts[3]) * 255 / (parts[3].endsWith("%") ? 100 : 1)) : out;
};

const SVG_DATA = /data:image\/svg\+xml(;charset=[\w-]+)?(;base64)?,([^"')\s]*)/g;

const darkData = (url: string, _charset: string | undefined, base64: string | undefined, data: string) => {
  try {
    const text = base64 ? new TextDecoder().decode(Uint8Array.from(atob(data), (c) => c.charCodeAt(0))) : decodeURIComponent(data);
    return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(darkSvg(text))}`;
  } catch {
    return url; // não dá para ler: a imagem fica com as cores dela
  }
};

/** Troca as cores de um SVG (atributos, CSS e SVGs embutidos) pelas do tema escuro. */
export const darkSvg = (svg: string): string => {
  const painted = svg
    .replace(SVG_DATA, darkData)
    .replace(/(\s(?:fill|stroke|stop-color|color)=)(["'])(.*?)\2/g, (_, name, quote, value) => `${name}${quote}${darkColor(value)}${quote}`)
    .replace(/([;{"']\s*(?:fill|stroke|stop-color|color):\s*)([^;}"'!]+)/g, (_, name, value) => `${name}${darkColor(value)}`);
  // Sem `fill`, o SVG pinta de preto: a raiz passa a herdar o preto já convertido.
  return painted.replace(/<svg\b[^>]*>/, (root) => (/\sfill=/.test(root) ? root : root.replace("<svg", `<svg fill="${darkColor("#000000")}"`)));
};

export interface ComposeInput {
  /** O SVG do motor, já serializado, sem fundo. */
  content: string;
  width: number;
  height: number;
  /** Margem que falta somar em volta do conteúdo. */
  padding: number;
  background: ExportBackground;
  footer: ExportFooter | null;
}

export interface Composed {
  svg: string;
  width: number;
  height: number;
}

const XML: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" };
const escapeXml = (s: string) =>
  s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]/g, "").replace(/[&<>"]/g, (c) => XML[c]);

/** Corta o título que não cabe ao lado da data; a largura é estimada pelo tamanho da letra. */
const fit = (text: string, width: number) => {
  const chars = [...text];
  const max = Math.max(1, Math.floor(width / (FOOTER_SIZE * 0.6)));
  return chars.length <= max ? text : `${chars.slice(0, Math.max(0, max - 1)).join("")}…`;
};

const n = (v: number) => String(Math.round(v * 100) / 100);

export const composeSvg = (input: ComposeInput): Composed => {
  const { padding, background, footer } = input;
  const look = LOOK[background];
  // Pixels inteiros: o tamanho que a prévia mostra é o do PNG em 1x.
  const inner = Math.ceil(input.width + padding * 2);
  const width = footer ? Math.max(inner, FOOTER_MIN_WIDTH) : inner;
  const body = Math.ceil(input.height + padding * 2);
  const height = body + (footer ? FOOTER_HEIGHT : 0);
  const drawing = background === "dark" ? darkSvg(input.content) : input.content;
  const content = `<g transform="translate(${n((width - input.width) / 2)} ${n(padding)})">${drawing}</g>`;

  const parts = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${n(width)}" height="${n(height)}" viewBox="0 0 ${n(width)} ${n(height)}">`,
  ];
  if (look.fill) parts.push(`<rect width="100%" height="100%" fill="${look.fill}"/>`);
  parts.push(content);

  if (footer) {
    const side = Math.max(padding, 16);
    const date = escapeXml(footer.date);
    const title = escapeXml(fit(footer.title, width - side * 2 - footer.date.length * FOOTER_SIZE * 0.6 - 16));
    const family = `'${FOOTER_FAMILY}', Inter, sans-serif`;
    if (footer.font) {
      parts.push(`<style>@font-face { font-family: '${FOOTER_FAMILY}'; src: url(${footer.font}) format('woff2'); }</style>`);
    }
    parts.push(
      `<line x1="${n(side)}" y1="${n(body + 0.5)}" x2="${n(width - side)}" y2="${n(body + 0.5)}" stroke="${look.line}" stroke-opacity="0.1"/>`,
      `<g font-family="${family}" font-size="${FOOTER_SIZE}" fill="${look.text}">`,
      `<text x="${n(side)}" y="${n(body + 25)}">${title}</text>`,
      `<text x="${n(width - side)}" y="${n(body + 25)}" text-anchor="end">${date}</text>`,
      `</g>`,
    );
  }
  parts.push("</svg>");
  return { svg: parts.join(""), width, height };
};

/** O mesmo desenho em 1x, 2x ou 3x: só o tamanho do SVG muda, o `viewBox` não. */
export const scaleSvg = (image: Composed, scale: ExportScale): Composed => {
  const width = Math.round(image.width * scale);
  const height = Math.round(image.height * scale);
  const svg = image.svg.replace(/^(<svg [^>]*?) width="[^"]*" height="[^"]*"/, `$1 width="${width}" height="${height}"`);
  return { svg, width, height };
};

/** Lado máximo de um canvas nos navegadores atuais; acima disso a imagem sai vazia. */
const MAX_SIDE = 16384;
const MAX_AREA = 16384 * 8192;

export const tooLargeToRaster = (image: Composed) =>
  image.width > MAX_SIDE || image.height > MAX_SIDE || image.width * image.height > MAX_AREA;

export interface ExportDeps {
  /** SVG no tamanho final para PNG. */
  raster: (image: Composed) => Promise<Blob>;
  /** PNG para um PDF de uma página no tamanho em 1x. */
  pdf: (png: Blob, page: { width: number; height: number }) => Promise<Blob>;
}

export class ExportTooLargeError extends Error {
  constructor() {
    super("A imagem ficou grande demais para essa escala. Escolha uma escala menor ou exporte em SVG.");
  }
}

/** O arquivo, a partir da mesma imagem que a prévia mostra. */
export const produce = async (format: ExportFormat, image: Composed, scale: ExportScale, deps: ExportDeps): Promise<Blob> => {
  const sized = scaleSvg(image, scale);
  if (format === "svg") return new Blob([sized.svg], { type: "image/svg+xml" });
  if (tooLargeToRaster(sized)) throw new ExportTooLargeError();
  const png = await deps.raster(sized);
  return format === "png" ? png : deps.pdf(png, { width: image.width, height: image.height });
};

// ---------------------------------------------------------------- o que sai

export type ExportArea = { kind: "board" } | { kind: "selection"; ids: string[] } | { kind: "slide"; id: string };

interface Pickable {
  id: string;
  isDeleted: boolean;
  containerId?: unknown;
  frameId?: unknown;
}

/**
 * Os elementos de uma área. A seleção leva junto o texto preso a cada forma e o que está dentro
 * de um slide selecionado. No slide quem recorta é o motor, então ele recebe o quadro todo.
 */
export const pickElements = <T extends Pickable>(elements: readonly T[], area: ExportArea): T[] => {
  const live = elements.filter((e) => !e.isDeleted);
  if (area.kind !== "selection") return live;
  const picked = new Set(area.ids);
  for (const e of live) if (typeof e.frameId === "string" && picked.has(e.frameId)) picked.add(e.id);
  return live.filter((e) => picked.has(e.id) || (typeof e.containerId === "string" && picked.has(e.containerId)));
};

/**
 * Quanto de margem o motor desenha e quanto a composição soma. No slide o motor exporta o quadro
 * justo, sem margem; nas outras áreas a margem já vem do motor.
 */
export const paddingFor = (area: ExportArea, margin: boolean) => {
  const want = margin ? MARGIN : 0;
  if (area.kind === "slide") return { engine: 0, compose: want };
  return { engine: margin ? MARGIN : STROKE_SLACK, compose: 0 };
};

export const fileName = (title: string, part: string, format: ExportFormat) => {
  const base = [title, part]
    .map((s) => s.replace(/[\\/:*?"<>|]+/g, " ").trim())
    .filter(Boolean)
    .join(" - ");
  return `${base || "desenho"}.${format}`;
};
