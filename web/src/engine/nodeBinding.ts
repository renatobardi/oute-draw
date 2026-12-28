// Seta presa ao nó, não ao texto do nó. Num diagrama feito por código o nome, a legenda e o ícone de um nó são
// elementos soltos, por cima do quadrado (`dsl-n-<id>`). Ao soltar um arrasto com a seleção toda (Ctrl+A), a
// biblioteca religa cada ponta de seta ao elemento que está sob ela, e o nome, que fica a poucos pixels do
// contorno, ganha do quadrado (#402). Aqui a ligação volta para o quadrado do nó. Puro: sem DOM nem biblioteca.

interface Binding {
  elementId: string;
  focus?: number;
  gap?: number;
  fixedPoint?: readonly [number, number] | null;
  [key: string]: unknown;
}

interface Item {
  id: string;
  type: string;
  x: number;
  y: number;
  width: number;
  height: number;
  version?: number;
  versionNonce?: number;
  isDeleted?: boolean;
  containerId?: string | null;
  customData?: { dsl?: { k?: string; id?: string; from?: string; to?: string; table?: unknown; grid?: unknown; route?: unknown; rel?: unknown } } | null;
  boundElements?: readonly { id: string; type: string }[] | null;
  startBinding?: Binding | null;
  endBinding?: Binding | null;
  points?: readonly (readonly [number, number])[];
}

/** As partes de um nó que a biblioteca aceita como alvo de uma seta, mas que pertencem ao quadrado. */
const PARTS = new Set(["nlabel", "ncaption", "icon", "nfield", "nkey", "cell"]);

const nodeOf = (el: Item) => (el.type === "rectangle" || el.type === "diamond" || el.type === "ellipse" ? el.customData?.dsl : undefined);

const partOf = (el: Item | undefined): string | undefined => {
  const dsl = el?.customData?.dsl;
  if (!el || el.isDeleted || el.containerId || !dsl?.k || !PARTS.has(dsl.k)) return undefined;
  return dsl.id;
};

/** O rótulo de uma conexão (a pílula e o texto dela): nenhuma conexão do código termina nele. */
const EDGE_LABEL = new Set(["epill", "elabel"]);

/** O nó de uma ponta que caiu no rótulo de uma conexão: o que o código diz (#439). Seta feita à mão fica onde a pessoa pôs. */
const nodeOfEnd = (arrow: Item, end: End, target: Item | undefined): string | undefined => {
  const dsl = arrow.customData?.dsl;
  if (dsl?.k !== "edge" || !target || target.isDeleted || !EDGE_LABEL.has(target.customData?.dsl?.k ?? "")) return undefined;
  return end === "startBinding" ? dsl.from : dsl.to;
};

type End = "startBinding" | "endBinding";

const clamp = (v: number) => (Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0);

type Spot = readonly [number, number];

/**
 * Para que ponto do retângulo a seta mira, na medida da biblioteca (`focus`): 0 é o centro, e o sinal diz de que lado dele. A ponta
 * vai de `from` a `tip`. Uma tabela (#440) tem várias relações do mesmo lado: mirando todas no centro, elas se juntariam ao andar.
 */
export const focusOf = (box: Pick<Item, "x" | "y" | "width" | "height">, from: Spot, tip: Spot): number => {
  const [cx, cy] = [box.x + box.width / 2, box.y + box.height / 2];
  const [dx, dy] = [tip[0] - from[0], tip[1] - from[1]];
  const half = Math.hypot(box.width, box.height) / 2;
  const [bx, by] = [tip[0] - cx, tip[1] - cy];
  const side = -Math.sign(dx * by - dy * bx);
  // Onde a linha, continuada para dentro, cruza cada diagonal.
  const found = [1, -1].flatMap((s) => {
    const [ux, uy] = [box.width, s * box.height];
    const across = dx * uy - dy * ux;
    if (!across) return [];
    const t = (by * ux - bx * uy) / across;
    return t > 0 ? [Math.hypot(bx + t * dx, by + t * dy) / half] : [];
  });
  const focus = found.length && half ? side * Math.min(...found) : 0;
  return Number.isFinite(focus) ? Math.max(-1, Math.min(1, focus)) || 0 : 0;
};

