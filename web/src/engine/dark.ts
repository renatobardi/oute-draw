// O tema escuro do desenho (issue #66): a cor com que cada cor salva é pintada. O desenho continua
// com as cores do papel claro. Traço e preenchimento suave dos papéis saem com o par escuro da
// seção 4 do design; o resto, com a conta de `invert(93%) hue-rotate(180deg)`. O fundo de grupo é o
// traço com transparência, então acompanha o traço.
// O canvas e a imagem exportada usam esta mesma conta. Um filtro CSS não serve: há cores do design
// que ele não produz a partir de cor nenhuma.

import { CONTRAST_COLORS, CONTRAST_DARK_COLORS, ROLE_COLORS } from "../dsl/colors.ts";
import type { Role } from "../dsl/model.ts";

/** Par escuro de cada papel: traço e suave, os `--role-*` do tema escuro em `ui/theme.css`. */
const DARK_PAIRS: Record<Role, { stroke: string; soft: string }> = {
  externo: { stroke: "#aaa39d", soft: "#312d2a" }, // oklch(0.72 0.012 60) e oklch(0.3 0.008 60)
  servico: { stroke: "#73b0ee", soft: "#192f46" }, // oklch(0.74 0.11 250) e oklch(0.3 0.05 250)
  seguranca: { stroke: "#f2897e", soft: "#4a231f" }, // oklch(0.74 0.13 27) e oklch(0.31 0.06 27)
  dados: { stroke: "#75be8f", soft: "#173523" }, // oklch(0.74 0.1 155) e oklch(0.3 0.05 155)
  mensageria: { stroke: "#e1ad63", soft: "#422f13" }, // oklch(0.78 0.11 75) e oklch(0.32 0.05 75)
  destaque: { stroke: "#f4c9d4", soft: "#4d2d37" }, // #f4c9d4 e oklch(0.34 0.05 0)
  pessoa: { stroke: "#b99be0", soft: "#2e2340" }, // #b99be0 e #2e2340
  ia: { stroke: "#5cc1ca", soft: "#16313a" }, // #5cc1ca e #16313a
};

/** Cor salva (papel claro, de `dsl/colors.ts`) → cor pintada no escuro, em hex. */
export const ROLE_DARK: Record<string, string> = Object.fromEntries(
  (Object.keys(DARK_PAIRS) as Role[]).flatMap((role) => [
    [ROLE_COLORS[role].stroke, DARK_PAIRS[role].stroke],
    [ROLE_COLORS[role].soft, DARK_PAIRS[role].soft],
  ]),
);

/** O Alto contraste (#425) tem o par escuro próprio: a inversão deixaria o tom médio da trama claro demais para o texto. */
const CONTRAST_DARK: Record<string, string> = Object.fromEntries(
  (Object.keys(DARK_PAIRS) as Role[]).flatMap((role) => [
    [CONTRAST_COLORS[role].stroke, CONTRAST_DARK_COLORS[role].stroke],
    [CONTRAST_COLORS[role].soft, CONTRAST_DARK_COLORS[role].soft],
  ]),
);

/**
 * O mesmo para texto que não é de papel. A legenda do nó (`CAPTION` em `dsl/colors.ts`): a conta
 * abaixo não a deixa clara o bastante para dar AA sobre o grupo Destaque no modo Forte.
 */
const TEXT_DARK: Record<string, string> = { "#5f5853": "#beb7b1" };

/** Matriz do `hue-rotate(180deg)` da especificação de filtros. */
const HUE_180 = [
  [-0.574, 1.43, 0.144],
  [0.426, 0.43, 0.144],
  [0.426, 1.43, -0.856],
];

const hex2 = (v: number) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, "0");

const darkRgb = (rgb: number[]): string => {
  const key = `#${rgb.map(hex2).join("")}`;
  const paired = ROLE_DARK[key] ?? CONTRAST_DARK[key] ?? TEXT_DARK[key];
  if (paired) return paired;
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
    return darkRgb(rgb) + full.slice(6);
  }
  const call = /^rgba?\(([^)]*)\)$/i.exec(color)?.[1];
  const parts = call?.split(/[\s,/]+/).filter(Boolean);
  if (!parts || parts.length < 3 || parts.slice(0, 3).some((p) => !/^[0-9.]+$/.test(p))) return value;
  const out = darkRgb(parts.slice(0, 3).map(Number));
  return parts.length > 3 ? out + hex2(parseFloat(parts[3]) * 255 / (parts[3].endsWith("%") ? 100 : 1)) : out;
};

// ---------------------------------------------------------------- pintura do canvas

type Ctx = CanvasRenderingContext2D;

const STYLES = ["fillStyle", "strokeStyle"] as const;

