// O fim da troca de fonte ou de tamanho do texto: o texto remedido volta para dentro da forma que o
// contém, o rótulo de seta continua no meio da linha e as setas presas às formas que cresceram são
// recalculadas. Puro: quem fala com a biblioteca chega em `deps`.

import { centeredLabel, fitBoundText, type Box, type TextAlign } from "./arrange.ts";
import { containerSizes, grownWithArrows } from "./rebind.ts";

interface El extends Box {
  id: string;
  type: string;
  isDeleted?: boolean;
  containerId?: string | null;
  boundElements?: readonly { id: string; type: string }[] | null;
}

interface Measured extends Box {
  type: string;
  text?: string;
  textAlign?: string;
  verticalAlign?: string;
}

interface Deps<E, C> {
  patch: (el: E, update: Record<string, unknown>) => E;
  show: (elements: E[], capture: C) => void;
  rebind: (ids: readonly string[], capture: C) => void;
  /** `now` fecha um passo do desfazer; `later` deixa o passo aberto para o que vem em seguida. */
  capture: { now: C; later: C };
}

export const placeTexts = <E extends El, C>(next: readonly E[], texts: readonly E[], measured: ReadonlyMap<string, Measured>, deps: Deps<E, C>) => {
  const byId = new Map(next.map((el) => [el.id, el]));
  const updates = new Map<string, Record<string, unknown>>();
  for (const el of texts) {
    const m = measured.get(el.id);
    if (m?.type !== "text" || el.type !== "text") continue;
    const size = { text: m.text, width: m.width, height: m.height };
    const container = el.containerId ? byId.get(el.containerId) : undefined;
    if (container && container.type !== "arrow") {
      const fit = fitBoundText(container, { ...size, textAlign: m.textAlign as TextAlign, verticalAlign: m.verticalAlign });
      if (fit.containerHeight !== container.height) updates.set(container.id, { height: fit.containerHeight });
      updates.set(el.id, { ...size, x: fit.x, y: fit.y });
    } else {
      updates.set(el.id, { ...size, ...(container ? centeredLabel(el, size) : { x: m.x, y: m.y }) });
    }
  }
  const elements = next.map((el) => {
    const update = updates.get(el.id);
    return update ? deps.patch(el, update) : el;
  });
  // Com seta a recalcular, quem fecha o passo do desfazer é o recálculo, logo depois da cena nova.
  const grown = grownWithArrows(containerSizes(next), elements);
  deps.show(elements, grown.length ? deps.capture.later : deps.capture.now);
  deps.rebind(grown, deps.capture.now);
};
