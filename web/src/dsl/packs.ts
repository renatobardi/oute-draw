// Ícones além dos genéricos: o pacote de marcas (Simple Icons, gerado por `brand-icons.mjs`), o de
// nuvem (AWS, Azure e Google Cloud, baixados no build por `cloud-icons.mjs`) e os do time, que o
// servidor guarda em PNG. Quem usa a linguagem carrega antes de ler o código: o
// parser e a pintura são síncronos.

/** `slug → [nome, desenho em 24×24]`. */
export type BrandPack = Record<string, [string, string]>;

/** `slug → [título, SVG oficial, sem mudança]`. O slug leva o fornecedor: `aws-lambda`. */
export type CloudPack = Record<string, [string, string]>;

export interface TeamIcon {
  /** Quem busca a figura no servidor; o agente (que não busca) não o tem. */
  id?: string;
  slug: string;
  name: string;
  /** Distingue dois ícones que tiveram o mesmo nome em momentos diferentes. */
  hash: string;
  /** PNG em base64. A lista não traz a figura: o editor a busca quando algo na tela a usa, e o servidor a põe no arquivo. */
  png?: string;
}

let brands: BrandPack = {};
let clouds: CloudPack = {};
let team = new Map<string, TeamIcon>();

export const registerTeamIcons = (icons: readonly TeamIcon[]) => {
  const before = team;
  // A figura já baixada fica enquanto o ícone for o mesmo (mesmo hash): reler a lista não baixa de novo.
  team = new Map(icons.map((i) => [i.slug, i.png === undefined && before.get(i.slug)?.hash === i.hash ? { ...i, png: before.get(i.slug)?.png } : i]));
};

/** Guarda a figura que o editor baixou. Ignorada se o ícone mudou ou saiu da lista nesse meio-tempo. */
export const setTeamPng = (slug: string, hash: string, png: string) => {
  const own = team.get(slug);
  if (own?.hash === hash) team.set(slug, { ...own, png });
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

export const registerClouds = (pack: CloudPack) => {
  clouds = pack;
};

export const loadClouds = async () => {
  if (Object.keys(clouds).length) return;
  registerClouds((await import("./cloud.gen.json", { with: { type: "json" } })).default as unknown as CloudPack);
};

export const cloud = (slug: string) => (Object.hasOwn(clouds, slug) ? clouds[slug] : undefined);
export const cloudPack = () => clouds;
export const cloudEntries = () => Object.entries(clouds);
