// Diagrama feito pelo código: o que acompanha a peça que a pessoa moveu no canvas (#565, #566, #483).
//
// 1. O quadro de um grupo leva o que o código pôs dentro dele: nós, grupos, anotações e as setas entre eles.
// 2. A ligação cujo nó andou é traçada de novo, como o painel "Estilo do diagrama" a traça (`restyle`): dobras, pontas
//    na borda e o rótulo no lugar. O canvas só leva as pontas; as dobras ficariam onde estavam.
//
// Quem move é sempre quem está nesta tela: o que chega de um colaborador já vem acertado por ele. Puro: sem DOM nem
// biblioteca.

import { readDoc, type SceneElement } from "../dsl/decompile.ts";
import { BLOCK_H } from "../dsl/iso.ts";
import { resolveStyle, restyle, routeHolds } from "../dsl/restyle.ts";

type Point = readonly [number, number];
type End = "startBinding" | "endBinding";

interface Item {
  id: string;
  type: string;
  x: number;
  y: number;
  width: number;
  height: number;
  angle?: number;
  version: number;
  versionNonce?: number;
  isDeleted?: boolean;
  elbowed?: boolean;
  roundness?: unknown;
  containerId?: string | null;
  groupIds?: readonly string[];
  points?: readonly Point[];
  startBinding?: { elementId?: unknown } | null;
  endBinding?: { elementId?: unknown } | null;
  customData?: { dsl?: Record<string, unknown> } | null;
}

export type DiagramPatch = { x?: number; y?: number; width?: number; height?: number; points?: Point[] };

export interface Followed {
  /** Por id, só o que muda. */
  patches: Map<string, DiagramPatch>;
  /** As ligações traçadas ou levadas aqui: o rótulo delas já está no lugar. */
  edges: Set<string>;
  /** Formas levadas com uma seta em cotovelo da própria biblioteca numa ponta só: é ela que a recalcula. */
  rebind: string[];
}

type Box = { x: number; y: number; width: number; height: number };
type Seen = Box & { points?: readonly Point[]; angle?: number };
/** O que conta como dentro de um quadro: a caixa e o giro dela. */
type Area = Box & { angle?: number };
/** O traçado de uma ligação e o lugar do rótulo, a partir do canto do nó de origem. */
type Route = { x: number; y: number; points: readonly Point[]; labels: Map<string, Point> };

/** Quantas viagens (quadro, peças paradas que ele cobriu) se guardam para o desfazer, no total; acima disto saem as mais antigas. */
const TRIP_BUDGET = 50_000;
/** Quantas comparações peça-quadro a conta de cópias faz por repouso; passou disto, o quadro leva tudo o que contém. */
const COMPARE_BUDGET = 1_000_000;
/** Acima de quantas cópias de um código só se comparam os quadros que tocam o que anda. */
const MANY_COPIES = 100;
/** Quantos grupos os quadros de dentro que vão junto olham, somando todos, num gesto (aninhamento fundo); acima, cada um olha só o próprio código. */
const SWEEP_BUDGET = 1_000_000;
/** O primeiro lugar de uma lista ordenada com valor >= v. */
const lower = (xs: readonly number[], v: number) => {
  let [lo, hi] = [0, xs.length];
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (xs[mid] < v) lo = mid + 1;
    else hi = mid;
  }
  return lo;
};
/** O primeiro lugar de uma lista ordenada com valor > v. */
const upper = (xs: readonly number[], v: number) => {
  let [lo, hi] = [0, xs.length];
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (xs[mid] <= v) lo = mid + 1;
    else hi = mid;
  }
  return lo;
};
/**
 * Peças por centro, ordenadas em x e em y. A consulta de uma caixa percorre o eixo em que caem menos peças: cópias empilhadas têm todas o
 * mesmo x e cópias em fila têm todas o mesmo y, e um eixo só deixaria cada consulta olhar todas.
 */
const spatial = <T>(list: readonly (readonly [number, number, T])[]) => {
  const byX = [...list].sort((a, b) => a[0] - b[0]);
  const byY = [...list].sort((a, b) => a[1] - b[1]);
  const [xs, ys] = [byX.map((e) => e[0]), byY.map((e) => e[1])];
  return (box: Box): T[] => {
    const [lx, hx, ly, hy] = [lower(xs, box.x), upper(xs, box.x + box.width), lower(ys, box.y), upper(ys, box.y + box.height)];
    const [rows, from, to] = hx - lx <= hy - ly ? [byX, lx, hx] : [byY, ly, hy];
    const out: T[] = [];
    for (let i = from; i < to; i++) {
      const [cx, cy, item] = rows[i];
      if (cx >= box.x && cx <= box.x + box.width && cy >= box.y && cy <= box.y + box.height) out.push(item);
    }
    return out;
  };
};
/** Quantos pares de faixas se guardam como "já se cobriam em repouso". */
const OVERLAP_PAIRS = 5000;
/** Abaixo disto é arredondamento. */
const NEAR = 0.5;
/** Uma dobra a mais do que isto do lugar do código foi posta à mão. */
const BENT = 2;
/** Posições de um par de nós de que se guarda o traçado, para o desfazer e o refazer. */
const REMEMBERED = 20;
/** Depois de mover um nó, por quanto tempo o traçado é conferido contra o que um colaborador manda, e quantas vezes. */
const WATCH_MS = 10_000;
const WATCH_TIMES = 5;
/** O que está no quadro chega logo atrás dele. Passado isto, a peça que chega sozinha foi movida sozinha. */
const TRAIL_MS = 1500;
/** De quantos lugares de onde um quadro saiu, movido de outra tela, se guarda a lembrança: os primeiros, onde o arrasto começou. */
const LEFT_SPOTS = 500;
/** Quantos desses lugares se olham num movimento, somados todos os quadros. Acima disto, o quadro segue com a conta que tinha. */
const SPOT_BUDGET = 100_000;

/** O quadro que esta tela leva: onde cada peça fica em relação a ele, para quando outra pessoa arrasta o mesmo quadro. */
interface Lead {
  offsets: Map<string, Point>;
  until: number;
  left: number;
  /** Quando o quadro andou pela última vez, aqui ou lá. */
  moved: number;
  /** A cena de antes de a outra pessoa começar a mover o quadro, quando ela começou primeiro: é dela que saem os lugares. */
  base?: Map<string, Seen>;
  /** Chegou de fora outra posição do quadro. */
  contested: boolean;
  /** Chegou de fora o quadro ou uma peça dele, e ainda não foi conferido. */
  dirty: boolean;
}

const metaOf = (el: Item) => {
  const m = el.customData?.dsl;
  return m && typeof m === "object" ? m : undefined;
};
// Só texto vale como id, e só número como ordem: um objeto do JSON pode nem virar texto (`{"toString": null}`).
const text = (v: unknown) => (typeof v === "string" ? v : undefined);
const order = (v: unknown) => (typeof v === "number" ? v : undefined);
const finite = (el: Item) => Number.isFinite(el.x) && Number.isFinite(el.y) && Number.isFinite(el.width) && Number.isFinite(el.height);
const drawable = (el: Item) => finite(el) && Array.isArray(el.points) && el.points.length > 1 && el.points.every((p) => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]));
const inner = (el: Item) => (Array.isArray(el.groupIds) ? el.groupIds[0] : undefined);
const endOf = (el: Item, end: End) => text(el[end]?.elementId);

const seenOf = (el: Item): Seen => ({ x: el.x, y: el.y, width: el.width, height: el.height, ...(el.points && el.type !== "freedraw" ? { points: el.points } : {}), ...(el.angle ? { angle: el.angle } : {}) });
/** Girou: o ângulo do retrato mudou. */
const turned = (a: Seen, b: Seen) => Math.abs((a.angle ?? 0) - (b.angle ?? 0)) > 1e-6;
const placed = (a: Box, b: Box) => Math.abs(a.x - b.x) < 0.01 && Math.abs(a.y - b.y) < 0.01;
const sized = (a: Box, b: Box) => Math.abs(a.width - b.width) < 0.01 && Math.abs(a.height - b.height) < 0.01;
const samePoints = (a: readonly Point[], b: readonly Point[], by = 0.01) => a === b || (a.length === b.length && a.every((p, i) => Math.abs(p[0] - b[i][0]) <= by && Math.abs(p[1] - b[i][1]) <= by));
const drawnAlike = (a: Seen, b: Seen) => placed(a, b) && samePoints(a.points ?? [], b.points ?? []);

/** As dobras (tudo menos as duas pontas) estão no mesmo lugar do quadro. */
const sameBends = (a: Seen, b: Seen, by: number) => {
  const [p, q] = [a.points ?? [], b.points ?? []];
  if (p.length !== q.length) return false;
  for (let i = 1; i < p.length - 1; i++) if (Math.abs(a.x + p[i][0] - b.x - q[i][0]) > by || Math.abs(a.y + p[i][1] - b.y - q[i][1]) > by) return false;
  return true;
};

