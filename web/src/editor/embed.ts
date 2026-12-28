// O que se copia para incorporar o desenho em outra página: a imagem, em Markdown ou em HTML.
// Sem imports: o teste roda isto direto no Node.

/** `animated` pede a imagem com o fluxo animado (#385); sem ele o endereço é o de sempre. */
export const embedUrl = (origin: string, token: string, animated = false) => `${origin}/api/public/s/${token}/embed.svg${animated ? "?animated=1" : ""}`;

export const embedMarkdown = (title: string, url: string) => `![${title.replace(/[\r\n]+/g, " ").replace(/[\\[\]]/g, "\\$&")}](${url})`;

/**
 * `still` é o endereço da imagem parada, quando `url` é o da animada: quem pede menos movimento ao sistema recebe a parada, também
 * num navegador que não leva essa preferência para dentro do `<img>`.
 */
export const embedHtml = (title: string, url: string, still = "") => {
  const alt = title.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const img = `<img src="${url}" alt="${alt}" style="max-width:100%">`;
  return still ? `<picture><source media="(prefers-reduced-motion: reduce)" srcset="${still}">${img}</picture>` : img;
};