const isSpot = (p: unknown): p is Spot => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]);

/**
 * O `focus` de uma ponta numa tabela: a altura que o layout deu a ela, que a relação do código guarda na rota (relativa à tabela de
 * origem). A biblioteca já pode ter levado a ponta ao texto do campo. Sem rota (seta feita à mão), vale onde a ponta está.
 */
const tableFocus = (arrow: Item, end: End, tile: Item): number => {
  const start = end === "startBinding";
  const { route, rel } = arrow.customData?.dsl ?? {};
  const [ox, oy] = start ? [0, 0] : isSpot(rel) ? rel : [NaN, NaN];
  const kept: unknown[] = Array.isArray(route) ? route : [];
  const [tip, near] = start ? [kept[0], kept[1]] : [kept[kept.length - 1], kept[kept.length - 2]];
  if (isSpot(tip) && isSpot(near) && Number.isFinite(ox)) {
    return focusOf({ x: 0, y: 0, width: tile.width, height: tile.height }, [near[0] - ox, near[1] - oy], [tip[0] - ox, tip[1] - oy]);
  }
  const points = arrow.points ?? [];
  if (points.length < 2) return 0;
  const [t, n] = start ? [points[0], points[1]] : [points[points.length - 1], points[points.length - 2]];
  return focusOf(tile, [arrow.x + n[0], arrow.y + n[1]], [arrow.x + t[0], arrow.y + t[1]]);
};

/** Cópia do elemento com a mudança, numa versão nova: é o que faz a biblioteca salvar e repassar. */
const bumped = (el: Item, patch: Partial<Item>): Item => ({ ...el, ...patch, version: (el.version ?? 0) + 1, versionNonce: Math.floor(Math.random() * 2 ** 31) });

export interface Retargeted {
  /** A cena inteira, com só os elementos mudados trocados por cópias. */
  elements: Item[];
  /** Os quadrados que ganharam seta: as setas deles precisam ter a ponta recalculada. */
  tiles: string[];
}

/**
 * Devolve as pontas de seta presas ao nome, à legenda ou ao ícone de um nó para o quadrado do nó, e as que caíram no
 * rótulo de uma conexão para o nó que o código diz. `null`
 * quando não há nada a corrigir (o caso de quase toda mudança). O recálculo da ponta fica com a biblioteca.
 */
export const retargetToTiles = (elements: readonly Item[]): Retargeted | null => {
  const byId = new Map<string, Item>();
  const tileOf = new Map<string, Item>();
  for (const el of elements) {
    if (el.isDeleted) continue;
    byId.set(el.id, el);
    const dsl = nodeOf(el);
    if (dsl?.k === "node" && dsl.id !== undefined) tileOf.set(dsl.id, el);
  }
  const changed = new Map<string, Item>();
  const tiles = new Set<string>();
  const gained = new Map<string, Set<string>>(); // quadrado → setas que ele ganhou
  const touched = new Set<string>(); // partes que perderam uma seta
  for (const el of byId.values()) {
    if (el.type !== "arrow") continue;
    let next = el;
    for (const end of ["startBinding", "endBinding"] as End[]) {
      const binding = el[end];
      const target = binding ? byId.get(binding.elementId) : undefined;
      const node = partOf(target) ?? nodeOfEnd(el, end, target);
      const tile = node === undefined ? undefined : tileOf.get(node);
      if (!binding || !tile) continue;
      const rest: Binding = { ...binding, elementId: tile.id, focus: 0, gap: 1 };
      if (tile.customData?.dsl?.table || tile.customData?.dsl?.grid) rest.focus = tableFocus(el, end, tile);
      if (binding.fixedPoint) {
        // Seta em cotovelo: o ponto fixo é uma fração do elemento preso, e agora é a do quadrado.
        const p = el.points?.[end === "startBinding" ? 0 : el.points.length - 1] ?? [0, 0];
        rest.fixedPoint = [clamp((el.x + p[0] - tile.x) / (tile.width || 1)), clamp((el.y + p[1] - tile.y) / (tile.height || 1))];
      }
      touched.add(binding.elementId);
      tiles.add(tile.id);
      if (!gained.has(tile.id)) gained.set(tile.id, new Set());
      gained.get(tile.id)!.add(el.id);
      next = { ...next, [end]: rest };
    }
    if (next !== el) changed.set(el.id, next);
  }
  if (!changed.size) return null;
  const stillOn = (part: string, arrow: string) => {
    const a = changed.get(arrow) ?? byId.get(arrow);
    return a?.startBinding?.elementId === part || a?.endBinding?.elementId === part;
  };
  const out = elements.map((el) => {
    if (changed.has(el.id)) return bumped(changed.get(el.id)!, {});
    const add = gained.get(el.id);
    if (add) {
      const have = new Set((el.boundElements ?? []).map((b) => b.id));
      return bumped(el, { boundElements: [...(el.boundElements ?? []), ...[...add].filter((id) => !have.has(id)).map((id) => ({ id, type: "arrow" }))] });
    }
    if (touched.has(el.id)) return bumped(el, { boundElements: (el.boundElements ?? []).filter((b) => b.type !== "arrow" || stillOn(el.id, b.id)) });
    return el;
  });
  return { elements: out, tiles: [...tiles] };
};

