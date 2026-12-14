// Endereço que a pessoa digita para um elemento. Puro: sem DOM.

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
    return url.href;
  } catch {
    return null;
  }
};
