// Contas de posição que a biblioteca não oferece por atalho nem por função pública. Puro: sem DOM.

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Quanto cada bloco anda para o centro dele ficar no centro do conjunto, num eixo. Cada bloco é uma
 * lista de caixas (um elemento solto, ou os membros de um grupo), que andam juntas.
 */
export const centerOffsets = (blocks: readonly (readonly Box[])[], axis: "x" | "y"): number[] => {
  const size = axis === "x" ? "width" : "height";
  const span = (boxes: readonly Box[]) => {
    const min = Math.min(...boxes.map((b) => b[axis]));
    const max = Math.max(...boxes.map((b) => b[axis] + b[size]));
    return { min, max };
  };
  const all = span(blocks.flat());
  const middle = (all.min + all.max) / 2;
  return blocks.map((boxes) => {
    const own = span(boxes);
    return middle - (own.min + own.max) / 2;
  });
};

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
