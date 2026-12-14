// O que sai do motor sem a marca da biblioteca (issue #15): metadados dos arquivos exportados,
// nomes de fonte no SVG e os atalhos que abririam telas dela. Só funções puras.
import { DRAW_TYPE, DRAW_VERSION } from "./draw.ts";

/** Tipo MIME dos metadados que o Draw grava no PNG e no SVG exportados. */
export const DRAW_MIME = "application/vnd.oute.draw+json";

const METADATA = JSON.stringify({ type: DRAW_TYPE, version: DRAW_VERSION });

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

const crc32 = (bytes: Uint8Array) => {
  let c = 0xffffffff;
  for (const b of bytes) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};

/** Um PNG termina no bloco IEND, que não tem dados: 4 de tamanho, 4 de tipo, 4 de CRC. */
const IEND = 12;

/** Acrescenta ao PNG um bloco `tEXt` com os metadados do Draw. O que não é PNG volta igual. */
export const withPngMetadata = (png: Uint8Array<ArrayBuffer>): Uint8Array<ArrayBuffer> => {
  const end = png.length - IEND;
  if (end < 8 || String.fromCharCode(...png.subarray(end + 4, end + 8)) !== "IEND") return png;
  const data = new TextEncoder().encode(`tEXt${DRAW_MIME}\0${METADATA}`);
  const chunk = new Uint8Array(data.length + 8);
  const view = new DataView(chunk.buffer);
  view.setUint32(0, data.length - 4);
  chunk.set(data, 4);
  view.setUint32(data.length + 4, crc32(data));
  const out = new Uint8Array(png.length + chunk.length);
  out.set(png.subarray(0, end));
  out.set(chunk, end);
  out.set(png.subarray(end), end + chunk.length);
  return out;
};

// Nomes que a biblioteca dá às famílias; no SVG eles viram os das fontes próprias.
const FAMILIES: Record<string, string> = {
  Virgil: "Draw Hand",
  Excalifont: "Draw Hand",
  "Comic Shanns": "Draw Hand",
  "Lilita One": "Draw Hand",
  Xiaolai: "Draw Hand",
  Nunito: "Inter",
};
const FAMILY_NAMES = new RegExp(Object.keys(FAMILIES).join("|"), "g");

/** Troca os nomes numa lista de `font-family` (atributo ou valor de CSS). */
export const renameFamilies = (value: string) => value.replace(FAMILY_NAMES, (name) => FAMILIES[name]);

/** O mesmo dentro de uma folha de estilo: só no valor de `font-family`, nunca no dado embutido. */
export const renameInCss = (css: string) =>
  css.replace(/font-family:[^;}]*/g, (declaration) => renameFamilies(declaration));

/** Tira do SVG exportado o que aponta a biblioteca e grava os metadados do Draw. */
export const brandSvg = (svg: SVGSVGElement) => {
  for (const node of [...svg.childNodes]) if (node.nodeType === 8) node.remove(); // comentários
  for (const el of svg.querySelectorAll("[font-family]")) {
    el.setAttribute("font-family", renameFamilies(el.getAttribute("font-family")!));
  }
  for (const style of svg.querySelectorAll("style")) style.textContent = renameInCss(style.textContent ?? "");
  const metadata = svg.querySelector("metadata");
  metadata?.setAttribute("data-type", DRAW_MIME);
  if (metadata) metadata.textContent = METADATA;
  return svg;
};

export interface Shortcut {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  code: string;
}

/**
 * Atalhos da biblioteca que abrem telas dela (ajuda, exportar imagem, limpar a tela, seletores
 * com a paleta e as fontes dela, estatísticas, editor de link). `help` abre a ajuda do app, `link` a
 * janela de link do app; `block` não faz nada.
 */
export const shortcutAction = (e: Shortcut): "help" | "link" | "block" | null => {
  const key = e.key.toLowerCase();
  const mod = e.ctrlKey || e.metaKey;
  if (e.altKey) return !mod && e.code === "Slash" ? "block" : null;
  if (mod) {
    if (key === "k" && !e.shiftKey) return "link";
    if (key === "p" && !e.shiftKey) return "block";
    if (key === "e" && e.shiftKey) return "block";
    if (key === "delete" || key === "backspace") return "block";
    return null;
  }
  if (e.key === "?") return "help";
  if (key === "s" || key === "g") return "block";
  if (key === "f" && e.shiftKey) return "block";
  return null;
};
