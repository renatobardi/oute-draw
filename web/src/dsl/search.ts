// Busca de ícones por nome, para o painel Biblioteca.

import { PIECE_KITS } from "./pieces/index.ts";
import { brandEntries, cloudEntries, teamIcons } from "./packs.ts";
import { ICON_WORDS, fold } from "./vocab.ts";

export interface IconHit {
  /** Id no desenho: nome do Lucide, `si:<slug>`, `cloud:<slug>`, `team:<slug>` ou `piece:<id>`. */
  icon: string;
  name: string;
}

/** Exato, começo e meio, nessa ordem; `-1`: não casa. */
const rank = (query: string, names: string[]) => {
  const folded = names.map(fold);
  if (folded.includes(query)) return 0;
  if (folded.some((n) => n.startsWith(query))) return 1;
  return folded.some((n) => n.includes(query)) ? 2 : -1;
};

const ranked = <T>(items: T[], query: string, names: (item: T) => string[]) =>
  items
    .map((item) => ({ item, at: query ? rank(query, names(item)) : 0 }))
    .filter((r) => r.at >= 0)
    .sort((a, b) => a.at - b.at)
    .map((r) => r.item);

/**
 * Genéricos, do time, de nuvem e de marcas. Sem busca, as marcas (milhares) e os de nuvem
 * (centenas) não entram. `more` e `moreClouds`: quantos ficaram fora do limite.
 */
export const searchIcons = (text: string, limit = 40) => {
  const query = fold(text.trim());
  const generic: IconHit[] = ranked(ICON_WORDS, query, ([, pt, en]) => [pt, en]).map(([icon, pt]) => ({ icon, name: pt }));
  const team: IconHit[] = ranked(teamIcons(), query, (i) => [i.name, i.slug]).map((i) => ({ icon: `team:${i.slug}`, name: i.name }));
  const found = query ? ranked(brandEntries(), query, ([slug, [title]]) => [title, slug]) : [];
  const brands: IconHit[] = found.slice(0, limit).map(([slug, [title]]) => ({ icon: `si:${slug}`, name: title }));
  const inCloud = query ? ranked(cloudEntries(), query, ([slug, [title]]) => [title, slug]) : [];
  const clouds: IconHit[] = inCloud.slice(0, limit).map(([slug, [title]]) => ({ icon: `cloud:${slug}`, name: title }));
  // Peças isométricas (#451), um grupo por kit: a Biblioteca mostra cada um com o título dele.
  const pieces = PIECE_KITS.map((kit) => ({
    title: kit.title,
    hits: ranked([...kit.pieces], query, (p) => [p.pt, p.en, p.id]).map((p): IconHit => ({ icon: `piece:${p.id}`, name: p.label })),
  })).filter((k) => k.hits.length > 0);
  return { generic, pieces, team, clouds, brands, more: found.length - brands.length, moreClouds: inCloud.length - clouds.length };
};
