// "Caber na tela" (#194): o motor encolhe o desenho para a tela inteira do canvas, mas a barra de ferramentas
// (à esquerda), o dock de zoom (embaixo) e a folha do painel (embaixo, até 55% a 390 px) cobrem parte dela.
// Aqui sai a folga que o motor deve reservar, em px do canvas.

export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface Room {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** O que cobre o canvas e de que lado: `left` é uma coluna presa à esquerda; `bottom`, uma faixa presa embaixo. */
export interface Cover {
  side: "left" | "bottom";
  rect: Box;
}

/** Folga entre o desenho e o que o cobre, e entre o desenho e as bordas do canvas (sem cobertura, é só essa). */
export const FIT_GAP = 16;
/**
 * O mínimo de área útil que se guarda, em px, quando a cobertura toma quase o canvas todo. Não é uma fração da tela:
 * a 768 px os painéis da esquerda passam de 60% do canvas, e o limite antigo punha o desenho debaixo deles (#564).
 */
export const FIT_MIN = 48;

export function fitRoom(canvas: Box, covers: readonly Cover[], gap = FIT_GAP): Room {
  const width = canvas.right - canvas.left;
  const height = canvas.bottom - canvas.top;
  let left = gap;
  let bottom = gap;
  for (const { side, rect } of covers) {
    if (rect.right <= rect.left || rect.bottom <= rect.top) continue; // escondido
    // Fora do canvas não cobre nada: a 1280 px o painel é uma coluna ao lado dele, não uma folha por cima.
    if (rect.left >= canvas.right || rect.right <= canvas.left || rect.top >= canvas.bottom || rect.bottom <= canvas.top) continue;
    if (side === "left") left = Math.max(left, rect.right - canvas.left + gap);
    else bottom = Math.max(bottom, canvas.bottom - rect.top + gap);
  }
  // A folga de um lado nunca passa do que sobra depois do lado oposto e do mínimo de área útil.
  const most = (size: number, other: number) => Math.max(0, size - other - FIT_MIN);
  const top = Math.min(gap, most(height, 0));
  const right = Math.min(gap, most(width, 0));
  return {
    left: Math.min(Math.max(left, 0), most(width, right)),
    top,
    right,
    bottom: Math.min(Math.max(bottom, 0), most(height, top)),
  };
}

const boxOf = (el: Element): Box => {
  const r = el.getBoundingClientRect();
  return { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
};

/** Lê do DOM o que cobre `canvas`: os elementos marcados com `data-fit-cover="left"`, `"bottom"` ou `"sheet"`. */
export function measureFitRoom(canvas: HTMLElement): Room {
  const covers: Cover[] = [];
  document.querySelectorAll<HTMLElement>("[data-fit-cover]").forEach((el) => {
    let side = el.dataset.fitCover;
    // "sheet": folha embaixo até 760 px, coluna à esquerda acima disso (o painel Propriedades, #205).
    if (side === "sheet") side = matchMedia("(max-width: 760px)").matches ? "bottom" : "left";
    if (side === "left" || side === "bottom") covers.push({ side, rect: boxOf(el) });
  });
  return fitRoom(boxOf(canvas), covers);
}
