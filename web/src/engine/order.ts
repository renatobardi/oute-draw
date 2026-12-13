// Ordem de camadas de um conjunto de elementos, puro (sem DOM nem biblioteca). O índice fracionário
// decide a ordem; esta função devolve os índices novos do conjunto que se move.
import { generateNKeysBetween } from "fractional-indexing";

export interface Ordered {
  id: string;
  type: string;
  index: string | null;
  frameId?: string | null;
  isDeleted?: boolean;
}

const str = (v: string | null | undefined): v is string => typeof v === "string" && v.length > 0;

/** Menor índice de `all` que é maior que `lo` (ou o primeiro, se `lo` é nulo). */
const nextAbove = (all: readonly string[], lo: string | null) => (lo === null ? (all[0] ?? null) : (all.find((k) => k > lo) ?? null));

/**
 * Índices novos para `unit` (ids que se movem), `n` deles, na ordem em que já estavam.
 * - Elementos de um mesmo slide (ou um elemento solto de um slide) reordenam só entre os irmãos:
 *   o topo fica logo acima do último irmão, o fundo logo acima do próprio slide.
 * - Um slide selecionado, ou seleção de slides e elementos de fora, reordena na tela inteira.
 */
export const orderKeys = <T extends Ordered>(elements: readonly T[], unit: ReadonlySet<string>, toFront: boolean): string[] => {
  const movers = elements.filter((el) => unit.has(el.id) && !el.isDeleted);
  const rest = elements.filter((el) => !unit.has(el.id));
  const all = rest.map((el) => el.index).filter(str).sort();
  const n = movers.length;
  if (!n) return [];

  const frameIds = new Set(movers.map((el) => el.frameId ?? null));
  const sharedFrame = frameIds.size === 1 && !movers.some((el) => el.type === "frame") ? [...frameIds][0] : null;

  if (sharedFrame) {
    const frame = rest.find((el) => el.id === sharedFrame);
    const frameKey = frame && str(frame.index) ? frame.index : null;
    const childKeys = rest
      .filter((el) => el.frameId === sharedFrame && !el.isDeleted)
      .map((el) => el.index)
      .filter(str)
      .sort();
    if (toFront) {
      const lo = [...childKeys, ...(frameKey ? [frameKey] : [])].sort().at(-1) ?? null;
      return generateNKeysBetween(lo, nextAbove(all, lo), n);
    }
    return generateNKeysBetween(frameKey, nextAbove(all, frameKey), n);
  }

  if (toFront) return generateNKeysBetween(all.at(-1) ?? null, null, n);
  return generateNKeysBetween(null, all[0] ?? null, n);
};
