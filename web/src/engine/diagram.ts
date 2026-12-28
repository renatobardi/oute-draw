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
import { resolveStyle, restyle } from "../dsl/restyle.ts";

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
type Seen = Box & { points?: readonly Point[] };
/** O traçado de uma ligação e o lugar do rótulo, a partir do canto do nó de origem. */
type Route = { x: number; y: number; points: readonly Point[]; labels: Map<string, Point> };

/** Abaixo disto é arredondamento. */
const NEAR = 0.5;
/** Uma dobra a mais do que isto do lugar do código foi posta à mão. */
const BENT = 2;
/** Posições de um par de nós de que se guarda o traçado, para o desfazer e o refazer. */
const REMEMBERED = 20;
/** Depois de mover um nó, por quanto tempo o traçado é conferido contra o que um colaborador manda, e quantas vezes. */
const WATCH_MS = 3000;
const WATCH_TIMES = 2;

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

const seenOf = (el: Item): Seen => ({ x: el.x, y: el.y, width: el.width, height: el.height, ...(el.points && el.type !== "freedraw" ? { points: el.points } : {}) });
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
/** O que conta como dentro de um quadro. O topo de um bloco isométrico fica acima do piso dele. */
const areaOf = (frame: Seen): Box => {
  const b = boxOf(frame);
  return frame.points ? { ...b, y: b.y - BLOCK_H, height: b.height + BLOCK_H } : b;
};
const holds = (area: Box, el: Seen) => {
  const e = boxOf(el);
  const [x, y] = [e.x + e.width / 2, e.y + e.height / 2];
  return x >= area.x && x <= area.x + area.width && y >= area.y && y <= area.y + area.height;
};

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
  behind(elements: readonly unknown[], rest: boolean): Followed;
  /** De volta ao traçado daqui, as ligações que a biblioteca mexeu ao recalcular as setas de `rebind`. */
  redraw(elements: readonly unknown[]): Map<string, DiagramPatch>;
}

