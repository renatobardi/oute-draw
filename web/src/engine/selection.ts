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

export interface Boxed extends Bindable {
  type: string;
  x: number;
  y: number;
  width: number;
  height: number;
  frameId?: string | null;
}

/**
 * Ids que se movem juntos quando a ordem da seleção muda: a seleção, o texto preso a ela, e os
 * slides. Um slide selecionado leva o que está dentro dele; um elemento dentro de slide leva o slide
 * inteiro. Assim nada fica para trás e a ordem dentro do slide se mantém.
 */
export const layerUnit = <T extends Boxed>(elements: readonly T[], ids: readonly string[]): Set<string> => {
  const live = elements.filter((el) => !el.isDeleted);
  const picked = new Set(ids);
  const frames = new Set<string>();
  for (const el of live) {
    if (!picked.has(el.id)) continue;
    if (el.type === "frame") frames.add(el.id);
    else if (el.frameId) frames.add(el.frameId);
  }
  for (const el of live) if (el.frameId && frames.has(el.frameId)) picked.add(el.id);
  for (const f of frames) picked.add(f);
  const alive = new Set(live.map((el) => el.id));
  return new Set([...withBoundText(elements, [...picked])].filter((id) => alive.has(id)));
};

/**
 * Elemento que está sob o ponto (coordenadas da cena), o de cima. `pad` dá folga para a borda, que é o
 * que a biblioteca aceita como acerto. Retorna undefined no espaço vazio.
 */
export const elementAt = <T extends Boxed>(elements: readonly T[], x: number, y: number, pad = 0): T | undefined => {
  for (let i = elements.length - 1; i >= 0; i--) {
    const el = elements[i];
    if (el.isDeleted) continue;
    const left = Math.min(el.x, el.x + el.width) - pad;
    const right = Math.max(el.x, el.x + el.width) + pad;
    const top = Math.min(el.y, el.y + el.height) - pad;
    const bottom = Math.max(el.y, el.y + el.height) + pad;
    if (x >= left && x <= right && y >= top && y <= bottom) return el;
  }
  return undefined;
};
