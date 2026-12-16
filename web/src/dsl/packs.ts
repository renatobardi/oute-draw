// Ícones além dos genéricos: o pacote de marcas (Simple Icons, gerado por `brand-icons.mjs`) e os
// do time, que o servidor guarda em PNG. Quem usa a linguagem carrega antes de ler o código: o
// parser e a pintura são síncronos.

/** `slug → [nome, desenho em 24×24]`. */
export type BrandPack = Record<string, [string, string]>;

export interface TeamIcon {
  slug: string;
  name: string;
  /** Distingue dois ícones que tiveram o mesmo nome em momentos diferentes. */
  hash: string;
  /** PNG em base64. No servidor não vem: quem chama a linguagem põe a figura no arquivo. */
  png?: string;
}

let brands: BrandPack = {};
let team = new Map<string, TeamIcon>();

export const registerTeamIcons = (icons: readonly TeamIcon[]) => {
  team = new Map(icons.map((i) => [i.slug, i]));
};

export const teamIcon = (slug: string) => team.get(slug);
export const teamIcons = () => [...team.values()];

export const registerBrands = (pack: BrandPack) => {
  brands = pack;
};

export const loadBrands = async () => {
  if (Object.keys(brands).length) return;
  registerBrands((await import("./brands.gen.json", { with: { type: "json" } })).default as unknown as BrandPack);
};

export const brand = (slug: string) => (Object.hasOwn(brands, slug) ? brands[slug] : undefined);
export const brandPack = () => brands;
export const brandEntries = () => Object.entries(brands);