/** Liga ou desliga a conversão das cores que forem postas neste contexto. */
export const paintDark = (ctx: Ctx, on: boolean): void => {
  for (const key of STYLES) {
    delete (ctx as Partial<Ctx>)[key];
    if (!on) continue;
    const native = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(ctx), key)!;
    Object.defineProperty(ctx, key, {
      configurable: true,
      get: () => native.get!.call(ctx),
      set: (value: unknown) => {
        native.set!.call(ctx, value);
        // Lido de volta, o valor vem normalizado: nomes de cor e `hsl()` viram hex ou `rgba()`.
        const set: unknown = native.get!.call(ctx);
        if (typeof set === "string") native.set!.call(ctx, darkColor(set));
      },
    });
  }
};

// O ícone de link a motor guarda pronto num canvas próprio (o que tem `zoom`), pintado sem o tema.
const linkIcons = new WeakMap<HTMLCanvasElement, HTMLCanvasElement>();
const darkLinkIcon = (icon: HTMLCanvasElement): HTMLCanvasElement => {
  let out = linkIcons.get(icon);
  if (!out) {
    out = document.createElement("canvas");
    out.width = icon.width;
    out.height = icon.height;
    const ctx = out.getContext("2d")!;
    ctx.drawImage(icon, 0, 0);
    if (out.width && out.height) darkPixels(ctx);
    linkIcons.set(icon, out);
  }
  return out;
};

const darkLinks = (ctx: Ctx, on: boolean): void => {
  delete (ctx as Partial<Ctx>).drawImage;
  if (!on) return;
  const native = Object.getPrototypeOf(ctx).drawImage as (...args: unknown[]) => void;
  ctx.drawImage = (source: unknown, ...rest: unknown[]) =>
    native.call(ctx, source instanceof HTMLCanvasElement && "zoom" in source ? darkLinkIcon(source) : source, ...rest);
};

const darkPixels = (ctx: Ctx): void => {
  const { width, height } = ctx.canvas;
  const image = ctx.getImageData(0, 0, width, height);
  const d = image.data;
  for (let i = 0; i < d.length; i += 4) {
    if (!d[i + 3]) continue;
    const inverted = [0.93 * 255 - 0.86 * d[i], 0.93 * 255 - 0.86 * d[i + 1], 0.93 * 255 - 0.86 * d[i + 2]];
    for (let c = 0; c < 3; c++) d[i + c] = HUE_180[c][0] * inverted[0] + HUE_180[c][1] * inverted[1] + HUE_180[c][2] * inverted[2];
  }
  ctx.putImageData(image, 0, 0);
};

/** O ícone de nuvem é o SVG oficial, que os termos do Azure proíbem recolorir: no tema escuro fica como veio. */
export const isCloudIcon = (element: Painted): boolean => element.type === "image" && /^dsl-icon-cloud-(aws|azure|gcp)-/.test(element.fileId ?? "");

interface Painted {
  type: string;
  width: number;
  height: number;
  fileId?: string | null;
}

/** O ícone de um nó é uma imagem de uma cor só, e a cor está no id do arquivo (`dsl/icons.ts`). */
export const iconColor = (element: Painted): string | null => {
  const hex = element.type === "image" && !isCloudIcon(element) ? /^dsl-icon-.+-([0-9a-f]{6})$/.exec(element.fileId ?? "")?.[1] : undefined;
  return hex ? `#${hex}` : null;
};

/**
 * Os ganchos que `engine-assets.mjs` põe na biblioteca de canvas. Só valem na tela: o export do
 * motor desenha em canvas fora do DOM e não passa pelo segundo.
 */
export const darkHooks = {
  /** O canvas do app está no tema escuro: o conta-gotas da biblioteca fica desligado. */
  dark(): boolean {
    return !!document.querySelector(".engine-canvas .excalidraw.theme--dark");
  },
  /** Canvas da cena e do elemento em criação (o interativo continua com o filtro CSS). */
  scene(ctx: Ctx): void {
    const canvas = ctx.canvas;
    const dark = !canvas.classList.contains("interactive") && !!canvas.closest?.(".engine-canvas .excalidraw.theme--dark");
    paintDark(ctx, dark);
    darkLinks(ctx, dark);
  },
  /** Antes de um elemento ser desenhado no canvas dele. */
  before(ctx: Ctx, _element: Painted, appState: { theme: string }): void {
    if (appState.theme !== "dark") return;
    // O motor contrapõe o filtro CSS nas fotos; sem o filtro, não há o que contrapor.
    ctx.filter = "none";
    paintDark(ctx, true);
    for (const key of STYLES) ctx[key] = "#000000";
  },
  /** Depois: as imagens vetoriais, cujas cores não passam por `fillStyle`. */
  after(ctx: Ctx, element: Painted, appState: { theme: string }, mimeType: string | undefined): void {
    if (appState.theme !== "dark" || element.type !== "image" || mimeType !== "image/svg+xml") return;
    if (isCloudIcon(element)) return;
    const icon = iconColor(element);
    if (!icon) return darkPixels(ctx);
    ctx.globalCompositeOperation = "source-in";
    ctx.fillStyle = icon;
    ctx.fillRect(0, 0, element.width, element.height);
    ctx.globalCompositeOperation = "source-over";
  },
};
