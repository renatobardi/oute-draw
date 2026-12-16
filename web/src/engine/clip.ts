interface Clippable {
  firstElementChild: Clippable | null;
  getAttribute(name: string): string | null;
  getAttributeNS(namespace: string, name: string): string | null;
  removeAttributeNS(namespace: string, name: string): void;
  setAttribute(name: string, value: string): void;
}

/**
 * A biblioteca grava o `clip-path` no namespace do SVG. O serializador então põe um prefixo no nome
 * (`ns1:clip-path`) e quem abre o arquivo ignora o recorte. Passa para o nome sem namespace o recorte
 * dos slides (`frameIds`) e o dos cantos arredondados das imagens (`imageIds`).
 *
 * A biblioteca põe o retângulo dos cantos em 0,0, mas numa imagem cortada a parte que aparece começa
 * onde começa a máscara do corte: o retângulo vai para lá antes, senão o recorte apaga a imagem.
 */
export const plainClipPaths = <T extends { namespaceURI: string | null; querySelectorAll(selector: string): Iterable<Clippable> }>(
  svg: T,
  frameIds: readonly string[],
  imageIds: readonly string[],
): T => {
  const nodes = [...svg.querySelectorAll("*")];
  const byId = new Map(nodes.map((node) => [node.getAttribute("id"), node]));
  const clips = new Set(frameIds.map((id) => `url(#${id})`));
  for (const id of imageIds) {
    const corners = byId.get(`image-clipPath-${id}`)?.firstElementChild;
    if (!corners) continue;
    const crop = byId.get(`mask-image-crop-${id}`)?.firstElementChild;
    for (const axis of ["x", "y"]) {
      const start = crop?.getAttribute(axis);
      if (start) corners.setAttribute(axis, start);
    }
    clips.add(`url(#image-clipPath-${id})`);
  }
  const namespace = svg.namespaceURI ?? "";
  for (const node of nodes) {
    const value = node.getAttributeNS(namespace, "clip-path");
    // Sem o atributo, o DOM devolve `null` ou "".
    if (!value || !clips.has(value)) continue;
    node.removeAttributeNS(namespace, "clip-path");
    node.setAttribute("clip-path", value);
  }
  return svg;
};
