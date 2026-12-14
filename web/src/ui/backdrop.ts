// Onde o clique caiu em relação à janela. Sem DOM nos imports: o teste roda isto direto no Node.

/** Fora da caixa é o fundo escurecido; a barra de rolagem e o respiro da janela ficam dentro. */
export const isOutside = (box: { left: number; right: number; top: number; bottom: number }, x: number, y: number): boolean =>
  x < box.left || x > box.right || y < box.top || y > box.bottom;
