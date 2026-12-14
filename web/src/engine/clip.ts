interface Clippable {
  getAttributeNS(namespace: string, name: string): string | null;
  removeAttributeNS(namespace: string, name: string): void;
  setAttribute(name: string, value: string): void;
}

/**
 * A biblioteca grava o `clip-path` no namespace do SVG. O serializador então põe um prefixo no nome
 * (`ns1:clip-path`) e quem abre o arquivo ignora o recorte: o desenho de um slide sai da borda.
 * Passa para o nome sem namespace só o recorte dos slides (`frameIds`). O dos cantos arredondados de
 * imagem fica como veio: a biblioteca o põe em 0,0, e numa imagem cortada ele apagaria a imagem.
 */
export const plainClipPaths = <T extends { namespaceURI: string | null; querySelectorAll(selector: string): Iterable<Clippable> }>(svg: T, frameIds: readonly string[]): T => {
  const slides = new Set(frameIds.map((id) => `url(#${id})`));
  const namespace = svg.namespaceURI ?? "";
  for (const node of svg.querySelectorAll("*")) {
    const value = node.getAttributeNS(namespace, "clip-path");
    // Sem o atributo, o DOM devolve `null` ou "".
    if (!value || !slides.has(value)) continue;
    node.removeAttributeNS(namespace, "clip-path");
    node.setAttribute("clip-path", value);
  }
  return svg;
};
