// O fluxo animado (#385): em que ordem as setas de um desenho são percorridas. Só lê os elementos; nada daqui volta
// para o desenho. O servidor faz a mesma conta para a imagem incorporada (`internal/render/motion.go`), e os dois
// conferem com os casos de `internal/render/testdata/ordem-do-fluxo.json`. Puro: sem DOM nem biblioteca.
//
// Um convidado pode ter escrito o desenho: o que não está no formato é ignorado, nunca confiado.

export type Point = readonly [number, number];

export interface FlowElement {
  id: string;
  type: string;
  x: number;
  y: number;
  width: number;
  height: number;
  isDeleted?: boolean;
  [key: string]: unknown;
}

/** Acima disto não há animação, aqui e no servidor (`maxMotionArrows`, `maxMotionPoints`). */
export const MAX_ARROWS = 1000;
export const MAX_POINTS = 10_000;
/** Coordenada maior que esta não é de um desenho de verdade. */
const MAX_COORDINATE = 1e9;

/** Uma seta do grafo: quando corre, e se corre da última ponta para a primeira. */
export interface Leg<T extends FlowElement = FlowElement> {
  arrow: T;
  step: number;
  back: boolean;
}

export interface Order<T extends FlowElement = FlowElement> {
  legs: Leg<T>[];
  steps: number;
}

interface Link<T extends FlowElement> {
  arrow: T;
  from: string;
  to: string;
  back: boolean;
  /** Pontas dos dois lados: o pulso pode ir por qualquer um. */
  both: boolean;
  /** Mensagem de um diagrama de sequência: a posição dela no código. */
  turn: number | null;
}

interface Meta {
  k: string;
  id: string;
  i: number;
  from: string;
  to: string;
}

const asObject = (v: unknown): Record<string, unknown> | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);

/** O que a linguagem gravou no elemento; um campo de outro tipo invalida tudo, como no servidor. */
const metaOf = (el: FlowElement): Meta | null => {
  const dsl = asObject(asObject(el.customData)?.dsl);
  if (!dsl) return null;
  const text = (v: unknown) => (v === undefined || v === null ? "" : typeof v === "string" ? v : null);
  const [k, id, from, to] = [text(dsl.k), text(dsl.id), text(dsl.from), text(dsl.to)];
  const i = dsl.i === undefined || dsl.i === null ? 0 : typeof dsl.i === "number" ? dsl.i : null;
  return k === null || id === null || from === null || to === null || i === null ? null : { k, id, i, from, to };
};

const boundTo = (binding: unknown): string => {
  const id = asObject(binding)?.elementId;
  return typeof id === "string" ? id : "";
};

const headed = (kind: unknown) => typeof kind === "string" && kind !== "";

/** Os pontos da seta na cena, ou `null` quando ela não tem por onde um ponto andar. */
export const arrowPoints = (el: FlowElement): Point[] | null => {
  if (el.type !== "arrow" || el.isDeleted || !Array.isArray(el.points)) return null;
  const out: Point[] = [];
  let long = false;
  for (const p of el.points as unknown[]) {
    if (!Array.isArray(p) || p.length < 2) continue;
    const x = el.x + (p[0] as number);
    const y = el.y + (p[1] as number);
    // `NaN` falha na comparação e fica de fora; texto no lugar do número também.
    if (!(typeof x === "number" && typeof y === "number" && Math.abs(x) <= MAX_COORDINATE && Math.abs(y) <= MAX_COORDINATE)) return null;
    out.push([x, y]);
    long ||= x !== out[0][0] || y !== out[0][1];
  }
  return long ? out : null;
};

/** Setas demais, ou pontos demais, para animar sem travar a aba de quem abre. */
export const tooMuch = (elements: readonly FlowElement[]): boolean => {
  let arrows = 0;
  let points = 0;
  for (const el of elements) {
    if (el.type !== "arrow" || el.isDeleted) continue;
    arrows++;
    points += Array.isArray(el.points) ? el.points.length : 0;
  }
  return arrows > MAX_ARROWS || points > MAX_POINTS;
};

/** O nó de cada ponta: o texto de dentro de uma forma, ou o nome e o ícone de um nó do código, valem pela forma. */
const resolver = (elements: readonly FlowElement[]) => {
  const byId = new Map<string, FlowElement>();
  const tiles = new Map<string, string>();
  for (const el of elements) {
    if (el.isDeleted) continue;
    byId.set(el.id, el);
    const m = metaOf(el);
    if (m?.k === "node" && m.id && !tiles.has(m.id)) tiles.set(m.id, el.id);
  }
  const tile = (id: string) => (tiles.has(id) ? `e:${tiles.get(id)}` : `d:${id}`);
  const node = (id: string): string => {
    const el = byId.get(id);
    if (el) {
      if (typeof el.containerId === "string" && el.containerId) return `e:${el.containerId}`;
      const m = metaOf(el);
      if (m && m.id && ["nlabel", "ncaption", "icon", "nside", "nfield", "nkey", "cell"].includes(m.k)) return tile(m.id);
    }
    return `e:${id}`;
  };
  return { tile, node };
};

