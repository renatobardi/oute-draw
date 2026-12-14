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

const SVG_DATA = /^data:image\/svg\+xml(?:;charset=[\w-]+)?(;base64)?,(.*)$/s;

const darkData = (url: string) => {
  const found = SVG_DATA.exec(url);
  if (!found) return url;
  try {
    const text = found[1] ? new TextDecoder().decode(Uint8Array.from(atob(found[2]), (c) => c.charCodeAt(0))) : decodeURIComponent(found[2]);
    return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(darkSvg(text))}`;
  } catch {
    return url; // não dá para ler: a imagem fica com as cores dela
  }
};

const darkCss = (css: string) =>
  css.replace(/(^|[;{\s])(fill|stroke|stop-color|color)(\s*:\s*)([^;}!]+)/g, (_, before, name, colon, value) => `${before}${name}${colon}${darkColor(value)}`);

const darkAttribute = (name: string, value: string) => {
  if (name === "style") return darkCss(value);
  if (name === "href" || name === "xlink:href") return darkData(value);
  return ["fill", "stroke", "stop-color", "color"].includes(name) ? darkColor(value) : value;
};

const darkTag = (tag: string) =>
  tag.replace(/(\s)([\w:-]+)=("[^"]*"|'[^']*')/g, (_, space, name, quoted) => `${space}${name}=${quoted[0]}${darkAttribute(name, quoted.slice(1, -1))}${quoted[0]}`);

/** Comentário, CDATA, marcação ou texto. */
const TOKEN = /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<(?:[^<>"']|"[^"]*"|'[^']*')*>|[^<]+|</g;

const addAttribute = (tag: string, name: string, attribute: string) =>
  new RegExp(`\\s${name}=`).test(tag) ? tag : tag.replace(/^<[\w:-]+/, (start) => `${start} ${attribute}`);

/**
 * Troca as cores de um SVG pelas do tema escuro: atributos, CSS e SVGs embutidos. O texto do desenho
 * não é tocado, nem máscaras e recortes, onde branco mostra e preto esconde.
 */
export const darkSvg = (svg: string): string => {
  let masked = 0;
  let inStyle = false;
  let root = true;
  const convert = (token: string) => {
    const tag = /^<(\/?)([A-Za-z][\w:-]*)/.exec(token);
    if (!tag) return inStyle && !masked && !token.startsWith("<!--") ? darkCss(token) : token;
    const [, closing, name] = tag;
    const selfClosing = token.endsWith("/>");
    if (name === "mask" || name === "clipPath") {
      if (closing) masked = Math.max(0, masked - 1);
      else if (!selfClosing) masked++;
      // O que a máscara não pinta era preto: não pode herdar o preto convertido da raiz.
      return closing || name !== "mask" ? token : addAttribute(token, "fill", 'fill="#000000"');
    }
    if (name === "style") inStyle = !closing && !selfClosing;
    if (closing || masked) return token;
    const painted = darkTag(token);
    if (!root || name !== "svg") return painted;
    root = false;
    // Sem `fill`, o SVG pinta de preto: a raiz passa a herdar o preto já convertido.
    return addAttribute(painted, "fill", `fill="${darkColor("#000000")}"`);
  };
  return svg.replace(TOKEN, convert);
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

// ---------------------------------------------------------------- seleção sem o slide

/** Caixa na cena: `[x1, y1, x2, y2]`. */
export type Box = [number, number, number, number];

interface Placed extends Pickable {
  type: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Altura do nome que o motor escreve acima de cada slide. */
export const FRAME_NAME_HEIGHT = 21;

/** Os slides que ficaram fora da seleção e ainda assim recortam algo dela. */
export const clipFramesFor = <T extends Placed>(elements: readonly T[], picked: readonly T[]): T[] => {
  const inside = new Set(picked.map((e) => e.id));
  const wanted = new Set(picked.map((e) => e.frameId));
  return elements.filter((e) => e.type === "frame" && !e.isDeleted && wanted.has(e.id) && !inside.has(e.id));
};

/**
 * A caixa do que se vê de uma seleção: cada elemento de slide conta só até a borda do slide.
 * `null` quando nada aparece. `nameHeight` é o espaço do nome dos slides que vão na seleção.
 */
export const visibleBox = <T extends Placed>(
  picked: readonly T[],
  clipFrames: readonly T[],
  boundsOf: (element: T) => Box,
  nameHeight: number,
): Box | null => {
  const frames = new Map([...clipFrames, ...picked.filter((e) => e.type === "frame")].map((f) => [f.id, f]));
  let out: Box | null = null;
  for (const e of picked) {
    let [x1, y1, x2, y2] = boundsOf(e);
    const frame = typeof e.frameId === "string" ? frames.get(e.frameId) : undefined;
    if (frame) {
      x1 = Math.max(x1, frame.x);
      y1 = Math.max(y1, frame.y);
      x2 = Math.min(x2, frame.x + frame.width);
      y2 = Math.min(y2, frame.y + frame.height);
      if (x1 >= x2 || y1 >= y2) continue;
    }
    if (e.type === "frame") y1 -= nameHeight;
    out = out ? [Math.min(out[0], x1), Math.min(out[1], y1), Math.max(out[2], x2), Math.max(out[3], y2)] : [x1, y1, x2, y2];
  }
  return out;
};

/**
 * O `viewBox` que enquadra uma caixa da cena. O deslocamento entre a cena e o SVG sai do `transform`
 * do retângulo de recorte de um slide; `null` quando não dá para ler.
 */
export const viewBoxFor = (box: Box, clipTransform: string, frame: { x: number; y: number }, padding: number) => {
  const found = /translate\(\s*([-+\d.e]+)[\s,]+([-+\d.e]+)/.exec(clipTransform);
  if (!found) return null;
  return {
    x: box[0] + Number(found[1]) - frame.x - padding,
    y: box[1] + Number(found[2]) - frame.y - padding,
    width: box[2] - box[0] + padding * 2,
    height: box[3] - box[1] + padding * 2,
  };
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
