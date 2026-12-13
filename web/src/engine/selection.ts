// Seleção estendida pelo que está preso a ela. Puro: sem DOM nem biblioteca.

export interface Bindable {
  id: string;
  /** Forma que contém este texto (texto dentro de retângulo, rótulo de seta). */
  containerId?: string | null;
  isDeleted?: boolean;
}

/**
 * Ids da seleção mais os textos presos a eles. Um texto preso sai junto com a forma, na cópia, na
 * exportação e no slide; sem isso a imagem e o slide perdem o rótulo.
 */
export const withBoundText = <T extends Bindable>(elements: readonly T[], ids: readonly string[]): Set<string> => {
  const picked = new Set(ids);
  for (const el of elements) {
    if (!el.isDeleted && el.containerId && picked.has(el.containerId)) picked.add(el.id);
  }
  return picked;
};
