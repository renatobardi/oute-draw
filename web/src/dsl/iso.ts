// Vista isométrica (#447): a projeção e a geometria dos blocos e dos pisos. Sem imports de runtime: o layout, o
// compilador e os testes leem daqui. O layout automático trabalha no plano, com cada nó numa pegada quadrada; esta
// projeção leva o resultado para a tela: `X = (x − y) · 0,866` e `Y = (x + y) · 0,5 − z`
// (`docs/design/modelos-e-estilos/README.md`).

export type Point = [number, number];

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** O cos de 30°: o quanto cada passo no plano anda para o lado na tela. */
export const K = 0.866;
/** Altura das laterais do bloco e do cilindro, em px de tela; a seta chega a esta altura. */
export const BLOCK_H = 30;
/** Menor lado da pegada: o losango do topo tem `2·K·s` de largura e `s` de altura. */
export const MIN_SIDE = 84;
/** Acima disto o diagrama pesa e fica difícil de ler: o compilador avisa. */
export const BLOCK_WARNING = 15;

/** Do plano para a tela, à altura `z`. */
export const project = (x: number, y: number, z = 0): Point => [(x - y) * K, (x + y) / 2 - z];

/** O oposto de `project` em `z = 0`: onde estava no plano o ponto da tela. */
export const unproject = (px: number, py: number): Point => [py + px / (2 * K), py - px / (2 * K)];

/** Pegada de um nó no plano, quadrada, com o canto de cima à esquerda em (x, y). `cylinder`: o ícone `database`. */
export interface Foot {
  x: number;
  y: number;
  side: number;
  cylinder: boolean;
}

/** Piso de um grupo: a caixa do layout, no plano. */
export interface Floor {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** O que o compilador precisa além do `Layout`: o deslocamento que levou o canto de cima à esquerda da tela a (0, 0). */
export interface IsoLayout {
  origin: Point;
  feet: Record<string, Foot>;
  floors: Record<string, Floor>;
}

const round = (n: number) => Math.round(n * 10) / 10;
const rounded = ([x, y]: Point): Point => [round(x), round(y)];

/** Ponto do plano na tela, já com o deslocamento do desenho. */
export const place = (iso: Pick<IsoLayout, "origin">, x: number, y: number, z = 0): Point => {
  const [px, py] = project(x, y, z);
  return rounded([px + iso.origin[0], py + iso.origin[1]]);
};

/** Metade da largura e da altura da elipse do cilindro: o círculo inscrito na pegada, projetado. */
export const cylinderRadii = (side: number): [number, number] => [round(0.6124 * side), round(0.3536 * side)];

/** Os cantos do piso na tela: em cima, direita, embaixo e esquerda (o retângulo do plano, girado). */
export const floorCorners = (iso: Pick<IsoLayout, "origin">, f: Floor): Point[] => [
  place(iso, f.x, f.y),
  place(iso, f.x + f.width, f.y),
  place(iso, f.x + f.width, f.y + f.height),
  place(iso, f.x, f.y + f.height),
];

export const boundsOf = (points: readonly Point[]): Box => {
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x: round(x), y: round(y), width: round(Math.max(...xs) - x), height: round(Math.max(...ys) - y) };
};

/** A caixa do piso na tela. */
export const floorBox = (iso: Pick<IsoLayout, "origin">, f: Floor): Box => boundsOf(floorCorners(iso, f));

/** O bloco de um nó na tela. `top` é o losango (ou a elipse do cilindro) e `left` e `right` as laterais, fechadas. */
export interface Block {
  /** A caixa do losango ou da elipse do topo. */
  top: Box;
  /** Centro do topo, onde fica o nome. */
  center: Point;
  /** A silhueta inteira: o que o layout trata como a caixa do nó. */
  box: Box;
  left?: Point[];
  right?: Point[];
  /** Só no cilindro: o corpo, de uma vez (laterais e o arco de baixo). */
  body?: Point[];
}

export const blockOf = (iso: Pick<IsoLayout, "origin">, foot: Foot, height = BLOCK_H): Block => {
  const [x, y, s] = [foot.x, foot.y, foot.side];
  const [gx, gy] = place(iso, x + s / 2, y + s / 2);
  if (foot.cylinder) {
    const [rx, ry] = cylinderRadii(s);
    const top = { x: round(gx - rx), y: round(gy - height - ry), width: round(2 * rx), height: round(2 * ry) };
    // Do alto da esquerda, pelo arco de baixo, até o alto da direita.
    const body: Point[] = [[gx - rx, gy - height]];
    const steps = 16;
    for (let i = 0; i <= steps; i++) {
      const t = Math.PI - (Math.PI * i) / steps;
      body.push(rounded([gx + rx * Math.cos(t), gy + ry * Math.sin(t)]));
    }
    body.push([gx + rx, gy - height]);
    body.push(body[0]);
    return { top, center: [gx, round(gy - height)], box: boundsOf([[top.x, top.y], [top.x + top.width, top.y + top.height], ...body]), body: body.map(rounded) };
  }
  const w = round(K * s);
  const half = round(s / 2);
  const W: Point = [gx - w, gy];
  const E: Point = [gx + w, gy];
  const S: Point = [gx, gy + half];
  const up = (p: Point): Point => [p[0], round(p[1] - height)];
  const left: Point[] = [up(W), up(S), S, W, up(W)];
  const right: Point[] = [up(S), up(E), E, S, up(S)];
  const top = { x: round(gx - w), y: round(gy - half - height), width: round(2 * w), height: s };
  return { top, center: [gx, round(gy - height)], box: boundsOf([[top.x, top.y], [top.x + top.width, gy + half]]), left, right };
};

/** Onde fica a legenda: no meio da lateral esquerda, inclinada como a aresta de baixo dela. */
export const captionSpot = (block: Block): { center: Point; angle: number } | null => {
  if (!block.left) return null;
  const [, , south, west] = block.left;
  return {
    center: [round((west[0] + south[0]) / 2), round((west[1] + south[1]) / 2 - BLOCK_H / 2)],
    angle: Math.atan2(south[1] - west[1], south[0] - west[0]),
  };
};

/** Pontos da seta: no plano, na altura do topo dos blocos. */
export const edgePoints = (iso: Pick<IsoLayout, "origin">, points: readonly Point[]): Point[] => points.map(([x, y]) => place(iso, x, y, BLOCK_H));
