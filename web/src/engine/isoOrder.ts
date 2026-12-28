// Ordem de pintura dos blocos da vista isométrica (#447, condição 1 do spike #446). Um bloco mais perto da tela (maior
// `x + y` no plano, que na tela é o `y` do centro do losango do topo) tem de ser pintado depois: o editor não faz isso
// sozinho depois de arrastar, colar, duplicar ou desfazer. Puro: sem DOM nem biblioteca.

export interface PaintElement {
  id: string;
  type: string;
  index: string | null;
  isDeleted?: boolean;
  x: number;
  y: number;
  width: number;
  height: number;
  groupIds?: readonly string[];
  containerId?: string | null;
  customData?: Record<string, unknown>;
}

/** Dentro de um bloco: as laterais por baixo, o topo, o ícone e os textos por cima. */
const RANK: Record<string, number> = { nside: 0, node: 1, icon: 2, nlabel: 3, ncaption: 4 };

const metaOf = (el: PaintElement): { k?: unknown; iso?: unknown } | undefined => {
  const m = el.customData?.dsl;
  return m && typeof m === "object" ? (m as { k?: unknown; iso?: unknown }) : undefined;
};

/**
 * Os índices novos, por id, só dos elementos que mudam de lugar. Os blocos trocam entre si os índices que já tinham, na
 * ordem certa: o que não é bloco (pisos, setas, o que foi feito à mão) fica onde estava. Sem bloco, ou já na ordem, o
 * mapa vem vazio.
 */
export const isoPaintOrder = (elements: readonly PaintElement[]): Map<string, string> => {
  const live = elements.filter((el) => !el.isDeleted);
  // Uma passada só: peças por grupo do canvas e texto por contêiner, para o custo não crescer com blocos × elementos.
  const push = (m: Map<string, PaintElement[]>, key: string, el: PaintElement) => {
    const list = m.get(key);
    if (list) list.push(el);
    else m.set(key, [el]);
  };
  const byGroup = new Map<string, PaintElement[]>();
  const byContainer = new Map<string, PaintElement[]>();
  for (const el of live) {
    const group = el.groupIds?.[0];
    const k = metaOf(el)?.k;
    if (group && typeof k === "string" && k in RANK) push(byGroup, group, el);
    if (el.containerId) push(byContainer, el.containerId, el);
  }
  const units: { tile: PaintElement; members: PaintElement[] }[] = [];
  const taken = new Set<string>();
  for (const tile of live) {
    const m = metaOf(tile);
    if (m?.k !== "node" || !m.iso || taken.has(tile.id)) continue;
    // O bloco é o que o canvas agrupa com o topo (cada cópia ganha um grupo novo); sem grupo, o topo e o texto preso.
    const group = tile.groupIds?.[0];
    const found = new Map<string, PaintElement>([[tile.id, tile]]);
    for (const el of [...(group ? (byGroup.get(group) ?? []) : []), ...(byContainer.get(tile.id) ?? [])]) if (!taken.has(el.id)) found.set(el.id, el);
    const members = [...found.values()];
    for (const el of members) taken.add(el.id);
    units.push({ tile, members });
  }
  if (units.length < 2) return new Map();

  const behind = (u: { tile: PaintElement }) => u.tile.y + u.tile.height / 2;
  const sorted = [...units].sort((a, b) => behind(a) - behind(b) || a.tile.x - b.tile.x || (a.tile.id < b.tile.id ? -1 : 1));
  const rank = (el: PaintElement) => (el.containerId ? RANK.nlabel : (RANK[String(metaOf(el)?.k)] ?? 5));
  const within = (a: PaintElement, b: PaintElement) => rank(a) - rank(b) || (a.index ?? "").localeCompare(b.index ?? "");
  const wanted = sorted.flatMap((u) => [...u.members].sort(within));

  const slots = wanted.map((el) => el.index).filter((i): i is string => typeof i === "string" && i.length > 0);
  if (slots.length !== wanted.length) return new Map();
  slots.sort();
  const out = new Map<string, string>();
  wanted.forEach((el, i) => {
    if (el.index !== slots[i]) out.set(el.id, slots[i]);
  });
  return out;
};
