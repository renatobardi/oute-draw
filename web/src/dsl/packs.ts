// Ícones de marcas (Simple Icons, pacote gerado por `brand-icons.mjs`), além dos genéricos. Quem
// usa a linguagem carrega antes de ler o código: o parser e a pintura são síncronos.

/** `slug → [nome, desenho em 24×24]`. */
export type BrandPack = Record<string, [string, string]>;

let brands: BrandPack = {};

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
