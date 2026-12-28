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
  customData?: { dsl?: { k?: string; edge?: string } };
  points?: readonly (readonly [number, number])[];
}

type Point = { x: number; y: number };
type Settled = { arrow: number; label: number; middle: Point; center: Point };
type SettledPart = { arrow: number; part: number; frame: Frame; center: Point };

/** Abaixo disto é arredondamento, e não um rótulo fora do lugar. */
const NEAR = 0.5;
/** A seta religada a uma forma move a ponta por menos de 1 px (o vão da ligação): a pílula e o texto do código não a seguem. */
const SLIGHT = 1.5;

const middleOf = (arrow: Item): Point => {
  const points = arrow.points ?? [[0, 0]];
  const [ax, ay] = points[Math.floor((points.length - 1) / 2)];
  const [bx, by] = points[Math.floor(points.length / 2)];
  return { x: arrow.x + (ax + bx) / 2, y: arrow.y + (ay + by) / 2 };
};

// Onde o meio da seta está e para onde o traço aponta ali: o rótulo do código se guarda nesse referencial (quanto ao longo
// do traço e quanto para o lado), para andar com a seta sem se afastar dela quando o traço muda de rumo. Sem rumo (seta
// de um ponto só), fica só o meio.
type Frame = { middle: Point; tx: number; ty: number };

const frameOf = (arrow: Item): Frame | null => {
  const points = arrow.points ?? [[0, 0]];
  const n = points.length;
  // Seta sem pontos ou com número que não é finito: não há meio nem rumo, e a peça fica onde está.
  if (!n || !Number.isFinite(arrow.x) || !Number.isFinite(arrow.y) || !points.every((p) => p && Number.isFinite(p[0]) && Number.isFinite(p[1]))) return null;
  const [i, j] = n % 2 ? [Math.max(0, (n - 1) / 2 - 1), Math.min(n - 1, (n - 1) / 2 + 1)] : [n / 2 - 1, n / 2];
  const [dx, dy] = [points[j][0] - points[i][0], points[j][1] - points[i][1]];
  const len = Math.hypot(dx, dy);
  return { middle: middleOf(arrow), tx: len ? dx / len : 1, ty: len ? dy / len : 0 };
};

const centerOf = (el: Item): Point => ({ x: el.x + el.width / 2, y: el.y + el.height / 2 });

// Numa curva com número par de pontos o meio está sobre a curva, e numa seta girada, noutro lugar: ali não há
// conta exata aqui, e o rótulo só acompanha o quanto o meio andou.
const exact = (arrow: Item) => !arrow.angle && (!arrow.roundness || arrow.points?.length === 2 || (arrow.points?.length ?? 0) % 2 === 1);

export interface ArrowLabels {
  /** Os elementos que chegaram de fora: quem os mudou já cuidou do rótulo. */
  accept(elements: readonly unknown[]): void;
  /**
   * Onde pôr os rótulos que ficaram para trás desde a última vez, por id; vazio quando não há nenhum. `done`: as setas
   * do código que acabaram de ser traçadas com o rótulo no lugar (`diagram.ts`).
   */
  behind(elements: readonly unknown[], done?: ReadonlySet<string>): Map<string, Point>;
}

export const followArrowLabels = (): ArrowLabels => {
  let settled: Map<string, Settled> | null = null;
  let parts: Map<string, SettledPart> | null = null;
  const remote = new Map<string, number>();
  return {
    accept(elements) {
      for (const el of elements as readonly Item[]) remote.set(el.id, el.version);
    },
    behind(raw, done) {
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
      // A pílula e o texto de uma seta feita pelo código não são presos a ela (sem `containerId`): andam por aqui.
      const loose = elements.filter((el) => !el.isDeleted && !el.containerId && (el.type === "text" || el.type === "rectangle") && ["epill", "elabel"].includes(el.customData?.dsl?.k ?? ""));
      const byId = new Map(elements.filter((el) => el.type === "arrow" && !el.isDeleted).map((el) => [el.id, el]));
      const nextParts = new Map<string, SettledPart>();
      for (const part of loose) {
        const arrow = byId.get(part.customData!.dsl!.edge ?? "");
        if (!arrow) continue;
        const was = parts?.get(part.id);
        const frame = frameOf(arrow);
        const center = centerOf(part);
        if (!frame || !Number.isFinite(center.x) || !Number.isFinite(center.y)) continue;
        nextParts.set(part.id, { arrow: arrow.version, part: part.version, frame, center });
        // Só o que ficou para trás: a peça que também mudou (grupo, desfazer, refazer) já está onde deve.
        if (!parts || !was || was.arrow === arrow.version || was.part !== part.version || done?.has(arrow.id) || remote.get(arrow.id) === arrow.version) continue;
        const [ox, oy] = [center.x - was.frame.middle.x, center.y - was.frame.middle.y];
        const [along, aside] = [ox * was.frame.tx + oy * was.frame.ty, -ox * was.frame.ty + oy * was.frame.tx];
        const to = {
          x: frame.middle.x + along * frame.tx - aside * frame.ty,
          y: frame.middle.y + along * frame.ty + aside * frame.tx,
        };
        if (!Number.isFinite(to.x) || !Number.isFinite(to.y)) continue;
        if (Math.abs(to.x - center.x) <= SLIGHT && Math.abs(to.y - center.y) <= SLIGHT) {
          // Fica a conta de antes: o que andou aos poucos soma até passar do limite, em vez de se perder.
          nextParts.set(part.id, { ...was, part: part.version });
          continue;
        }
        moves.set(part.id, { x: to.x - part.width / 2, y: to.y - part.height / 2 });
        nextParts.set(part.id, { arrow: arrow.version, part: part.version, frame, center: to });
      }
      parts = nextParts;
      return moves;
    },
  };
};
