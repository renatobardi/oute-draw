// O título da aba: a marca é só "Draw" (docs/design/draw-v1/README.md, seção 1).
export const BRAND = "Draw";

/** "Draw" sozinho, ou "<página> · Draw". Nome em branco conta como sem nome. */
export const pageTitle = (page?: string | null): string => {
  const name = page?.trim();
  return name ? `${name} · ${BRAND}` : BRAND;
};
