// O que custa pintar a miniatura de um desenho que veio de um arquivo. Pintar trava a aba, e nada interrompe o
// motor no meio: a conta é feita antes. Sem imports, para rodar também fora do navegador.

/** Acima disto a miniatura fica para quando o desenho for aberto. Vale perto de meio segundo de pintura. */
export const MAX_PREVIEW_COST = 60_000;

/** O que as imagens do desenho podem somar, em caracteres da data URL. */
const MAX_IMAGES = 8 * 1024 * 1024;
const MAX_SVG = 256 * 1024;
/** Um SVG de poucos KB com isto pode custar segundos: repete, desfoca ou traz outra imagem. */
const HEAVY_SVG = /<(?:\w+:)?(?:filter|use|pattern|mask|image|foreignObject)\b/i;

type Loose = Record<string, unknown>;
const size = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? Math.abs(v) : 0);

const elementCost = (raw: unknown): number => {
  if (!raw || typeof raw !== "object") return 0;
  const el = raw as Loose;
  if (el.isDeleted) return 0;
  let cost = 10;
  if (Array.isArray(el.points)) cost += el.points.length;
  if (typeof el.text === "string") cost += el.text.length;
  // A hachura é uma linha a cada quatro espessuras de traço; a cruzada, o dobro.
  if (el.fillStyle !== "solid" && el.backgroundColor && el.backgroundColor !== "transparent") {
    const lines = (size(el.width) + size(el.height)) / Math.max(0.1, size(el.strokeWidth) * 4);
    cost += el.fillStyle === "cross-hatch" ? 2 * lines : lines;
  }
  return cost;
};

const svgText = (dataURL: string): string => {
  const comma = dataURL.indexOf(",");
  const data = dataURL.slice(comma + 1);
  return /;base64/i.test(dataURL.slice(0, comma)) ? atob(data) : decodeURIComponent(data);
};

/** A miniatura deste desenho pode ser pintada agora, sem travar a aba? Na dúvida, não. */
export const previewIsCheap = (elements: readonly unknown[], files: Record<string, { dataURL?: string } | undefined> = {}): boolean => {
  let cost = 0;
  for (const el of elements) if ((cost += elementCost(el)) > MAX_PREVIEW_COST) return false;
  let images = 0;
  for (const f of Object.values(files)) {
    const url = f?.dataURL ?? "";
    if ((images += url.length) > MAX_IMAGES) return false;
    if (!/^data:image\/svg/i.test(url)) continue;
    try {
      if (url.length > MAX_SVG || HEAVY_SVG.test(svgText(url))) return false;
    } catch {
      return false;
    }
  }
  return true;
};
