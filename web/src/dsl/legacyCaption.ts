// Desenho salvo antes do PR #134 (#129) tem a legenda do nó em `MUTED`, abaixo de 4,5:1. Ao abrir,
// a legenda passa para `CAPTION`; o resto que está em `MUTED` (rótulo de conexão, texto solto)
// fica como está. Migrar na abertura, e não repintar só na tela, porque a cor pintada no escuro
// sai da cor salva (`engine/dark.ts`): com a cor certa gravada, os dois temas saem certos e o
// arquivo exportado também.

import { CAPTION, MUTED } from "./colors.ts";
import { CAPTION_TEXT } from "./layout.ts";

type Raw = Record<string, any>;

const isText = (el: Raw) => el?.type === "text" && !el.isDeleted;

/**
 * Legenda do nó: o texto do compilador (`dsl.k` = `ncaption`) ou, no nó-ícone posto à mão (sem
 * metadados), o texto do tamanho da legenda que divide o grupo com um ícone. Rótulo de conexão
 * (`elabel`) tem o mesmo tamanho e a mesma cor, mas não é legenda.
 */
const isLegacyCaption = (el: Raw, iconGroups: ReadonlySet<string>): boolean => {
  if (!isText(el) || el.strokeColor?.toLowerCase() !== MUTED) return false;
  const kind = el.customData?.dsl?.k;
  if (kind) return kind === "ncaption";
  if (el.fontSize !== CAPTION_TEXT || el.containerId) return false;
  return Array.isArray(el.groupIds) && el.groupIds.some((g: string) => iconGroups.has(g));
};

/** Os elementos com a legenda antiga na cor nova; devolve a mesma lista quando não há o que migrar. */
export const migrateLegacyCaptions = <T extends Raw>(elements: readonly T[]): T[] => {
  const iconGroups = new Set<string>();
  for (const el of elements) {
    if (el?.type === "image" && el.customData?.icon && !el.isDeleted) for (const g of el.groupIds ?? []) iconGroups.add(g);
  }
  let changed = false;
  const out = elements.map((el) => {
    if (!isLegacyCaption(el, iconGroups)) return el;
    changed = true;
    return { ...el, strokeColor: CAPTION };
  });
  return changed ? out : (elements as T[]);
};