/** Seta que não se vê não corre: o ponto andaria sobre o papel vazio. */
const unseen = (el: FlowElement) =>
  el.opacity === 0 || (typeof el.strokeColor === "string" && /^(transparent|#[0-9a-f]{3}0|#[0-9a-f]{6}00)$/i.test(el.strokeColor.trim()));

const linksOf = <T extends FlowElement>(elements: readonly T[], { tile, node }: ReturnType<typeof resolver>): Link<T>[] => {
  const out: Link<T>[] = [];
  elements.forEach((arrow, i) => {
    if (unseen(arrow) || !arrowPoints(arrow)) return;
    const m = metaOf(arrow);
    if (m?.k === "msg" && m.from && m.to) {
      out.push({ arrow, from: tile(m.from), to: tile(m.to), back: false, both: false, turn: m.i });
      return;
    }
    const start = boundTo(arrow.startBinding);
    const end = boundTo(arrow.endBinding);
    const [a, b] = [start ? node(start) : `a:${i}`, end ? node(end) : `b:${i}`];
    const [first, last] = [headed(arrow.startArrowhead), headed(arrow.endArrowhead)];
    const back = first && !last;
    out.push({ arrow, from: back ? b : a, to: back ? a : b, back, both: first && last, turn: null });
  });
  return out;
};

const group = <K, V>(into: Map<K, V[]>, key: K, value: V) => {
  const list = into.get(key);
  if (list) list.push(value);
  else into.set(key, [value]);
};

const sized = <T extends FlowElement>(legs: Leg<T>[]): Order<T> => ({ legs, steps: legs.reduce((n, l) => Math.max(n, l.step + 1), 0) });

/**
 * O desenho inteiro. Uma seta corre quando todos os caminhos até o nó de onde ela sai já chegaram; a que fecha um ciclo
 * corre uma vez e não recomeça nada. As mensagens de uma sequência correm uma por vez, na ordem do código.
 */
export const flowOrder = <T extends FlowElement>(elements: readonly T[]): Order<T> => {
  const links = linksOf(elements, resolver(elements));
  const turns = [...new Set(links.flatMap((l) => (l.turn === null ? [] : [l.turn])))].sort((a, b) => a - b);
  const turnStep = new Map(turns.map((t, i) => [t, i]));

  const leaving = new Map<string, Link<T>[]>();
  const nodes = new Set<string>();
  const arriving = new Set<string>();
  for (const l of links) {
    if (l.turn !== null) continue;
    nodes.add(l.from).add(l.to);
    group(leaving, l.from, l);
    if (l.from !== l.to) arriving.add(l.to);
  }
  // A busca vai tão fundo quanto há setas, e `MAX_ARROWS` limita isso.
  const state = new Map<string, "open" | "closed">();
  const closes = new Set<Link<T>>();
  const closed: string[] = [];
  const visit = (v: string) => {
    state.set(v, "open");
    for (const l of leaving.get(v) ?? []) {
      const s = state.get(l.to);
      if (!s) visit(l.to);
      else if (s === "open") closes.add(l);
    }
    state.set(v, "closed");
    closed.push(v);
  };
  for (const v of nodes) if (!state.has(v) && !arriving.has(v)) visit(v);
  for (const v of nodes) if (!state.has(v)) visit(v);

  const level = new Map<string, number>();
  for (const v of closed.reverse()) {
    const at = level.get(v) ?? 0;
    for (const l of leaving.get(v) ?? []) if (!closes.has(l)) level.set(l.to, Math.max(level.get(l.to) ?? 0, at + 1));
  }
  return sized(links.map((l) => ({ arrow: l.arrow, back: l.back, step: l.turn === null ? (level.get(l.from) ?? 0) : (turnStep.get(l.turn) ?? 0) })));
};

/**
 * O pulso: do nó `start` para a frente, por todos os caminhos. Cada seta corre uma vez só, quando o pulso chega pela primeira
 * vez ao nó de onde ela sai: num ciclo ele dá a volta e termina. Numa sequência, segue as mensagens depois da que chegou.
 */
export const pulseOrder = <T extends FlowElement>(elements: readonly T[], start: string): Order<T> => {
  const at = resolver(elements);
  const links = linksOf(elements, at);
  const bound = new Map<string, { link: Link<T>; to: string; back: boolean }[]>();
  for (const l of links) {
    if (l.turn !== null) continue;
    group(bound, l.from, { link: l, to: l.to, back: l.back });
    if (l.both) group(bound, l.to, { link: l, to: l.from, back: !l.back });
  }
  const legs: Leg<T>[] = [];
  const ran = new Set<Link<T>>();
  const reached = new Map<string, number>();
  const spread = (from: [string, number][]) => {
    for (const [v, step] of from) reached.set(v, step);
    // Em ordem de chegada: a fila anda por passos, e quem entra vai para o fim.
    const queue = [...from].sort((a, b) => a[1] - b[1]);
    for (let i = 0; i < queue.length; i++) {
      const [v, step] = queue[i];
      for (const { link, to, back } of bound.get(v) ?? []) {
        if (ran.has(link)) continue;
        ran.add(link);
        legs.push({ arrow: link.arrow, step, back });
        if (reached.has(to)) continue;
        reached.set(to, step + 1);
        queue.push([to, step + 1]);
      }
    }
  };
  spread([[at.node(start), 0]]);

  const messages = links.filter((l) => l.turn !== null).sort((a, b) => a.turn! - b.turn!);
  const heard: [string, number][] = [];
  let clock = 0;
  for (const m of messages) {
    const since = reached.get(m.from);
    if (since === undefined) continue;
    clock = Math.max(clock, since);
    legs.push({ arrow: m.arrow, step: clock, back: m.back });
    clock++;
    if (reached.has(m.to)) continue;
    reached.set(m.to, clock);
    heard.push([m.to, clock]);
  }
  if (heard.length) spread(heard);
  return sized(legs);
};
