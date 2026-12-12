// Conversões de coordenadas entre a cena e a tela. Puras: não dependem da biblioteca de desenho.

export interface ViewState {
  zoom: { value: number };
  scrollX: number;
  scrollY: number;
  offsetLeft: number;
  offsetTop: number;
}

/** Ponto da cena para a posição na tela (mesma fórmula do motor). */
export const sceneToViewport = (x: number, y: number, v: ViewState) => ({
  x: (x + v.scrollX) * v.zoom.value + v.offsetLeft,
  y: (y + v.scrollY) * v.zoom.value + v.offsetTop,
});

/** Posição na tela (coordenadas do cliente) para o ponto da cena. */
export const viewportToScene = (clientX: number, clientY: number, v: ViewState) => ({
  x: (clientX - v.offsetLeft) / v.zoom.value - v.scrollX,
  y: (clientY - v.offsetTop) / v.zoom.value - v.scrollY,
});
