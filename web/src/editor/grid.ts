// A grade de pontos do papel (design v1, seção 3): 22 px no zoom 100%, presa ao desenho.

const STEP = 22;
/** Abaixo disto os pontos viram uma mancha: o passo dobra até voltar a respirar. */
const MIN_STEP = 12;

export const gridStyle = (view: { scrollX: number; scrollY: number; zoom: { value: number } }) => {
  let size = STEP * view.zoom.value;
  while (size < MIN_STEP) size *= 2;
  return {
    backgroundSize: `${size}px ${size}px`,
    backgroundPosition: `${(view.scrollX * view.zoom.value) % size}px ${(view.scrollY * view.zoom.value) % size}px`,
  };
};