/** Uma ligação de ponta de seta a repor. */
export interface Held {
  arrow: string;
  end: End;
  binding: Binding;
}

// O desenho pode ter sido escrito por um convidado: o que não está no formato é ignorado.
const isBinding = (b: unknown): b is Binding => typeof (b as Binding | null)?.elementId === "string";
const boundList = (el: Item) => (Array.isArray(el.boundElements) ? el.boundElements.filter((b) => typeof b?.id === "string") : []);

/**
 * Antes de soltar uma seta do teclado (#538): as ligações das setas selecionadas cujo alvo está selecionado
 * também. Os dois andaram juntos, mas a biblioteca religa a ponta mesmo assim, ao nome ou ao ícone do nó, ou a
 * solta quando ela termina longe do quadrado (abaixo do nome de um nó com ícone).
 */
export const heldBindings = (elements: readonly Item[], selected: Readonly<Record<string, boolean>>): Held[] =>
  elements.flatMap((el) =>
    el.type !== "arrow" || el.isDeleted || !selected[el.id]
      ? []
      : (["startBinding", "endBinding"] as End[]).flatMap((end) => {
          const binding = el[end];
          return isBinding(binding) && selected[binding.elementId] ? [{ arrow: el.id, end, binding: { ...binding } }] : [];
        }),
  );

/** A cena com as ligações de `held` de volta, nas setas e nos alvos; `null` quando nenhuma mudou de alvo. */
export const restoreBindings = (elements: readonly Item[], held: readonly Held[]): Item[] | null => {
  const byId = new Map(elements.filter((el) => !el.isDeleted).map((el) => [el.id, el]));
  const arrows = new Map<string, Partial<Item>>();
  const targets = new Set<string>(); // alvos que ganham ou perdem uma seta
  for (const { arrow, end, binding } of held) {
    const now = byId.get(arrow);
    if (!now || !isBinding(binding) || !byId.has(binding.elementId) || now[end]?.elementId === binding.elementId) continue;
    arrows.set(arrow, { ...arrows.get(arrow), [end]: binding });
    targets.add(binding.elementId);
    if (isBinding(now[end])) targets.add(now[end].elementId);
  }
  if (!arrows.size) return null;
  const onto = new Map<string, Set<string>>(); // alvo → setas de `arrows` presas a ele depois da reposição
  for (const [id, patch] of arrows) {
    const a = { ...byId.get(id)!, ...patch };
    for (const b of [a.startBinding, a.endBinding]) {
      if (!isBinding(b)) continue;
      if (!onto.has(b.elementId)) onto.set(b.elementId, new Set());
      onto.get(b.elementId)!.add(id);
    }
  }
  return elements.map((el) => {
    const patch = arrows.get(el.id);
    if (patch) return bumped(el, patch);
    if (!targets.has(el.id)) return el;
    const rest = boundList(el).filter((b) => !arrows.has(b.id));
    return bumped(el, { boundElements: [...rest, ...[...(onto.get(el.id) ?? [])].map((id) => ({ id, type: "arrow" }))] });
  });
};