/** A caixa que se vê: numa linha (o piso da vista isométrica), `x` e `y` são os do primeiro ponto. */
const boxOf = (el: Seen): Box => {
  if (!el.points?.length) return el;
  let [x0, y0] = [Infinity, Infinity];
  for (const [x, y] of el.points) [x0, y0] = [Math.min(x0, x), Math.min(y0, y)];
  return { x: el.x + x0, y: el.y + y0, width: el.width, height: el.height };
};
/** O que conta como dentro de um quadro. O topo de um bloco isométrico fica acima do piso dele; o giro vale. */
const areaOf = (frame: Seen): Area => {
  const b = boxOf(frame);
  const box = frame.points ? { ...b, y: b.y - BLOCK_H, height: b.height + BLOCK_H } : b;
  return frame.angle ? { ...box, angle: frame.angle } : box;
};
const holds = (area: Area, el: Seen) => {
  const e = boxOf(el);
  let [x, y] = [e.x + e.width / 2, e.y + e.height / 2];
  if (area.angle) {
    // O ponto no sistema do quadro: gira ao contrário em volta do centro dele.
    const [cx, cy, s, c] = [area.x + area.width / 2, area.y + area.height / 2, Math.sin(-area.angle), Math.cos(-area.angle)];
    [x, y] = [cx + (x - cx) * c - (y - cy) * s, cy + (x - cx) * s + (y - cy) * c];
  }
  return x >= area.x && x <= area.x + area.width && y >= area.y && y <= area.y + area.height;
};
/** A caixa que contém o quadro girado: o que a faixa cobre. */
const hull = (a: Area): Box => {
  if (!a.angle) return a;
  const [s, c] = [Math.abs(Math.sin(a.angle)), Math.abs(Math.cos(a.angle))];
  const [w, h] = [a.width * c + a.height * s, a.width * s + a.height * c];
  return { x: a.x + a.width / 2 - w / 2, y: a.y + a.height / 2 - h / 2, width: w, height: h };
};
/** Duas caixas, giradas ou não, se cobrem quando nenhuma reta paralela a um lado de uma ou da outra as separa por mais que `gap`. */
const lapping = (a: Area, b: Area, gap: number): boolean => {
  if (!a.angle && !b.angle) return Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x) > gap && Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y) > gap;
  const corners = (f: Area) => {
    const [cx, cy, s, c] = [f.x + f.width / 2, f.y + f.height / 2, Math.sin(f.angle ?? 0), Math.cos(f.angle ?? 0)];
    return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([u, v]) => [cx + ((u * f.width) / 2) * c - ((v * f.height) / 2) * s, cy + ((u * f.width) / 2) * s + ((v * f.height) / 2) * c]);
  };
  const [ca, cb] = [corners(a), corners(b)];
  for (const f of [a, b]) {
    const [s, c] = [Math.sin(f.angle ?? 0), Math.cos(f.angle ?? 0)];
    for (const [ux, uy] of [[c, s], [-s, c]]) {
      const [pa, pb] = [ca.map(([x, y]) => x * ux + y * uy), cb.map(([x, y]) => x * ux + y * uy)];
      if (Math.min(Math.max(...pa), Math.max(...pb)) - Math.max(Math.min(...pa), Math.min(...pb)) <= gap) return false;
    }
  }
  return true;
};
/** Procura, entre as caixas, uma que encoste na dada e passe em `hits`: ordena por x e por y e percorre só o trecho mais curto dos dois. */
const nearby = <T>(entries: { item: T; box: Box }[]) => {
  const sides = ([["x", "width"], ["y", "height"]] as const).map(([axis, size]) => {
    const list = [...entries].sort((a, b) => a.box[axis] - b.box[axis]);
    const widest = list.reduce((most, e) => Math.max(most, e.box[size]), 0);
    // Quantas começam antes de `value`.
    const before = (value: number) => {
      let [lo, hi] = [0, list.length];
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (list[mid].box[axis] < value) lo = mid + 1;
        else hi = mid;
      }
      return lo;
    };
    return { list, range: (b: Box) => [before(b[axis] - widest - NEAR), before(b[axis] + b[size] + NEAR)] };
  });
  return (box: Box, hits: (item: T) => boolean): boolean => {
    const [a, b] = sides.map(({ list, range }) => ({ list, range: range(box) }));
    const { list, range } = a.range[1] - a.range[0] <= b.range[1] - b.range[0] ? a : b;
    for (let i = range[0]; i < range[1]; i++) if (touch(list[i].box, box) && hits(list[i].item)) return true;
    return false;
  };
};
const touch = (a: Box, b: Box) => a.x <= b.x + b.width && b.x <= a.x + a.width && a.y <= b.y + b.height && b.y <= a.y + a.height;

/** Chave numérica de uma casela (x, y inteiros): somar 1 ao x ou ao y dá a vizinha. Fora da faixa, -1. */
const CELL_OFF = 2 ** 25;
const CELL_SPAN = 2 ** 26;
const cellKey = (x: number, y: number) => (Math.abs(x) < CELL_OFF - 1 && Math.abs(y) < CELL_OFF - 1 ? (x + CELL_OFF) * CELL_SPAN + (y + CELL_OFF) : -1);

const add = <K, T>(map: Map<K, T[]>, key: K, item: T) => {
  const list = map.get(key);
  if (list) list.push(item);
  else map.set(key, [item]);
};

export interface DiagramFollower {
  /** Os elementos que chegaram de fora: quem os mudou já levou o resto. */
  accept(elements: readonly unknown[]): void;
  /** O desenho foi trocado inteiro (código aplicado, versão restaurada): o que vier é o novo ponto de partida. */
  reset(): void;
  /** O que ficou para trás desde a última vez. `rest`: a mão está solta, e o traçado de agora é guardado para o desfazer. */
  behind(elements: readonly unknown[], rest: boolean, drop?: boolean): Followed;
  /** De volta ao traçado daqui, as ligações que a biblioteca mexeu ao recalcular as setas de `rebind`. */
  redraw(elements: readonly unknown[]): Map<string, DiagramPatch>;
}

