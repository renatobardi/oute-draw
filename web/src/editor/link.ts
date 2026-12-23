// Endereço que a pessoa digita para um elemento. Puro: sem DOM fora de `openInNewTab`.
import { validLink } from "../engine/safe.ts";

/** Protocolos que um link do desenho pode ter. Outros (`javascript:`, `data:`, `file:`) são recusados. */
const ALLOWED = new Set(["http:", "https:", "mailto:"]);

/** O endereço pronto para gravar, ou `null` quando não é um link aceito. Sem protocolo, entra `https`. */
export const linkFrom = (typed: string): string | null => {
  const value = typed.trim();
  if (!value || /\s/.test(value)) return null;
  // "exemplo.com:8080/a" não é um protocolo: só é porta quando depois dos números vem "/", "?", "#" ou o fim.
  const scheme = /^[a-z][a-z0-9+.-]*:(?!\d+(?:[/?#]|$))/i.test(value);
  try {
    const url = new URL(scheme ? value : `https://${value}`);
    if (!ALLOWED.has(url.protocol)) return null;
    if (url.protocol !== "mailto:" && !scheme && !url.hostname.includes(".") && url.hostname !== "localhost") return null;
    // O mesmo critério de quem lê o desenho: o que não passa lá não é gravado aqui.
    return validLink(url.href) ? url.href : null;
  } catch {
    return null;
  }
};

/** Sem ponteiro de mouse não há como passar por cima do link para ver aonde ele vai. */
export const asksBeforeOpening = (pointerType: string) => pointerType === "touch" || pointerType === "pen";

/**
 * O endereço absoluto que o link de um elemento abre, ou `null` quando não é um endereço aceito. O link
 * vem do desenho, que outra pessoa pode ter escrito: só vale http, https e mailto, e nunca um endereço
 * relativo, que o navegador resolveria para dentro do próprio app.
 */
export const openableLink = (link: string): string | null => {
  if (!validLink(link)) return null;
  try {
    const url = new URL(link);
    return ALLOWED.has(url.protocol) ? url.href : null;
  } catch {
    return null;
  }
};

/** Abre o endereço em outra aba, sem dar a ela acesso à aba do app nem dizer de onde veio. */
export const openInNewTab = (href: string) => {
  window.open(href, "_blank", "noopener,noreferrer");
};

/**
 * O que o editor faz quando um link de elemento é acionado; o motor nunca abre nada sozinho. Com dedo
 * ou caneta o endereço aparece antes (`show`); com mouse o endereço aceito abre em outra aba (`open`).
 * O link que não é aceito não abre.
 */
export const linkOpener = (show: (link: string) => void, open: (href: string) => void) => (link: string, pointerType: string) => {
  if (asksBeforeOpening(pointerType)) {
    show(link);
    return;
  }
  const href = openableLink(link);
  if (href) open(href);
};