export const followDiagram = (now: () => number = Date.now): DiagramFollower => {
  let settled: Map<string, Seen> | null = null;
  const remote = new Map<string, number>();
  /** Traçados já vistos de cada ligação, pela posição de um nó em relação ao outro: desfazer volta ao que era, dobra à mão inclusive. */
  const routes = new Map<string, Map<string, Route>>();
  /** Ligações com dobra posta à mão: ficam com o que a biblioteca faz. */
  const bent = new Set<string>();
  /** Ligações traçadas aqui: não têm dobra à mão. */
  const ours = new Set<string>();
  /** Ligações de nós movidos nesta tela há pouco: duas pessoas ao mesmo tempo podem deixar o traçado de uma só. */
  const watched = new Map<string, { until: number; left: number }>();
  /** O quadro que saiu de uma cópia (Alt e arrastar): o que estava dentro é do que ficou no lugar. */
  const emptied = new Set<string>();

  const isRemote = (el: Item) => remote.get(el.id) === el.version;

  const carry = (all: readonly Item[], before: Map<string, Seen>, frames: Item[]) => {
    const moves = new Map<string, DiagramPatch>();
    const rebind = new Set<string>();
    const pulled = new Set<string>();
    const moved = frames.filter((el) => {
      const was = before.get(el.id);
      return was && sized(was, el) && !placed(was, el) && !el.angle && !emptied.has(el.id) && !isRemote(el);
    });
    if (!moved.length) return { moves, rebind, pulled };
    // Alt e arrastar: a biblioteca põe a cópia nova no lugar do original e leva o original.
    const fresh = frames.filter((el) => !before.has(el.id));
    for (const el of fresh.length ? moved : []) if (fresh.some((f) => metaOf(f)!.gid === metaOf(el)!.gid && placed(before.get(el.id)!, f))) emptied.add(el.id);
    // Na raia a faixa anda sozinha: o passo é da célula, não do quadro.
    if (readDoc(all as unknown as SceneElement[])?.doc.kind === "swimlane") return { moves, rebind, pulled };

    // O que está direto em cada grupo, e a parte de cada nó, grupo ou anotação pelo id do código.
    const children = new Map<string, string[]>();
    const members = new Map<string, Item[]>();
    const strays = new Map<string, Set<string>>();
    const pieces = new Map<string, Item[]>();
    const notes: Item[] = [];
    const inside = new Map<string, Item[]>(); // forma → textos presos a ela
    const arrows: Item[] = [];
    const still = (el: Item) => {
      const was = before.get(el.id);
      return !!was && drawnAlike(was, seenOf(el));
    };
    for (const el of all) {
      if (el.isDeleted || !finite(el)) continue;
      const m = metaOf(el);
      if (el.type === "arrow") {
        if (m?.k !== "msg" && drawable(el)) arrows.push(el);
      } else if (el.type === "text" && el.containerId) add(inside, el.containerId, el);
      else if (m?.k === "node" || m?.k === "group") {
        const own = text(m.k === "node" ? m.id : m.gid);
        const parent = text(m.k === "node" ? m.group : m.parent);
        if (own === undefined || parent === undefined) continue;
        if (m.k === "group") add(children, parent, own);
        const was = before.get(el.id);
        if (!was || isRemote(el)) continue;
        add(members, parent, el);
        if (m.k === "node" && !placed(was, el)) strays.set(parent, (strays.get(parent) ?? new Set()).add(`${Math.round(el.x - was.x)},${Math.round(el.y - was.y)}`));
      } else if (m?.k === "nlabel" || m?.k === "ncaption" || m?.k === "icon" || m?.k === "nside") add(pieces, `n ${text(m.id)}`, el);
      else if (m?.k === "gpill" || m?.k === "gname") add(pieces, `g ${text(m.gid)}`, el);
      else if (m?.k === "note" || m?.k === "mark") notes.push(el);
      else if (m?.k === "ntext" || m?.k === "nline" || m?.k === "mpill" || m?.k === "mlabel") add(pieces, `${m.k === "ntext" || m.k === "nline" ? "t" : "m"} ${order(m.i)}`, el);
    }

    const claimed = new Set<string>();
    const size = (el: Item) => before.get(el.id)!.width * before.get(el.id)!.height;
    // De fora para dentro: o quadro de fora leva o de dentro, que não leva de novo o que já foi.
    for (const frame of moved.sort((a, b) => size(b) - size(a))) {
      if (claimed.has(frame.id) || emptied.has(frame.id)) continue;
      const was = before.get(frame.id)!;
      const [dx, dy] = [frame.x - was.x, frame.y - was.y];
      const area = areaOf(was);
      const within = new Set<string>([text(metaOf(frame)!.gid)!]);
      for (const gid of within) for (const child of children.get(gid) ?? []) within.add(child);
      // Nó de dentro que andou outro tanto: o desenho foi refeito (desfazer de "Aplicar"), e não arrastado.
      const same = `${Math.round(dx)},${Math.round(dy)}`;
      if ([...within].some((gid) => [...(strays.get(gid) ?? [])].some((d) => d !== same))) continue;
      const unit = new Set<string>([frame.id]);
      const take = (el: Item) => {
        unit.add(el.id);
        claimed.add(el.id);
        if (still(el)) moves.set(el.id, { x: el.x + dx, y: el.y + dy });
        for (const t of inside.get(el.id) ?? []) if (still(t)) moves.set(t.id, { x: t.x + dx, y: t.y + dy });
      };
      // As partes de uma peça: as do mesmo grupo do canvas (a cópia do diagrama repete os ids do código).
      const takeWith = (owner: Item, key: string) => {
        take(owner);
        for (const p of pieces.get(key) ?? []) if (!claimed.has(p.id) && (inner(p) === undefined ? holds(area, before.get(p.id) ?? seenOf(p)) : inner(p) === inner(owner))) take(p);
      };
      const nodes = new Set<string>();
      for (const gid of within) {
        for (const el of members.get(gid) ?? []) {
          if (claimed.has(el.id) || !holds(area, before.get(el.id)!)) continue;
          const m = metaOf(el)!;
          if (m.k === "node") nodes.add(text(m.id)!);
          takeWith(el, m.k === "node" ? `n ${text(m.id)}` : `g ${text(m.gid)}`);
        }
      }
      for (const el of notes) {
        const m = metaOf(el)!;
        const list = (v: unknown) => (Array.isArray(v) ? v : []);
        const [ids, gids] = m.k === "note" ? [m.node === undefined ? [] : [m.node], m.gid === undefined ? [] : [m.gid]] : [list(m.nodes), list(m.gids)];
        if (claimed.has(el.id) || !before.has(el.id) || !(ids.length || gids.length)) continue;
        if (holds(area, before.get(el.id)!) && ids.every((id) => nodes.has(id as string)) && gids.every((id) => within.has(id as string))) takeWith(el, `${m.k === "note" ? "t" : "m"} ${order(m.i)}`);
      }
      for (const el of arrows) {
        const [a, b] = [endOf(el, "startBinding"), endOf(el, "endBinding")];
        const [ha, hb] = [a !== undefined && unit.has(a), b !== undefined && unit.has(b)];
        if (claimed.has(el.id) || !(ha || hb) || !still(el)) continue;
        if (ha && hb) {
          claimed.add(el.id);
          moves.set(el.id, { x: el.x + dx, y: el.y + dy });
          for (const t of inside.get(el.id) ?? []) if (still(t)) moves.set(t.id, { x: t.x + dx, y: t.y + dy });
        } else if (el.elbowed) rebind.add((ha ? a : b)!);
        else {
          // A que cruza a borda: a ponta presa vai com a forma, e o resto fica. A do código é traçada depois.
          pulled.add(el.id);
          const points = el.points!.map(([x, y]): Point => (ha ? [x - dx, y - dy] : [x, y]));
          if (ha) points[0] = [0, 0];
          else points[points.length - 1] = [points[points.length - 1][0] + dx, points[points.length - 1][1] + dy];
          moves.set(el.id, { ...(ha ? { x: el.x + dx, y: el.y + dy } : {}), points, ...extent(points) });
        }
      }
    }
    return { moves, rebind, pulled };
  };

  const behind = (raw: readonly unknown[], rest: boolean): Followed => {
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
      if (m || el.containerId) byId.set(el.id, el);
      if (m?.k === "group" && text(m.gid) !== undefined) frames.push(el);
      else if (m?.k === "edge" && el.type === "arrow") links.push(el);
      else if ((m?.k === "epill" || m?.k === "elabel") && text(m.edge) !== undefined) add(named, text(m.edge)!, el);
    }

    const { moves, rebind, pulled } = carry(all, before ?? new Map(), frames);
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

    /** As que se refazem por causa do que um colaborador mandou. */
    const mended = new Set<string>();
    const pairs: { el: Item; a: Item; key: string }[] = [];
    for (const el of links) {
      const [a0, b0] = [byId.get(endOf(el, "startBinding") ?? ""), byId.get(endOf(el, "endBinding") ?? "")];
      // A biblioteca já traça a seta em cotovelo dela; a curva escolhida à mão e a vista isométrica ficam como estão.
      if (!a0 || !b0 || a0 === b0 || metaOf(a0)?.k !== "node" || metaOf(b0)?.k !== "node" || el.elbowed || el.roundness || el.angle) continue;
      const [a, b] = [at(a0), at(b0)];
      const key = [b.x - a.x, b.y - a.y, a.width, a.height, b.width, b.height].map((v) => Math.round(v * 10)).join();
      pairs.push({ el, a, key });
      const [wasA, wasB, was] = [before?.get(a0.id), before?.get(b0.id), before?.get(el.id)];
      if (!wasA || !wasB || !was) continue;
      const seen = seenOf(el);
      const drew = !drawnAlike(was, seen);
      const [movedA, movedB] = [!placed(wasA, a) || !sized(wasA, a), !placed(wasB, b) || !sized(wasB, b)];
      if (!movedA && !movedB) {
        // Traçado que mudou sozinho: dobra à mão, conector trocado, colaborador. O que se sabia não vale mais.
        if (drew) {
          routes.delete(el.id);
          ours.delete(el.id);
          bent.delete(el.id);
        }
        if (drew && isRemote(el) && shared(el)) {
          wanted.push({ el, a, b, key });
          mended.add(el.id);
        }
        continue;
      }
      if (!((movedA && !isRemote(a0)) || (movedB && !isRemote(b0)))) {
        routes.delete(el.id);
        if (shared(el)) wanted.push({ el, a, b, key });
        mended.add(el.id);
        continue;
      }
      const iso = metaOf(a0)?.iso || metaOf(b0)?.iso;
      if (moves.has(el.id) && !pulled.has(el.id)) {
        // Levada inteira pelo quadro, com o rótulo.
        const [dx, dy] = [moves.get(el.id)!.x! - el.x, moves.get(el.id)!.y! - el.y];
        for (const label of labelsOf(el)) if (before!.has(label.id) && placed(before!.get(label.id)!, label)) moves.set(label.id, { x: label.x + dx, y: label.y + dy });
        edges.add(el.id);
        continue;
      }
      if (iso) continue;
      watched.set(el.id, { until: now() + WATCH_MS, left: WATCH_TIMES });
      // O traçado que se conhece para esta posição: as dobras (ou os pontos, quando o desfazer não trouxe a origem) são as dele. O
      // desfazer da biblioteca recalcula as pontas, que ficam a 1 ou 2 px; aqui voltam ao que eram.
      const known = routes.get(el.id)?.get(key);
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
      const doubt = elbow ? wanted.filter(({ el, a, b }) => !ours.has(el.id) && atBirth(el, before!.get(a.id)!, before!.get(b.id)!)) : [];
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
  const shared = (el: Item) => {
    const watch = watched.get(el.id);
    if (watch && (!watch.left || now() > watch.until)) watched.delete(el.id);
    return watched.has(el.id);
  };

  return {
    accept(elements) {
      for (const el of elements as readonly Item[]) remote.set(el.id, el.version);
    },
    reset() {
      settled = null;
      for (const known of [routes, bent, ours, watched, emptied]) known.clear();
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

/** Os dois nós estão um do outro como o código os pôs. */
const atBirth = (el: Item, a: Box, b: Box) => {
  const rel = metaOf(el)!.rel;
  return Array.isArray(rel) && Math.abs(b.x - a.x - Number(rel[0])) <= 1 && Math.abs(b.y - a.y - Number(rel[1])) <= 1;
};

const extent = (points: readonly Point[]) => {
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [x, y] of points) [x0, y0, x1, y1] = [Math.min(x0, x), Math.min(y0, y), Math.max(x1, x), Math.max(y1, y)];
  return { width: x1 - x0, height: y1 - y0 };
};
