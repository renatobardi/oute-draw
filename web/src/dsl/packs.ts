// Ícones além dos genéricos: o pacote de marcas (Simple Icons, gerado por `brand-icons.mjs`) e os
// SVGs do time, que o servidor entrega já limpos. Quem usa a linguagem carrega antes de ler o
// código: o parser e a pintura são síncronos.

/** `slug → [nome, desenho em 24×24]`. */
export type BrandPack = Record<string, [string, string]>;

export interface TeamIcon {
  slug: string;
  name: string;
  svg: string;
}

let brands: BrandPack = {};
let team = new Map<string, TeamIcon>();

export const registerBrands = (pack: BrandPack) => {
  brands = pack;
};

export const registerTeamIcons = (icons: readonly TeamIcon[]) => {
  team = new Map(icons.map((i) => [i.slug, i]));
};

export const loadBrands = async () => {
  if (Object.keys(brands).length) return;
  registerBrands((await import("./brands.gen.json", { with: { type: "json" } })).default as unknown as BrandPack);
};

export const brand = (slug: string) => (Object.hasOwn(brands, slug) ? brands[slug] : undefined);
export const teamIcon = (slug: string) => team.get(slug);
export const brandPack = () => brands;
export const brandEntries = () => Object.entries(brands);
export const teamIcons = () => [...team.values()];
