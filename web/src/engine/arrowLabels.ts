// O rótulo de uma seta. A biblioteca o pinta sempre no meio da linha, mas quando a seta anda porque a forma
// presa a ela andou, a posição gravada do texto fica onde estava. Quem lê o desenho salvo (a imagem de
// incorporação, a exportação do servidor, um agente) o veria no lugar antigo. Puro: sem DOM nem biblioteca.

interface Item {
  id: string;
  type: string;
  x: number;
  y: number;
  width: number;
  height: number;
  version: number;
  angle?: number;
  isDeleted?: boolean;
  containerId?: string | null;
  roundness?: unknown;
  points?: readonly (readonly [number, number])[];
}

type Point = { x: number; y: number };
type Settled = { arrow: number; label: number; middle: Point; center: Point };

/** Abaixo disto é arredondamento, e não um rótulo fora do lugar. */
const NEAR = 0.5;

const middleOf = (arrow: Item): Point => {
  const points = arrow.points ?? [[0, 0]];
  const [ax, ay] = points[Math.floor((points.length - 1) / 2)];
  const [bx, by] = points[Math.floor(points.length / 2)];
  return { x: arrow.x + (ax + bx) / 2, y: arrow.y + (ay + by) / 2 };
};

const centerOf = (el: Item): Point => ({ x: el.x + el.width / 2, y: el.y + el.height / 2 });

// Numa curva com número par de pontos o meio está sobre a curva, e numa seta girada, noutro lugar: ali não há
// conta exata aqui, e o rótulo só acompanha o quanto o meio andou.
const exact = (arrow: Item) => !arrow.angle && (!arrow.roundness || arrow.points?.length === 2 || (arrow.points?.length ?? 0) % 2 === 1);

export interface ArrowLabels {
  /** Os elementos que chegaram de fora: quem os mudou já cuidou do rótulo. */
  accept(elements: readonly unknown[]): void;
  /** Onde pôr os rótulos que ficaram para trás desde a última vez, por id; vazio quando não há nenhum. */
  behind(elements: readonly unknown[]): Map<string, Point>;
}

export const followArrowLabels = (): ArrowLabels => {
  let settled: Map<string, Settled> | null = null;
  const remote = new Map<string, number>();
  return {
    accept(elements) {
      for (const el of elements as readonly Item[]) remote.set(el.id, el.version);
    },
    behind(raw) {
      const elements = raw as readonly Item[];
      const labels = elements.filter((el) => el.type === "text" && !el.isDeleted && el.containerId);
      const wanted = new Set(labels.map((l) => l.containerId));
      const arrows = new Map(elements.filter((el) => el.type === "arrow" && !el.isDeleted && wanted.has(el.id)).map((el) => [el.id, el]));
      const moves = new Map<string, Point>();
      const next = new Map<string, Settled>();
      for (const label of labels) {
        const arrow = arrows.get(label.containerId!);
        if (!arrow) continue;
        const was = settled?.get(label.id);
        const middle = middleOf(arrow);
        const center = centerOf(label);
        next.set(label.id, { arrow: arrow.version, label: label.version, middle, center });
        // Abrir um desenho não muda nada nele: só o que mudou aqui, depois, é acertado.
        if (!settled || (was && was.arrow === arrow.version && was.label === label.version)) continue;
        if (remote.get(arrow.id) === arrow.version) continue;
        const to = exact(arrow) ? middle : was && { x: was.center.x + middle.x - was.middle.x, y: was.center.y + middle.y - was.middle.y };
        if (!to || (Math.abs(to.x - center.x) <= NEAR && Math.abs(to.y - center.y) <= NEAR)) continue;
        moves.set(label.id, { x: to.x - label.width / 2, y: to.y - label.height / 2 });
        next.set(label.id, { arrow: arrow.version, label: label.version, middle, center: to });
      }
      settled = next;
      return moves;
    },
  };
};
