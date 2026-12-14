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
  frameId?: string | null;
}

/**
 * Ids que se movem juntos quando a ordem da seleção muda: a seleção e o texto preso a ela. Um slide
 * selecionado leva o que está dentro dele, na ordem interna. Um elemento de dentro de slide se move
 * só, entre os irmãos (ver `orderKeys`).
 */
export const layerUnit = <T extends Boxed>(elements: readonly T[], ids: readonly string[]): Set<string> => {
  const live = elements.filter((el) => !el.isDeleted);
  const picked = new Set(ids);
  for (const el of live) {
    if (picked.has(el.id) && el.type === "frame") {
      for (const child of live) if (child.frameId === el.id) picked.add(child.id);
    }
  }
  const alive = new Set(live.map((el) => el.id));
  return new Set([...withBoundText(elements, [...picked])].filter((id) => alive.has(id)));
};

/**
 * O menu que a biblioteca escolheu no clique direito é o de um elemento? "cut" só existe nele em modo de
 * edição; "copy", também em somente leitura. O menu do canvas não tem nenhum dos dois.
 */
export const isElementMenu = (items: readonly unknown[] | null | undefined): boolean =>
  !!items?.some((item) => {
    const name = (item as { name?: string } | null)?.name;
    return name === "cut" || name === "copy";
  });

/**
 * Guarda um valor através da soltura, se o botão ou o dedo ainda está apertado (`buttons` do evento):
 * `read` roda na soltura, antes dos ouvintes da página, e `write` roda depois deles. Em somente leitura a
 * biblioteca limpa a seleção nessa soltura, depois de o menu já ter aberto. Vale para o botão direito,
 * para o Ctrl+clique do Mac (botão esquerdo) e para o toque longo.
 */
export const keepThroughRelease = <T>(target: EventTarget, buttons: number, read: () => T, write: (kept: T) => void): void => {
  if (!buttons) return;
  const onUp = () => {
    const kept = read();
    setTimeout(() => write(kept), 0);
  };
  target.addEventListener("pointerup", onUp, { capture: true, once: true });
};

export interface Arrangeable extends Boxed {
  groupIds?: readonly string[];
  locked?: boolean;
}

export interface Arrangement {
  /** Blocos que alinhar e distribuir movem: um grupo conta como um. */
  units: number;
  canGroup: boolean;
  canUngroup: boolean;
  /** Tudo o que está selecionado está travado: o botão vira "Destravar". */
  locked: boolean;
  /** Há slide na seleção: a biblioteca não alinha nem distribui quadros. */
  hasSlide: boolean;
}

/** O que dá para fazer com a seleção. O texto preso a uma forma anda junto com ela e não conta. */
export const arrangement = (selected: readonly Arrangeable[]): Arrangement => {
  const picked = new Set(selected.map((el) => el.id));
  const items = selected.filter((el) => !(el.containerId && picked.has(el.containerId)));
  const outer = items.map((el) => el.groupIds?.at(-1) ?? null);
  const units = new Set(items.map((el, i) => outer[i] ?? el.id)).size;
  return {
    units,
    canGroup: units > 1,
    canUngroup: outer.some((g) => g !== null),
    locked: items.length > 0 && items.every((el) => !!el.locked),
    hasSlide: items.some((el) => el.type === "frame"),
  };
};