export const followDiagram = (now: () => number = Date.now): DiagramFollower => {
  let settled: Map<string, Seen> | null = null;
  const remote = new Map<string, string>();
  /** Duas pessoas podem chegar à mesma versão com conteúdos diferentes: o desempate também conta. */
  const stamp = (el: Item) => `${el.version} ${el.versionNonce}`;
  /** Traçados já vistos de cada ligação, pela posição de um nó em relação ao outro: desfazer volta ao que era, dobra à mão inclusive. */
  const routes = new Map<string, Map<string, Route>>();
  /** Ligações com dobra posta à mão: ficam com o que a biblioteca faz. */
  const bent = new Set<string>();
  /** Ligações traçadas aqui: não têm dobra à mão. */
  const ours = new Set<string>();
  /**
   * Ligações de nós movidos nesta tela há pouco: duas pessoas ao mesmo tempo podem deixar o traçado de uma só. `ends`: as formas
   * que se moveram aqui e onde ficaram. Se outra tela mover uma delas, a seta passa a ser dela: refeita daqui, no meio do arrasto
   * de lá, voltaria um passo atrasada e, no empate de versão, venceria a de quem arrasta.
   */
  const watched = new Map<string, { until: number; left: number; ends: Item[] }>();
  /**
   * O gesto de agora é Alt e arrastar: a biblioteca deixou uma cópia nova no lugar de repouso de um quadro e levou o original. A cópia é
   * nova em relação ao último repouso, mesmo que nasça num movimento em que nada anda. Vale para o gesto inteiro, até o repouso: o que
   * não foi selecionado é da cópia que ficou, e o seguidor só acerta o que a biblioteca mesma moveu.
   */
  let alt = false;
  /** O que o seguidor levou neste gesto, desde o último repouso, e quanto somou a cada peça. Com o Alt apertado no meio do arrasto, a soma sai. */
  const carried = new Map<string, [number, number]>();

  /**
   * A última cena de repouso: de quem é cada peça se decide nela, não na cena do meio de um arrasto, onde o quadro já pode estar por
   * cima de peças que não são dele.
   */
  let rested: Map<string, Seen> | null = null;
  /** As sobreposições de faixas já vistas em repouso, com os lugares: voltar a elas (desfazer) não é sobreposição nova. */
  const knownOverlaps = new Set<string>();
  const overlapKey = (a: Box & { id: string; angle?: number }, b: Box & { id: string; angle?: number }) => {
    const at = (f: Box & { id: string; angle?: number }) => `${f.id}:${[f.x, f.y, f.width, f.height, f.angle ?? 0].map((v) => Math.round(v * 10)).join(",")}`;
    return a.id < b.id ? `${at(a)}|${at(b)}` : `${at(b)}|${at(a)}`;
  };

  const leads = new Map<string, Lead>();
  /** Em que conta de quem arrasta junto cada peça está: só em uma. */
  const offered = new Map<string, Lead>();
  /**
   * O quadro que chega movido de fora: quando, e a cena de antes. As mensagens de um arrasto trazem o quadro um passo à frente do que
   * está dentro dele, então um retrato tirado no meio teria os lugares errados.
   */
  const news = new Map<string, { at: number; scene: Map<string, Seen>; spots: Set<string> }>();
  /** Um lugar, para achar quem está nele sem olhar todos. */
  const spotOf = (at: Box) => `${Math.round(at.x * 100)} ${Math.round(at.y * 100)}`;
  /**
   * O quadro que ganhou uma cópia no lugar dele (Alt e arrastar, daqui ou de outra tela), e até quando: o que estava dentro dele ficou com
   * a cópia. A conta de quem arrasta junto e a cena de antes dele são de antes da cópia: saem, e não voltam enquanto ele seguir andando.
   */
  const parted = new Map<string, number>();
  const isParted = (id: string) => {
    const until = parted.get(id);
    if (until !== undefined && now() > until) parted.delete(id);
    return parted.has(id);
  };
  const part = (id: string) => {
    parted.set(id, now() + WATCH_MS);
    leads.delete(id);
    news.delete(id);
  };

  /** Uma peça andou com o quadro parado há algum tempo: o retrato de antes dele já não diz o lugar dela. */
  const outdated = (el: Item, was: Seen | undefined) => {
    if (!was || placed(was, el) || metaOf(el)?.k !== "node") return;
    for (const [id, heard] of news) if (now() - heard.at > TRAIL_MS) news.delete(id);
  };

  const lead = (frame: Item): Lead => {
    const until = now() + WATCH_MS;
    // O quadro que ganhou uma cópia há pouco anda sem conta de quem arrasta junto, e o prazo dele se renova.
    if (isParted(frame.id)) {
      parted.set(frame.id, until);
      return { offsets: new Map(), until, left: 0, moved: now(), contested: false, dirty: false };
    }
    const heard = news.get(frame.id);
    const base = heard && now() - heard.at <= WATCH_MS ? heard.scene : undefined;
    const known = leads.get(frame.id);
    if (known && now() <= known.until) return Object.assign(known, { until, left: WATCH_TIMES, moved: now(), base });
    const fresh: Lead = { offsets: new Map(), until, left: WATCH_TIMES, moved: now(), base, contested: !!base, dirty: !!base };
    leads.set(frame.id, fresh);
    return fresh;
  };

  /**
   * Duas pessoas arrastando o mesmo quadro: de cada peça vale a última escrita, então o quadro pode ficar com a posição de uma e um
   * nó com a da outra. As duas telas sabem onde cada peça fica no quadro e a repõem ali.
   */
  const regroup = (all: readonly Item[], before: Map<string, Seen>, moves: Map<string, DiagramPatch>, rest: boolean) => {
    for (const [id, l] of leads) if (now() > l.until) leads.delete(id);
    if (!leads.size) return;
    const live = new Map(all.filter((el) => !el.isDeleted && finite(el)).map((el) => [el.id, el]));
    for (const [id, l] of leads) {
      const [frame, was] = [live.get(id), before.get(id)];
      if (!frame || !was) continue;
      const led = !placed(was, frame) && !isRemote(frame);
      // A peça que a pessoa moveu dentro do quadro tem outro lugar agora.
      if (placed(was, frame)) for (const key of l.offsets.keys()) {
        const [el, old] = [live.get(key), before.get(key)];
        if (el && old && !placed(old, el) && !isRemote(el)) l.offsets.delete(key);
      }
      if (!l.contested || !(led || (rest && l.dirty && l.left > 0))) continue;
      const to = moves.get(id);
      let wrote = false;
      for (const [key, [ox, oy]] of l.offsets) {
        const el = live.get(key);
        const [x, y] = [(to?.x ?? frame.x) + ox, (to?.y ?? frame.y) + oy];
        if (!el || placed({ ...el, ...moves.get(key) }, { ...el, x, y })) continue;
        moves.set(key, { ...moves.get(key), x, y });
        wrote = true;
      }
      if (rest) l.dirty = false;
      if (!led && wrote) l.left--;
    }
  };

  const isRemote = (el: Item) => remote.get(el.id) === stamp(el);

  /**
   * A viagem de um quadro no repouso: de onde, para onde e as peças do código dele que ele cobriu paradas. Uma pilha por quadro: a volta
   * exata da última viagem deixa essas peças onde estão (desfazer) e a tira da pilha.
   */
  type Trip = { to: Box; from: Box; pieces: { id: string; spot: Box }[] };
  /** `at` viagens valem; as de depois delas foram desfeitas e voltam com o refazer (a volta exata delas). */
  const trips = new Map<string, { list: Trip[]; at: number }>();
  let tripTotal = 0;
  const sameBox = (a: Box, b: Box) => Math.abs(a.x - b.x) < NEAR && Math.abs(a.y - b.y) < NEAR && Math.abs(a.width - b.width) < NEAR && Math.abs(a.height - b.height) < NEAR;

  /** Um quadro de um código, no último repouso. */
  type Entry = { id: string; place: Seen; area: Area; box: Box };
  /** A conta de cópias de um repouso, guardada até o próximo: o que cada quadro leva, as tabelas de lugares e quantas comparações já se fez. */
  const memo = {
    verdicts: new Map<string, boolean>(),
    tables: new Map<string, Map<number, number> | null>(),
    rivals: new Map<string, Entry[]>(),
    entries: new Map<string, { list: Entry[]; xs: number[]; wide: number }>(),
    spent: 0,
  };
  const clearMemo = () => {
    memo.verdicts.clear();
    memo.tables.clear();
    memo.rivals.clear();
    memo.entries.clear();
    memo.spent = 0;
  };
  /** Quantas comparações cabem ainda neste repouso. */
  const spend = (n: number) => (memo.spent += n) <= COMPARE_BUDGET;

  const around = (table: Map<number, number>, x: number, y: number) => {
    let n = 0;
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) n += table.get(cellKey(x + a, y + b)) ?? 0;
    return n;
  };

  const carry = (all: readonly Item[], before: Map<string, Seen>, frames: Item[], labelsOf: (el: Item) => Item[], snapped: ReadonlyMap<string, Item>) => {
    const moves = new Map<string, DiagramPatch>();
    const rebind = new Set<string>();
    const pulled = new Set<string>();
    /** O que a biblioteca levou junto com a faixa e que voltou com ela para o lugar de antes. */
    const homed = new Set<string>();
    // Girar um quadro não leva nada: o ângulo do retrato mudou. Arrastar um quadro girado leva o que está dentro dele.
    const moved = frames.filter((el) => {
      const was = before.get(el.id);
      return was && sized(was, el) && !turned(was, seenOf(el)) && (!placed(was, el) || snapped.has(el.id)) && !isRemote(el);
    });
    // Alt e arrastar (e o refazer dele): a biblioteca põe a cópia nova no lugar que o original tinha no clique (o do último repouso) e leva
    // o original. A cópia é nova em relação ao último repouso, e não ao movimento anterior: com o Shift, que trava o eixo, ou com a grade,
    // ela nasce num movimento em que nada sai do lugar. A cópia que chega de outra tela não faz deste gesto um Alt, mas separa o quadro.
    const twin = (a: Item, b: Item) => metaOf(a)!.gid === metaOf(b)!.gid;
    const home = rested ?? before;
    const fresh = frames.filter((el) => !home.has(el.id));
    let began = false;
    if (fresh.length) {
      const copies = new Map(fresh.map((f) => [`${text(metaOf(f)!.gid)} ${spotOf(f)}`, f]));
      let looks = SPOT_BUDGET;
      for (const el of frames) {
        const rest = home.get(el.id);
        if (!rest) continue;
        const gid = text(metaOf(el)!.gid);
        let copy = copies.get(`${gid} ${spotOf(rest)}`);
        const heard = copy ? undefined : news.get(el.id);
        if (heard && now() - heard.at <= WATCH_MS) for (const left of heard.spots) if (--looks < 0 || (copy = copies.get(`${gid} ${left}`))) break;
        if (!copy) continue;
        part(el.id);
        if (!alt && !isRemote(copy)) began = true;
      }
    }
    if (!moved.length && !(began && carried.size)) {
      if (began) alt = true;
      return { moves, rebind, pulled, homed };
    }
    // O desfazer dele: a cópia some do lugar aonde o original volta.
    const gone = alt || began ? [] : all.filter((el) => el.isDeleted && before.has(el.id) && metaOf(el)?.k === "group" && !isRemote(el));
    if (began || (gone.length > 0 && moved.some((el) => gone.some((g) => twin(g, el) && placed(before.get(g.id)!, el))))) alt = true;

    // O que está direto em cada grupo, e a parte de cada nó, grupo ou anotação pelo id do código.
    const children = new Map<string, string[]>();
    const members = new Map<string, Item[]>();
    const frameBy = new Map<string, Item[]>();
    const sisters = new Map<string, Item[]>();
    const strays = new Map<string, [number, number][]>();
    // As partes de cada peça: as sem grupo do canvas (se conferem pelo lugar) e, por grupo do canvas, as do mesmo grupo (a cópia repete os ids do código).
    const pieces = new Map<string, Item[]>();
    const grouped = new Map<string, Item[]>();
    const keep = (key: string, el: Item) => {
      const g = inner(el);
      if (g === undefined) add(pieces, key, el);
      else add(grouped, `${key}|${g}`, el);
    };
    const notes: Item[] = [];
    const inside = new Map<string, Item[]>(); // forma → textos presos a ela
    const arrowsBy = new Map<string, Item[]>(); // forma → setas presas a ela
    const slot = new Map<string, number>(); // lugar na ordem do desenho
    const still = (el: Item) => {
      const was = before.get(el.id);
      return !!was && drawnAlike(was, seenOf(el));
    };
    const byId = new Map<string, Item>();
    all.forEach((el, i) => {
      if (!byId.has(el.id)) byId.set(el.id, el);
      if (el.isDeleted || !finite(el)) return;
      slot.set(el.id, i);
      const m = metaOf(el);
      if (el.type === "arrow") {
        if (m?.k === "msg" || !drawable(el)) return;
        const [a, b] = [endOf(el, "startBinding"), endOf(el, "endBinding")];
        if (a !== undefined) add(arrowsBy, a, el);
        if (b !== undefined && b !== a) add(arrowsBy, b, el);
      } else if (el.type === "text" && el.containerId) add(inside, el.containerId, el);
      else if (m?.k === "node" || m?.k === "group") {
        const own = text(m.k === "node" ? m.id : m.gid);
        const parent = text(m.k === "node" ? m.group : m.parent);
        if (own === undefined) return;
        const was = before.get(el.id);
        if (was) add(sisters, m.k === "node" ? `n ${own}` : `g ${own}`, el);
        if (was && m.k === "group") add(frameBy, own, el);
        if (parent === undefined) return;
        if (m.k === "group") add(children, parent, own);
        // A que um colaborador acabou de mover, ele mesmo levou (`still`); a que ele moveu antes, ou só mandou, é do quadro como as outras.
        if (!was) return;
        add(members, parent, el);
        if (m.k === "node" && !placed(was, el) && !isRemote(el)) add(strays, parent, [el.x - was.x, el.y - was.y]);
      } else if (m?.k === "nlabel" || m?.k === "ncaption" || m?.k === "icon" || m?.k === "nside") keep(`n ${text(m.id)}`, el);
      else if (m?.k === "gpill" || m?.k === "gname") keep(`g ${text(m.gid)}`, el);
      else if (m?.k === "note" || m?.k === "mark") {
        notes.push(el);
        if (order(m.i) !== undefined && before.has(el.id)) add(sisters, `${m.k} ${order(m.i)}`, el);
      } else if (m?.k === "ntext" || m?.k === "nline" || m?.k === "mpill" || m?.k === "mlabel") keep(`${m.k === "ntext" || m.k === "nline" ? "t" : "m"} ${order(m.i)}`, el);
    });
    // A frame de um grupo também é uma peça do pai; o quadro de cima de tudo não tem pai e não entra em `members`.
    const codeOf = (el: Item) => {
      const m = metaOf(el);
      if (m?.k === "node" && text(m.id) !== undefined) return `n ${text(m.id)}`;
      if (m?.k === "group" && text(m.gid) !== undefined) return `g ${text(m.gid)}`;
      return (m?.k === "note" || m?.k === "mark") && order(m.i) !== undefined ? `${m.k} ${order(m.i)}` : undefined;
    };

    const claimed = new Set<string>();
    // Onde cada peça estava no último repouso. Sem retrato dela (peça nova), vale a cena de antes.
    const hold = (id: string, from: Map<string, Seen>) => (rested ?? from).get(id) ?? from.get(id);
    // O Alt veio no meio do arrasto: o que o seguidor já tinha levado volta para onde estava no repouso, com a cópia. A seta volta inteira
    // quando as duas formas dela estão no lugar do repouso; a outra é traçada de novo adiante.
    if (began && rested) {
      // A peça levada perde o que o seguidor somou a ela, e não mais que isso: o que um colaborador somou no meio do gesto fica.
      const back = (el: Item, spot: Seen) => {
        const [sx, sy] = carried.get(el.id)!;
        const at = { x: el.x - sx, y: el.y - sy };
        return Math.abs(spot.x - at.x) < 0.01 && Math.abs(spot.y - at.y) < 0.01 ? { x: spot.x, y: spot.y } : at;
      };
      const home = (id: string | undefined) => {
        const [el, spot] = [id === undefined ? undefined : byId.get(id), id === undefined ? undefined : rested!.get(id)];
        if (!el || !spot) return false;
        const at = carried.has(el.id) && el.type !== "arrow" ? back(el, spot) : el;
        return Math.abs(spot.x - at.x) < 0.01 && Math.abs(spot.y - at.y) < 0.01;
      };
      for (const id of carried.keys()) {
        const [el, spot] = [byId.get(id), rested.get(id)];
        if (!el || !spot || el.isDeleted) continue;
        if (el.type !== "arrow") moves.set(id, back(el, spot));
        else if (still(el) && spot.points && home(endOf(el, "startBinding")) && home(endOf(el, "endBinding"))) {
          moves.set(id, { x: spot.x, y: spot.y, points: [...spot.points], ...extent(spot.points) });
          // O rótulo foi posto junto do traçado de quando a seta foi puxada: volta com ela.
          for (const label of labelsOf(el)) {
            const at = rested.get(label.id);
            if (at && !placed(at, label)) moves.set(label.id, { x: at.x, y: at.y });
          }
        }
      }
    }
    // As peças de um grupo (e as notas) ordenadas pelo centro, no último repouso: um quadro só olha as que estão na faixa dele.
    const ranked = new Map<string, (box: Box) => Item[]>();
    const rank = (key: string, list: Item[]) => {
      const known = ranked.get(key);
      if (known) return known;
      const out = spatial(
        list.map((el) => {
          const b = boxOf(hold(el.id, before) ?? seenOf(el));
          return [b.x + b.width / 2, b.y + b.height / 2, el] as const;
        }),
      );
      ranked.set(key, out);
      return out;
    };
    /** As peças da lista que podem estar dentro da área (pelo centro): tudo, na conta de quem arrasta junto. */
    const near = (key: string, list: Item[], area: Area, every: boolean): Item[] => {
      if (every || list.length < 16) return list;
      return rank(key, list)(hull(area));
    };

    // Os quadros de um código no último repouso, ordenados pelo canto: os que tocam um quadro ficam num trecho.
    const entriesOf = (gid: string) => {
      const known = memo.entries.get(gid);
      if (known) return known;
      const list: Entry[] = [];
      for (const f of frameBy.get(gid) ?? []) {
        const place = hold(f.id, before);
        if (place && rested?.has(f.id)) {
          const area = areaOf(place);
          list.push({ id: f.id, place, area, box: hull(area) });
        }
      }
      list.sort((a, b) => a.box.x - b.box.x);
      const out = { list, xs: list.map((e) => e.box.x), wide: Math.max(0, ...list.map((e) => e.box.width)) };
      memo.entries.set(gid, out);
      return out;
    };
    /** Os outros quadros do mesmo código que tocam este; com muitas cópias, só os do trecho que o toca. */
    const rivalsOf = (host: Item, me: Entry, gid: string): Entry[] => {
      const known = memo.rivals.get(host.id);
      if (known) return known;
      const { list, xs, wide } = entriesOf(gid);
      const out: Entry[] = [];
      const start = list.length > MANY_COPIES ? lower(xs, me.box.x - wide) : 0;
      for (let i = start; i < list.length; i++) {
        if (list.length > MANY_COPIES && xs[i] > me.box.x + me.box.width) break;
        if (!spend(1)) break;
        const e = list[i];
        if (e.id !== host.id && (list.length <= MANY_COPIES || touch(e.box, me.box))) out.push(e);
      }
      memo.rivals.set(host.id, out);
      return out;
    };

    const size = (el: Item) => before.get(el.id)!.width * before.get(el.id)!.height;
    // De fora para dentro: o quadro de fora leva o de dentro, que não leva de novo o que já foi.
    for (const frame of moved.sort((a, b) => size(b) - size(a))) {
      if (claimed.has(frame.id)) continue;
      // Com Alt, a cópia nova ficou no lugar do quadro, com o que havia dentro: nenhum quadro leva nada neste gesto, e a faixa volta ao lugar
      // como as outras. No repouso o gesto acaba: no seguinte o quadro é um quadro como os outros.
      const empty = alt;
      const was = before.get(frame.id)!;
      const [dx, dy] = [frame.x - was.x, frame.y - was.y];
      const session = lead(frame);
      const from = session.base ?? before;
      // O que cada peça continha no último repouso; só a conta de quem arrasta junto (colaborador) usa a cena de antes.
      const place = (id: string) => (session.base ? from.get(id) : hold(id, before));
      const area = areaOf(place(frame.id) ?? from.get(frame.id) ?? was);
      // O que um desfazer deixa: as peças que a última viagem deste quadro cobriu paradas, quando ele faz a volta exata.
      const left = new Set<string>();
      if (!session.base) {
        const [rest, now] = [hold(frame.id, before), seenOf(frame)];
        const tape = trips.get(frame.id);
        // A volta exata da última viagem (desfazer) ou a ida de novo de uma desfeita (refazer): as peças que ela cobriu paradas ficam onde estão.
        const [back, again] = tape ? [tape.list[tape.at - 1], tape.list[tape.at]] : [];
        const trip = back && rest && sameBox(back.to, rest) && sameBox(back.from, now) ? back : again && rest && sameBox(again.from, rest) && sameBox(again.to, now) ? again : undefined;
        for (const t of trip?.pieces ?? []) {
          const piece = byId.get(t.id);
          const at = hold(t.id, before);
          // A peça está agora onde estava quando o quadro a cobriu: se este mesmo arrasto já a levou, ela é do quadro como as outras.
          if (piece && at && sameBox(t.spot, seenOf(piece)) && sameBox(t.spot, at)) left.add(t.id);
        }
      }
      const withinOf = (host: Item, blank = false) => {
        const gids = new Set<string>(blank ? [] : [text(metaOf(host)!.gid)!]);
        // A faixa da raia não tem grupo filho: os gids filhos podem ser de um fluxo ao lado.
        if (stackOf(host) === undefined) for (const gid of gids) for (const child of children.get(gid) ?? []) gids.add(child);
        return gids;
      };
      // Com Alt, a faixa não leva nada que ficou: só o que a biblioteca mesma moveu junto com ela (o passo selecionado) a segue, até onde ela pousou.
      const lib = snapped.get(frame.id) ?? frame;
      const home = place(frame.id) ?? was;
      const [lx, ly] = [lib.x - home.x, lib.y - home.y];
      const withIt = (el: Item) => {
        const old = place(el.id);
        return !!old && !carried.has(el.id) && (Math.abs(lx) > NEAR || Math.abs(ly) > NEAR) && Math.abs(el.x - old.x - lx) < NEAR && Math.abs(el.y - old.y - ly) < NEAR;
      };
      const within = withinOf(frame);
      // Nó de dentro que andou outro tanto: o desenho foi refeito (desfazer de "Aplicar"), e não arrastado.
      if (!session.base && !snapped.has(frame.id) && [...within].some((gid) => (strays.get(gid) ?? []).some(([sx, sy]) => Math.abs(sx - dx) > NEAR || Math.abs(sy - dy) > NEAR))) continue;

      /**
       * O quadro leva a peça que estava dentro dele no último repouso. Com outro quadro do mesmo código tocando este, ela fica se também está
       * dentro do outro e o lugar dela lá (a posição em relação ao canto, arredondada a 1 px, com 1 px de folga) se repete em mais cópias do que
       * aqui; no empate vale o último quadro antes dela na ordem do desenho, e sem nenhum antes ela vai. Passou do teto de comparações, leva tudo.
       */
      const takes = (host: Item, hostArea: Area, el: Item): boolean => {
        const spot = place(el.id) ?? before.get(el.id);
        if (!spot || !holds(hostArea, spot)) return false;
        if (session.base) return true;
        if (left.has(el.id)) return false;
        const key = `${host.id}|${el.id}`;
        const known = memo.verdicts.get(key);
        if (known !== undefined) return known;
        const verdict = (() => {
          const [code, gid] = [codeOf(el), text(metaOf(host)!.gid)];
          if (memo.spent > COMPARE_BUDGET || code === undefined || gid === undefined) return true;
          const hostPlace = place(host.id) ?? seenOf(host);
          const me: Entry = { id: host.id, place: hostPlace, area: hostArea, box: hull(hostArea) };
          const rivals = rivalsOf(host, me, gid);
          if (!rivals.length) return true;
          const group = [me, ...rivals];
          if (!spend(rivals.length)) return true;
          const candidates = group.filter((g) => g === me || holds(g.area, spot));
          if (candidates.length < 2) return true;
          const tableKey = `${host.id}|${code}`;
          let table = memo.tables.get(tableKey);
          if (table === undefined) {
            table = new Map();
            for (const q of sisters.get(code) ?? []) {
              const qp = place(q.id);
              if (!qp) continue;
              if (!spend(group.length)) {
                table = null;
                break;
              }
              for (const g of group) {
                if (!holds(g.area, qp)) continue;
                const k = cellKey(Math.round(qp.x - g.place.x), Math.round(qp.y - g.place.y));
                if (k >= 0) table.set(k, (table.get(k) ?? 0) + 1);
              }
            }
            memo.tables.set(tableKey, table);
          }
          if (!table) return true;
          const counts = candidates.map((g) => around(table!, Math.round(spot.x - g.place.x), Math.round(spot.y - g.place.y)));
          const best = Math.max(...counts);
          const tied = candidates.filter((_, k) => counts[k] === best);
          if (!tied.includes(me)) return false;
          const index = slot.get(el.id) ?? Infinity;
          let pick: Entry | undefined;
          for (const g of tied) if ((slot.get(g.id) ?? Infinity) < index && (!pick || slot.get(g.id)! > slot.get(pick.id)!)) pick = g;
          return !pick || pick === me;
        })();
        memo.verdicts.set(key, verdict);
        return verdict;
      };

      const unit = new Set<string>([frame.id]);
      const shift = (el: Item) => {
        note(el);
        // Com Alt, só o que a biblioteca levou com o quadro o segue até onde ele pousa; o resto ficou com a cópia.
        if (empty && !withIt(el)) return;
        const old = before.get(el.id);
        // Faixa devolvida: o que a biblioteca levou junto (um passo selecionado com ela) volta para onde a faixa ficou.
        if (snapped.has(frame.id) && old && !still(el)) {
          if (!placed({ ...old, x: old.x + dx, y: old.y + dy }, el)) moves.set(el.id, { x: old.x + dx, y: old.y + dy });
          homed.add(el.id);
        } else if ((dx || dy) && still(el)) {
          moves.set(el.id, { x: el.x + dx, y: el.y + dy });
          bring(el.id, dx, dy);
        }
      };
      const bring = (id: string, x: number, y: number) => {
        const sum = carried.get(id);
        carried.set(id, [(sum?.[0] ?? 0) + x, (sum?.[1] ?? 0) + y]);
      };
      const note = (el: Item) => {
        const [spot, corner] = [from.get(el.id), from.get(frame.id)];
        if (spot && corner && !session.offsets.has(el.id)) session.offsets.set(el.id, [spot.x - corner.x, spot.y - corner.y]);
        // Cada peça fica na conta de um quadro só.
        const prev = offered.get(el.id);
        if (prev && prev !== session) prev.offsets.delete(el.id);
        offered.set(el.id, session);
      };
      // A etiqueta e o nome são partes do quadro e ficam no lugar deles nele: a biblioteca os move com ele; selecionada só a caixa, vão
      // atrás dela. Com Alt ficam com a cópia, a menos que a biblioteca os tenha levado.
      const [tag, within_] = [`g ${text(metaOf(frame)!.gid)}`, inner(frame)];
      for (const p of within_ === undefined ? pieces.get(tag) ?? [] : grouped.get(`${tag}|${within_}`) ?? []) {
        const old = before.get(p.id);
        if (!old) continue;
        note(p);
        if (empty && !withIt(p)) continue;
        // A faixa devolvida ao lugar: a etiqueta e o nome vão para onde a faixa ficou.
        if (!(snapped.has(frame.id) || still(p)) || placed({ ...old, x: old.x + dx, y: old.y + dy }, p)) continue;
        moves.set(p.id, { x: old.x + dx, y: old.y + dy });
        if (!snapped.has(frame.id)) bring(p.id, old.x + dx - p.x, old.y + dy - p.y);
      }
      if (snapped.has(frame.id)) moves.set(frame.id, { x: frame.x, y: frame.y });
      const take = (el: Item) => {
        unit.add(el.id);
        claimed.add(el.id);
        for (const t of [el, ...(inside.get(el.id) ?? [])]) shift(t);
      };
      // As partes de uma peça: as do mesmo grupo do canvas (a cópia do diagrama repete os ids do código).
      const takeWith = (owner: Item, key: string, hostArea: Area) => {
        take(owner);
        const g = inner(owner);
        for (const p of pieces.get(key) ?? []) if (!claimed.has(p.id) && holds(hostArea, place(p.id) ?? seenOf(p))) take(p);
        if (g !== undefined) for (const p of grouped.get(`${key}|${g}`) ?? []) if (!claimed.has(p.id)) take(p);
      };
      const nodes = new Set<string>();
      const deeper: Item[] = [];
      let sweepWork = 0;
      const list = (v: unknown) => (Array.isArray(v) ? v : []);
      /** O que está dentro de `host`: nós, quadros filhos e anotações. Um quadro filho que vai junto leva também o que está dentro dele. */
      const sweep = (host: Item, hostArea: Area, gids: Set<string>) => {
        for (const gid of gids) {
          for (const el of near(`m ${gid}`, members.get(gid) ?? [], hostArea, !!session.base)) {
            // A faixa não tem grupo filho: o quadro de um fluxo ao lado, com o mesmo código de pai, não é dela.
            if (claimed.has(el.id) || (stackOf(host) !== undefined && metaOf(el)!.k === "group") || (empty && !withIt(el)) || !takes(host, hostArea, el)) continue;
            const m = metaOf(el)!;
            if (m.k === "node") nodes.add(text(m.id)!);
            else deeper.push(el);
            takeWith(el, m.k === "node" ? `n ${text(m.id)}` : `g ${text(m.gid)}`, hostArea);
          }
        }
      };
      /** As anotações vão com o quadro que leva tudo o que elas citam, em um quadro de fora ou nos de dentro que vão junto. */
      const sweepNotes = (hosts: { host: Item; area: Area }[], gids: Set<string>) => {
        for (const { host, area: hostArea } of hosts) {
          for (const el of near("notes", notes, hostArea, !!session.base)) {
            const m = metaOf(el)!;
            const [ids, kids] = m.k === "note" ? [m.node === undefined ? [] : [m.node], m.gid === undefined ? [] : [m.gid]] : [list(m.nodes), list(m.gids)];
            if (claimed.has(el.id) || !before.has(el.id) || !(ids.length || kids.length) || (empty && !withIt(el))) continue;
            if (takes(host, hostArea, el) && ids.every((id) => nodes.has(id as string)) && kids.every((id) => gids.has(id as string))) takeWith(el, `${m.k === "note" ? "t" : "m"} ${order(m.i)}`, hostArea);
          }
        }
      };
      sweep(frame, area, within);
      const hosts = [{ host: frame, area }];
      const every = new Set(within);
      for (let k = 0; k < deeper.length; k++) {
        const child = deeper[k];
        const childArea = areaOf(place(child.id) ?? seenOf(child));
        // O quadro de dentro leva o que é do código dele e dos grupos dentro dele; a conta do conjunto todo tem teto (aninhamento fundo): acima dele só o código do próprio quadro.
        const inner = sweepWork < SWEEP_BUDGET ? withinOf(child) : new Set([text(metaOf(child)!.gid)!]);
        sweepWork += inner.size;
        sweep(child, childArea, inner);
        hosts.push({ host: child, area: childArea });
        for (const g of inner) every.add(g);
      }
      sweepNotes(hosts, every);
      const done = new Set<string>();
      for (const id of [...unit]) {
        for (const el of arrowsBy.get(id) ?? []) {
          if (done.has(el.id)) continue;
          done.add(el.id);
          const [a, b] = [endOf(el, "startBinding"), endOf(el, "endBinding")];
          const [ha, hb] = [a !== undefined && unit.has(a), b !== undefined && unit.has(b)];
          if (claimed.has(el.id) || !(ha || hb)) continue;
          if (!(ha && hb) && !still(el)) continue;
          if (ha && hb) {
            claimed.add(el.id);
            for (const t of [el, ...(inside.get(el.id) ?? []), ...labelsOf(el)]) shift(t);
          } else if (el.elbowed) rebind.add((ha ? a : b)!);
          else {
            // A que cruza a borda: a ponta presa vai com a forma, e o resto fica. A do código é traçada depois.
            pulled.add(el.id);
            bring(el.id, 0, 0);
            const points = el.points!.map(([x, y]): Point => (ha ? [x - dx, y - dy] : [x, y]));
            if (ha) points[0] = [0, 0];
            else points[points.length - 1] = [points[points.length - 1][0] + dx, points[points.length - 1][1] + dy];
            moves.set(el.id, { ...(ha ? { x: el.x + dx, y: el.y + dy } : {}), points, ...extent(points) });
          }
        }
      }
    }
    return { moves, rebind, pulled, homed };
  };

  /** Onde cada faixa da raia fica quando a mão está solta: ao soltar, ela volta à linha ou à coluna daqui (#589). */
  const slots = new Map<string, Seen>();

  /**
   * O eixo em que as faixas da raia de um quadro se empilham (linhas na raia deitada, colunas na em pé), dito pelo próprio quadro; sem
   * raia, nada. Um desenho salvo antes dessa marca só a tem pelo documento, e vale o dele enquanto nenhum quadro traz a marca.
   */
  let legacy: "x" | "y" | undefined;
  const stackOf = (f: Item): "x" | "y" | undefined => {
    const lane = metaOf(f)?.lane;
    return lane === "x" || lane === "y" ? lane : legacy;
  };

  /**
   * As faixas da raia são coladas, então uma faixa solta sobre a vizinha ficaria por cima dela. Na soltura, e só pelo que está no desenho
   * agora (sem lembrar de que cópia é cada faixa), as faixas que andaram o mesmo formam um grupo, e o grupo decide de uma vez: se uma
   * delas passa a cobrir uma faixa fora do grupo que não cobria antes do arrasto, todas voltam, primeiro só no eixo em que as faixas se empilham (o do processo fica onde a pessoa
   * deixou) e, se no lugar onde pousam ainda cobrem alguma, ao lugar de antes nos dois eixos. Uma raia inteira movida (tudo selecionado,
   * a cópia colada) é um grupo: as faixas dela não se comparam entre si e ficam onde foram soltas, a menos que cubram a faixa de outra raia.
   * Só entram os quadros de raia, cada um com o eixo que o próprio quadro diz. Devolve a faixa como a biblioteca a deixou, por id.
   */
  const settleLanes = (frames: Item[]): Map<string, Item> => {
    const snapped = new Map<string, Item>();
    // As faixas que andaram são as que têm lugar de repouso; as novas (a cópia do Alt) também contam como obstáculo.
    const every = frames.filter((f) => stackOf(f) !== undefined);
    const lanes = every.filter((f) => slots.has(f.id));
    const by = (f: Item): [number, number] => [f.x - slots.get(f.id)!.x, f.y - slots.get(f.id)!.y];
    const free = (f: Item) => !isRemote(f) && sized(slots.get(f.id)!, f);
    const groups: Item[][] = [];
    for (const f of lanes) {
      const [dx, dy] = by(f);
      if ((Math.abs(dx) < NEAR && Math.abs(dy) < NEAR) || !free(f)) continue;
      const same = groups.find(([g]) => Math.abs(by(g)[0] - dx) < NEAR && Math.abs(by(g)[1] - dy) < NEAR);
      if (same) same.push(f);
      else groups.push([f]);
    }
    if (!groups.length) return snapped;
    const groupOf = new Map<string, number>();
    groups.forEach((g, i) => g.forEach((f) => groupOf.set(f.id, i)));
    // 0: onde a biblioteca deixou; 1: devolvida no eixo das faixas; 2: ao lugar de antes; 3: ao lugar de antes ocupado (a cópia do Alt): depois da última faixa.
    const level = groups.map(() => 0);
    const after = groups.map(() => 0);
    const at = (f: Item): Item => {
      const i = groupOf.get(f.id);
      if (i === undefined || !level[i]) return f;
      const slot = slots.get(f.id)!;
      const axis = stackOf(f)!;
      if (level[i] === 3) return { ...f, x: slot.x, y: slot.y, [axis]: slot[axis] + after[i] };
      return level[i] === 2 ? { ...f, x: slot.x, y: slot.y } : { ...f, [axis]: slot[axis] };
    };
    const covers = (a: Item, b: Item) => lapping(a, b, NEAR);
    // Onde acaba a última faixa que não é do grupo, no eixo das faixas, e quanto o grupo precisa andar para começar ali.
    const behindLast = (i: number) => {
      const group = groups[i];
      const axis = stackOf(group[0])!;
      const size = axis === "x" ? "width" : "height";
      const end = Math.max(...every.filter((h) => groupOf.get(h.id) !== i && stackOf(h) === axis).map((h) => { const b = hull(h); return b[axis] + b[size]; }));
      const start = Math.min(...group.map((f) => slots.get(f.id)![axis]));
      return Number.isFinite(end) ? Math.max(0, end - start) : 0;
    };
    // Cada faixa em todos os lugares em que pode ficar: a pergunta só olha as que estão perto, e não o desenho inteiro.
    // O nível 3 depende das outras, então o grupo que chega a ele entra em `last` e é olhado sempre.
    const near = nearby(every.flatMap((h) => {
      const slot = groupOf.has(h.id) && slots.get(h.id)!;
      return (slot ? [h, { ...h, [stackOf(h)!]: slot[stackOf(h)!] }, { ...h, x: slot.x, y: slot.y }] : [h]).map((place) => ({ item: h, box: hull(place) }));
    }));
    const last: Item[] = [];
    const lands = (f: Item, i: number) => {
      const here = at(f);
      const hits = (h: Item) => {
        if (groupOf.get(h.id) === i) return false;
        const there = at(h);
        return covers(here, there) && !knownOverlaps.has(overlapKey(here, there));
      };
      return near(hull(here), hits) || last.some(hits);
    };
    for (let again = true; again; ) {
      again = false;
      groups.forEach((group, i) => {
        if (level[i] === 3 || !group.some((f) => lands(f, i))) return;
        level[i] = level[i] === 2 ? 3 : group.every((f) => Math.abs(by(f)[stackOf(f) === "x" ? 0 : 1]) < NEAR) || level[i] === 1 ? 2 : 1;
        if (level[i] === 3) {
          after[i] = behindLast(i);
          for (const f of group) last.push(f);
        }
        again = true;
      });
    }
    groups.forEach((group, i) => {
      if (!level[i]) return;
      for (const f of group) {
        frames[frames.indexOf(f)] = at(f);
        snapped.set(f.id, f);
      }
    });
    return snapped;
  };

  const behind = (raw: readonly unknown[], rest: boolean, drop = false): Followed => {
    const all = raw as readonly Item[];
    const none: Followed = { patches: new Map(), edges: new Set(), rebind: [] };
    let any = false;
    for (const el of all) {
      const k = el.customData?.dsl?.k;
      if ((k === "node" || k === "group") && !el.isDeleted) {
        any = true;
        break;
      }
    }
    // Desenho sem diagrama: nada a guardar nem a comparar.
    if (!any) {
      settled = new Map();
      return none;
    }
    const before = settled;
    const next = new Map<string, Seen>();
    settled = next;
    const byId = new Map<string, Item>();
    const frames: Item[] = [];
    const links: Item[] = [];
    const named = new Map<string, Item[]>();
    // O rótulo de uma cópia do diagrama cita a seta do original: vale o que está no grupo do canvas da seta.
    const labelsOf = (el: Item) => (named.get(el.id) ?? []).filter((l) => inner(l) === undefined || inner(l) === inner(el));
    for (const el of all) {
      const m = metaOf(el);
      if (el.isDeleted || (!m && el.type !== "arrow" && !el.containerId) || !finite(el)) continue;
      if ((el.type === "arrow" || el.type === "line") && !drawable(el)) continue;
      next.set(el.id, seenOf(el));
      if (news.size && !isRemote(el)) outdated(el, before?.get(el.id));
      if (m || el.containerId) byId.set(el.id, el);
      if (m?.k === "group" && text(m.gid) !== undefined) frames.push(el);
      else if (m?.k === "edge" && el.type === "arrow") links.push(el);
      else if ((m?.k === "epill" || m?.k === "elabel") && text(m.edge) !== undefined) add(named, text(m.edge)!, el);
    }

    const marked = frames.some((f) => metaOf(f)?.lane !== undefined);
    const doc = marked ? undefined : readDoc(all as unknown as SceneElement[])?.doc;
    legacy = doc?.kind === "swimlane" ? (doc.style.direction === "down" || doc.style.direction === "up" ? "x" : "y") : undefined;
    const swimlane = !!before && (rest || drop) && frames.some((f) => stackOf(f) !== undefined);
    const { moves, rebind, pulled, homed } = carry(all, before ?? new Map(), frames, labelsOf, swimlane ? settleLanes(frames) : new Map());
    if (before) regroup(all, before, moves, rest);
    const edges = new Set<string>();
    const at = (el: Item): Item => (moves.has(el.id) ? { ...el, ...moves.get(el.id) } as Item : el);

    const wanted: { el: Item; a: Item; b: Item; key: string }[] = [];
    const patchRoute = (el: Item, a: Item, route: Route) => {
      const [x, y] = [a.x + route.x, a.y + route.y];
      moves.delete(el.id);
      if (!drawnAlike(seenOf(el), { ...seenOf(el), x, y, points: route.points })) moves.set(el.id, { x, y, points: [...route.points], ...extent(route.points) });
      for (const label of labelsOf(el)) {
        const spot = route.labels.get(label.id);
        if (spot && !placed({ ...label, x: a.x + spot[0], y: a.y + spot[1] }, label)) moves.set(label.id, { x: a.x + spot[0], y: a.y + spot[1] });
      }
      edges.add(el.id);
    };

    /** Mais de uma peça do diagrama mudou aqui nesta chamada (andou, nasceu, sumiu): não é a mão numa seta só. O rótulo da seta não conta. */
    let many: boolean | undefined;
    const busy = () => {
      if (many !== undefined) return many;
      let [kept, changed] = [0, 0];
      for (const [id, seen] of next) {
        const was = before!.get(id);
        if (was) kept++;
        const el = byId.get(id);
        const k = el && metaOf(el)?.k;
        if (!el || k === "epill" || k === "elabel" || isRemote(el)) continue;
        if (!was || !drawnAlike(was, seen) || !sized(was, seen)) changed++;
      }
      return (many = before!.size - kept + changed > 1);
    };
    /** As que se refazem por causa do que um colaborador mandou. */
    const mended = new Set<string>();
    const pairs: { el: Item; a: Item; key: string }[] = [];
    for (const el of links) {
      const [a0, b0] = [byId.get(endOf(el, "startBinding") ?? ""), byId.get(endOf(el, "endBinding") ?? "")];
      // A biblioteca já traça a seta em cotovelo dela; a curva escolhida à mão e a vista isométrica ficam como estão.
      if (!a0 || !b0 || metaOf(a0)?.k !== "node" || metaOf(b0)?.k !== "node" || el.elbowed || el.roundness || el.angle) continue;
      const [a, b] = [at(a0), at(b0)];
      const key = [b.x - a.x, b.y - a.y, a.width, a.height, b.width, b.height].map((v) => Math.round(v * 10)).join();
      pairs.push({ el, a, key });
      if (!before) continue;
      const [wasA, wasB, was] = [before.get(a0.id), before.get(b0.id), before.get(el.id)];
      const seen = seenOf(el);
      const known = routes.get(el.id)?.get(key);
      // Só as pontas saíram do traçado que se conhece para este lugar das duas formas: quem muda só as pontas é a biblioteca.
      const tips = !!known && !isRemote(el) && sameBends({ ...seen, x: a.x + known.x, y: a.y + known.y, points: known.points }, seen, NEAR);
      // A seta que o refazer trouxe de volta (a da cópia do Alt) com as pontas recalculadas.
      if (!was) {
        if (tips) patchRoute(el, a, known!);
        continue;
      }
      const drew = !drawnAlike(was, seen);
      // A forma nova numa ponta (a cópia do Alt, a que o refazer trouxe) conta como forma que andou: a seta saiu da outra para ela.
      const [movedA, movedB] = [!wasA || !placed(wasA, a) || !sized(wasA, a), !wasB || !placed(wasB, b) || !sized(wasB, b)];
      if (!movedA && !movedB) {
        // A biblioteca recalculou as pontas sem as formas andarem (desfazer e refazer de um Alt, nas setas vizinhas): voltam ao traçado
        // conhecido. A ponta puxada à mão muda só a seta dela, e fica. A seta que andou inteira (os mesmos pontos em outro lugar) foi
        // levada pela mão, sozinha ou com outras, no mouse ou no teclado: fica onde foi solta.
        if (drew && tips && busy() && !samePoints(was.points ?? [], seen.points ?? [])) {
          patchRoute(el, a, known!);
          continue;
        }
        // No meio de um arrasto (uma das formas está fora do lugar do último repouso) a mão não puxa ponta: no movimento em que nada anda
        // (a grade, o Shift) é a biblioteca que recalcula as pontas da seta presa à forma levada, e só essa seta muda.
        const midway = (s: Item) => !isRemote(s) && !!rested?.has(s.id) && !placed(rested.get(s.id)!, s);
        const again = drew && !isRemote(el) && !bent.has(el.id) && (midway(a) || midway(b)) && sameBends(was, seen, NEAR) && !samePoints(was.points ?? [], seen.points ?? []);
        // Isso, ou o passo que a biblioteca levou junto voltou com a faixa: a seta volta ao traçado de antes, com o rótulo (não é dobra à mão).
        if (drew && (again || homed.has(a0.id) || homed.has(b0.id))) {
          moves.set(el.id, { x: was.x, y: was.y, points: [...(was.points ?? [])], ...extent(was.points ?? []) });
          for (const label of labelsOf(el)) {
            const spot = before?.get(label.id);
            if (spot && !placed(spot, label)) moves.set(label.id, { x: spot.x, y: spot.y });
          }
          edges.add(el.id);
          continue;
        }
        // Traçado que mudou sozinho: dobra à mão, conector trocado, colaborador. O que se sabia não vale mais.
        if (drew) {
          routes.delete(el.id);
          ours.delete(el.id);
          bent.delete(el.id);
        }
        if (drew && isRemote(el) && shared(el, a, b)) {
          wanted.push({ el, a, b, key });
          mended.add(el.id);
        }
        continue;
      }
      const here = (el: Item) => moves.has(el.id) || !isRemote(el);
      if (!((movedA && here(a0)) || (movedB && here(b0)))) {
        routes.delete(el.id);
        if (shared(el, a, b)) wanted.push({ el, a, b, key });
        mended.add(el.id);
        continue;
      }
      const iso = metaOf(a0)?.iso || metaOf(b0)?.iso;
      if (moves.has(el.id) && !pulled.has(el.id)) {
        // Levada inteira pelo quadro, com o rótulo. O que se vigiava dela segue as formas para onde foram levadas.
        const held = watched.get(el.id);
        if (held) held.ends = held.ends.map((end) => (end.id === a.id ? a : end.id === b.id ? b : end));
        edges.add(el.id);
        continue;
      }
      if (iso) continue;
      const ends = [...(movedA && here(a0) ? [a] : []), ...(movedB && here(b0) ? [b] : [])];
      watched.set(el.id, { until: now() + WATCH_MS, left: WATCH_TIMES, ends });
      // O traçado que se conhece para esta posição: as dobras (ou os pontos, quando o desfazer não trouxe a origem) são as dele. O
      // desfazer da biblioteca recalcula as pontas, que ficam a 1 ou 2 px; aqui voltam ao que eram.
      const again = !!known && (sameBends({ ...seen, x: a.x + known.x, y: a.y + known.y, points: known.points }, seen, NEAR) || samePoints(known.points, seen.points!, NEAR));
      // A biblioteca só move as pontas. Se as dobras mudaram também, quem mudou trouxe o traçado (desfazer, refazer).
      if (!again && !sameBends(was, seen, NEAR)) continue;
      if (known) patchRoute(el, a, known);
      else if (!bent.has(el.id)) wanted.push({ el, a, b, key });
    }

    if (wanted.length) {
      const doc = readDoc(all as unknown as SceneElement[])?.doc;
      const style = { ...doc?.style, view: undefined };
      const elbow = resolveStyle(style).connector === "elbow";
      const trace = (list: typeof wanted, where: (el: Item) => Item) => {
        const only = new Set<string>();
        const shapes = new Set<string>();
        for (const { el, a, b } of list) {
          only.add(el.id);
          for (const label of labelsOf(el)) only.add(label.id);
          shapes.add(a.id).add(b.id);
        }
        // Com o cotovelo a linha só depende dos dois nós e do nome deles; a reta e o arco desviam dos outros.
        // Uma cópia do diagrama repete os ids: o nome é o do mesmo grupo do canvas, e o rótulo, o da seta.
        const names = new Set([...shapes].map((id) => `${text(metaOf(byId.get(id)!)!.id)} ${inner(byId.get(id)!)}`));
        const scene = [...byId.values()].filter((el) => {
          const m = metaOf(el);
          if (only.has(el.id) || shapes.has(el.id) || (el.containerId && shapes.has(el.containerId))) return true;
          if (m?.k === "nlabel" || m?.k === "ncaption") return !elbow || names.has(`${text(m.id)} ${inner(el)}`);
          return !elbow && !((m?.k === "epill" || m?.k === "elabel") && only.has(text(m.edge) ?? ""));
        });
        try {
          return restyle(scene.map(where) as unknown as SceneElement[], style, ["connector"], only).patches as Map<string, DiagramPatch>;
        } catch {
          // Metadado fora do formato, escrito por fora do app: a linha fica como a biblioteca a deixou.
          return new Map<string, DiagramPatch>();
        }
      };
      // Dobra posta à mão: os dois nós estavam no lugar do código e a linha não. Só no cotovelo, que não depende dos outros.
      const doubt = elbow ? wanted.filter(({ el, a, b }) => !mended.has(el.id) && !ours.has(el.id) && routeHolds(el as never, { ...a, ...before!.get(a.id) } as never, { ...b, ...before!.get(b.id) } as never)) : [];
      if (doubt.length) {
        const born = trace(doubt, (el) => (before!.has(el.id) ? ({ ...el, ...before!.get(el.id) } as Item) : el));
        for (const { el } of doubt) {
          const was = before!.get(el.id)!;
          if (!sameBends(was, { ...was, ...born.get(el.id) }, BENT)) bent.add(el.id);
        }
      }
      const list = wanted.filter(({ el }) => !bent.has(el.id));
      const traced = list.length ? trace(list, at) : new Map<string, DiagramPatch>();
      for (const { el, a } of list) {
        const p = traced.get(el.id);
        const base = at(el);
        const route: Route = { x: (p?.x ?? base.x) - a.x, y: (p?.y ?? base.y) - a.y, points: p?.points ?? base.points!, labels: new Map() };
        for (const label of labelsOf(el)) {
          const spot = { ...label, ...traced.get(label.id) };
          route.labels.set(label.id, [spot.x - a.x, spot.y - a.y]);
        }
        ours.add(el.id);
        patchRoute(el, a, route);
        if (mended.has(el.id) && moves.has(el.id)) watched.get(el.id)!.left--;
      }
    }

    // Nada de número inválido no desenho, venha de onde vier.
    for (const [id, p] of moves) if (![p.x ?? 0, p.y ?? 0, p.width ?? 0, p.height ?? 0].every(Number.isFinite) || (p.points && !p.points.every((q) => Number.isFinite(q[0]) && Number.isFinite(q[1])))) moves.delete(id);
    // O que sai daqui é o novo ponto de partida.
    for (const [id, p] of moves) if (next.has(id)) next.set(id, { ...next.get(id)!, ...p });
    if (rest) {
      // Os que andaram com Alt neste gesto deixaram as peças para a cópia nova: a volta ao lugar de antes deles não é desfazer.
      const withAlt = alt;
      alt = false;
      carried.clear();
      // A conta de cópias vale até o próximo repouso.
      clearMemo();
      // Só um quadro que andou neste repouso pode ter passado a cobrir uma peça parada.
      const walked = rested
        ? frames.filter((f) => rested!.has(f.id) && next.has(f.id) && sized(rested!.get(f.id)!, next.get(f.id)!) && !turned(rested!.get(f.id)!, next.get(f.id)!) && !placed(rested!.get(f.id)!, next.get(f.id)!))
        : [];
      if (rested && walked.length) {
        // As peças paradas de cada grupo, pelo centro: cada quadro olha só as da faixa dele.
        const kids = new Map<string, string[]>();
        for (const g of frames) add(kids, text(metaOf(g)!.parent) ?? "", text(metaOf(g)!.gid)!);
        const still = new Map<string, (box: Box) => Item[]>();
        const lists = new Map<string, [number, number, Item][]>();
        for (const el of all) {
          if (el.isDeleted || !next.has(el.id) || !rested.has(el.id) || !placed(rested.get(el.id)!, next.get(el.id)!)) continue;
          const m = metaOf(el);
          const key = m?.k === "node" ? text(m.group) : m?.k === "group" ? text(m.parent) : m?.k === "note" || m?.k === "mark" ? "" : undefined;
          if (key === undefined) continue;
          const b = boxOf(next.get(el.id)!);
          add(lists as never, `${m?.k === "note" || m?.k === "mark" ? "notes" : `m ${key}`}`, [b.x + b.width / 2, b.y + b.height / 2, el] as never);
        }
        for (const [key, list] of lists) {
          still.set(key, spatial(list));
        }
        let tripWork = 0;
        for (const f of walked) {
          const [fa, fb] = [rested.get(f.id)!, next.get(f.id)!];
          const tape = trips.get(f.id) ?? { list: [], at: 0 };
          const [back, again] = [tape.list[tape.at - 1], tape.list[tape.at]];
          // A volta exata da última viagem desfaz ela; a ida de novo de uma desfeita a refaz. Nos dois casos ninguém grava viagem nova.
          if (back && !withAlt && sameBox(back.to, fa) && sameBox(back.from, fb)) {
            tape.at--;
            continue;
          }
          if (again && !withAlt && sameBox(again.from, fa) && sameBox(again.to, fb)) {
            tape.at++;
            continue;
          }
          const [area, gid] = [areaOf(fb), text(metaOf(f)!.gid)];
          const covered: { id: string; spot: Box }[] = [];
          if (gid !== undefined) {
            const keys = [`m ${gid}`, "notes"];
            // Todos os grupos de dentro (filho, neto…), com o teto de grupos olhados por repouso.
            if (stackOf(f) === undefined) {
              const queue = [gid];
              const seenG = new Set(queue);
              for (let n = 0; n < queue.length && tripWork < SWEEP_BUDGET; n++)
                for (const child of kids.get(queue[n]) ?? []) {
                  if (seenG.has(child)) continue;
                  seenG.add(child);
                  queue.push(child);
                  keys.push(`m ${child}`);
                  tripWork++;
                }
            }
            const box = hull(area);
            for (const key of keys) {
              for (const el of still.get(key)?.(box) ?? []) if (holds(area, next.get(el.id)!)) covered.push({ id: el.id, spot: next.get(el.id)! });
            }
          }
          // Um movimento novo apaga o que estava desfeito.
          for (const gone of tape.list.splice(tape.at)) tripTotal -= 1 + gone.pieces.length;
          tape.list.push({ from: fa, to: fb, pieces: covered });
          tape.at++;
          trips.set(f.id, tape);
          tripTotal += 1 + covered.length;
        }
      }
      // O total de viagens guardadas tem um teto: acima dele saem as mais antigas.
      while (tripTotal > TRIP_BUDGET) {
        const [fid, tape] = trips.entries().next().value!;
        const gone = tape.list.shift()!;
        tape.at = Math.max(0, tape.at - 1);
        tripTotal -= 1 + gone.pieces.length;
        if (!tape.list.length) trips.delete(fid);
      }
      // Faixas que já se cobriam em repouso: voltar a elas (desfazer) não é sobreposição nova. Varre as faixas por x e compara só as que se tocam.
      const lanesNow = frames.filter((f) => stackOf(f) !== undefined && next.has(f.id)).map((f) => ({ id: f.id, ...next.get(f.id)! })).map((l) => ({ ...l, h: hull(l) })).sort((a, b) => a.h.x - b.h.x);
      let compared = 0;
      for (let i = 0; i < lanesNow.length && compared <= OVERLAP_PAIRS; i++)
        for (let j = i + 1; j < lanesNow.length && lanesNow[j].h.x < lanesNow[i].h.x + lanesNow[i].h.width - NEAR && compared <= OVERLAP_PAIRS; j++) {
          compared++;
          const [a, b] = [lanesNow[i], lanesNow[j]];
          if (lapping(a, b, NEAR)) {
            knownOverlaps.add(overlapKey(a, b));
            if (knownOverlaps.size > OVERLAP_PAIRS) knownOverlaps.delete(knownOverlaps.values().next().value!);
          }
        }
      rested = new Map(next);
      for (const f of frames) if (next.has(f.id) && stackOf(f) !== undefined) slots.set(f.id, next.get(f.id)!);
      for (const { el, a, key } of pairs) {
        const seen = next.get(el.id)!;
        let known = routes.get(el.id);
        if (!known) routes.set(el.id, (known = new Map()));
        known.delete(key);
        known.set(key, {
          x: seen.x - a.x,
          y: seen.y - a.y,
          points: seen.points!,
          labels: new Map(labelsOf(el).map((l) => [l.id, [next.get(l.id)!.x - a.x, next.get(l.id)!.y - a.y] as Point])),
        });
        if (known.size > REMEMBERED) known.delete(known.keys().next().value!);
      }
    }
    return { patches: moves, edges, rebind: [...rebind] };
  };

  /**
   * A ligação cujas duas pontas foram movidas por duas pessoas ao mesmo tempo: o traçado que ficou é o de uma só. As duas
   * telas fazem a mesma conta e chegam ao mesmo traçado; o número de escritas tem limite, para nunca virar um laço.
   */
  const shared = (el: Item, a: Item, b: Item) => {
    const watch = watched.get(el.id);
    const taken = (end: Item) => !placed(end, end.id === a.id ? a : b);
    const loose = (end: Item, [x, y]: Point) => Math.hypot(Math.max(end.x - el.x - x, 0, el.x + x - end.x - end.width), Math.max(end.y - el.y - y, 0, el.y + y - end.y - end.height)) > BENT;
    // A forma que outra tela moveu encerra a vigia, menos se a seta chegou solta dela: os dois mexeram ao mesmo tempo.
    const over = () => watch!.ends.some(taken) && !loose(a, el.points![0]) && !loose(b, el.points![el.points!.length - 1]);
    if (watch && (!watch.left || now() > watch.until || over())) watched.delete(el.id);
    return watched.has(el.id);
  };

  return {
    accept(elements) {
      for (const el of elements as readonly Item[]) {
        remote.set(el.id, stamp(el));
        if (news.size) outdated(el, settled?.get(el.id));
        const old = metaOf(el)?.k === "group" && settled?.get(el.id);
        if (old && !placed(old, el)) {
          const heard = news.get(el.id);
          if (isParted(el.id)) parted.set(el.id, now() + WATCH_MS);
          else {
            const kept = heard && now() - heard.at <= WATCH_MS ? heard : undefined;
            // Os lugares de onde o quadro saiu: a cópia de um Alt feito na outra tela nasce num deles.
            const spots = kept?.spots ?? new Set<string>();
            if (spots.size < LEFT_SPOTS) spots.add(spotOf(old));
            news.set(el.id, { at: now(), scene: kept?.scene ?? settled!, spots });
          }
        }
        for (const [id, l] of leads) {
          const was = id === el.id && settled?.get(id);
          // Enquanto a outra pessoa ainda arrasta o quadro, a conferência espera: numa máquina lenta a última posição demora.
          if (was && !placed(was, el)) Object.assign(l, { contested: true, until: now() + WATCH_MS, moved: now() });
          if (id !== el.id && l.offsets.has(el.id) && now() - l.moved > TRAIL_MS) l.offsets.delete(el.id);
          if (id === el.id || l.offsets.has(el.id)) l.dirty = true;
        }
      }
    },
    reset() {
      settled = null;
      rested = null;
      for (const known of [routes, bent, ours, watched, carried, leads, news, parted, slots, trips]) known.clear();
      tripTotal = 0;
      alt = false;
    },
    behind,
    redraw(raw) {
      const out = new Map<string, DiagramPatch>();
      for (const el of raw as readonly Item[]) {
        const was = settled?.get(el.id);
        if (el.isDeleted || !was?.points || metaOf(el)?.k !== "edge" || el.elbowed || !drawable(el) || drawnAlike(was, seenOf(el))) continue;
        out.set(el.id, { x: was.x, y: was.y, points: [...was.points], ...extent(was.points) });
      }
      return out;
    },
  };
};

const extent = (points: readonly Point[]) => {
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [x, y] of points) [x0, y0, x1, y1] = [Math.min(x0, x), Math.min(y0, y), Math.max(x1, x), Math.max(y1, y)];
  return { width: x1 - x0, height: y1 - y0 };
};
