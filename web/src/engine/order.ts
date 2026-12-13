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
 * Índices novos, por id, para os elementos de `unit` (os que se movem). Cada grupo mantém a ordem que já tinha.
 * - Elementos de um slide que não se move reordenam só entre os irmãos, cada um no seu slide: o topo
 *   fica acima do último irmão e do slide; o fundo, logo abaixo do menor irmão. Vale com o slide abaixo
 *   dos filhos ("Envolver em slide") ou acima (o que se desenha dentro dele entra antes do slide).
 *   Sem irmãos, o fundo não muda nada.
 * - Slides, o que vai junto com eles e elementos soltos reordenam na tela inteira.
 */
export const orderKeys = <T extends Ordered>(elements: readonly T[], unit: ReadonlySet<string>, toFront: boolean): Map<string, string> => {
  const movers = elements.filter((el) => unit.has(el.id) && !el.isDeleted);
  const current = new Map(elements.map((el) => [el.id, el.index]));
  const frames = new Set(elements.filter((el) => el.type === "frame" && !el.isDeleted).map((el) => el.id));

  // Chave: o slide dentro do qual o grupo se move; null é a tela inteira (processada por último).
  const groups = new Map<string | null, T[]>();
  for (const el of movers) {
    const frame = el.frameId && frames.has(el.frameId) && !unit.has(el.frameId) ? el.frameId : null;
    groups.set(frame, [...(groups.get(frame) ?? []), el]);
  }

  const result = new Map<string, string>();
  for (const [frame, group] of [...groups].sort(([a], [b]) => Number(a === null) - Number(b === null))) {
    const ids = new Set(group.map((el) => el.id));
    const rest = elements.filter((el) => !ids.has(el.id));
    const all = rest.map((el) => current.get(el.id)).filter(str).sort();
    let lo: string | null;
    let hi: string | null;
    if (!frame) {
      lo = toFront ? (all.at(-1) ?? null) : null;
      hi = toFront ? null : (all[0] ?? null);
    } else {
      const siblings = rest
        .filter((el) => el.frameId === frame && !el.isDeleted)
        .map((el) => current.get(el.id))
        .filter(str)
        .sort();
      if (toFront) {
        lo = [...siblings, ...[current.get(frame)].filter(str)].sort().at(-1) ?? null;
        hi = nextAbove(all, lo);
      } else {
        if (!siblings.length) continue;
        hi = siblings[0];
        lo = all.filter((k) => k < siblings[0]).at(-1) ?? null;
      }
    }
    generateNKeysBetween(lo, hi, group.length).forEach((key, i) => {
      current.set(group[i].id, key);
      result.set(group[i].id, key);
    });
  }
  return result;
};
