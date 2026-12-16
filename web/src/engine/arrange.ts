// Contas de posição que a biblioteca não oferece por atalho nem por função pública. Puro: sem DOM.

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Folga entre o texto e a borda da forma, a mesma da biblioteca. */
const PADDING = 5;

export type TextAlign = "left" | "center" | "right";

/**
 * Posição do texto dentro da forma que o contém, e a altura que a forma precisa ter para ele caber.
 * Na elipse e no losango a área útil é o retângulo inscrito, como a biblioteca calcula.
 */
export const fitBoundText = (
  container: Box & { type: string },
  text: { width: number; height: number; textAlign: TextAlign; verticalAlign?: string },
): { x: number; y: number; containerHeight: number } => {
  const ratio = container.type === "ellipse" ? Math.SQRT1_2 : container.type === "diamond" ? 0.5 : 1;
  const needed = Math.ceil((text.height + PADDING * 2) / ratio);
  const height = Math.max(container.height, needed);
  const innerWidth = container.width * ratio - PADDING * 2;
  const innerHeight = height * ratio - PADDING * 2;
  const left = container.x + (container.width - container.width * ratio) / 2 + PADDING;
  const top = container.y + (height - height * ratio) / 2 + PADDING;
  const free = innerWidth - text.width;
  const x = left + (text.textAlign === "left" ? 0 : text.textAlign === "right" ? free : free / 2);
  const down = innerHeight - text.height;
  const y = top + (text.verticalAlign === "top" ? 0 : text.verticalAlign === "bottom" ? down : down / 2);
  return { x, y, containerHeight: height };
};

/**
 * Posição do rótulo de uma seta depois de remedido. O rótulo fica centrado no ponto do meio da linha,
 * então o centro dele não muda com o tamanho do texto; o canto, sim.
 */
export const centeredLabel = (label: Box, size: { width: number; height: number }) => ({
  x: label.x + (label.width - size.width) / 2,
  y: label.y + (label.height - size.height) / 2,
});
