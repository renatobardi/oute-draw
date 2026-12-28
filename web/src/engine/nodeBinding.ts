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
  customData?: { dsl?: { k?: string; id?: string; from?: string; to?: string } } | null;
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
