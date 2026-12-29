// Montar o fluxo à mão (#384). Dois gestos: o próximo nó já ligado, que é da biblioteca (Ctrl/Cmd + seta), e
// o nó solto sobre uma seta, que a divide em duas. Puro: sem DOM nem biblioteca; o adaptador aplica o resultado.

type Point = readonly [number, number];
type Bound = { id: string; type: string };
type Binding = { elementId: string; focus?: number; gap?: number; [key: string]: unknown };

export interface FlowItem {
  id: string;
  type: string;
  x: number;
  y: number;
  width: number;
  height: number;
  isDeleted?: boolean;
  angle?: number;
  points?: readonly Point[];
  startBinding?: Binding | null;
  endBinding?: Binding | null;
  boundElements?: readonly Bound[] | null;
  containerId?: string | null;
  customData?: Record<string, unknown>;
  [key: string]: unknown;
}

/** As formas que a biblioteca liga com o atalho de próximo nó e que podem dividir uma seta. */
export const isFlowShape = (el: { type: string; isDeleted?: boolean }) => !el.isDeleted && ["rectangle", "diamond", "ellipse"].includes(el.type);

export type Direction = "up" | "right" | "down" | "left";

/** A tecla da biblioteca para cada lado. */
export const DIRECTION_KEYS: Record<Direction, string> = { up: "ArrowUp", right: "ArrowRight", down: "ArrowDown", left: "ArrowLeft" };

/** Ctrl/Cmd + seta, sem Shift (que alinha) nem Alt (que navega). */
export const isNextKey = (e: { key: string; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean; altKey: boolean }, mac: boolean) =>
  (mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey) && !e.shiftKey && !e.altKey && Object.values(DIRECTION_KEYS).includes(e.key);

type NodeMeta = { k: "node"; id: string; group: string | null; order: number; declared?: unknown; eff: unknown; icon?: string; doc?: unknown };

const metaOf = (el: { customData?: Record<string, unknown> }) => {
  const m = el.customData?.dsl as Record<string, unknown> | undefined;
  return m && m.k === "node" && typeof m.id === "string" ? (m as unknown as NodeMeta) : null;
};

/**
 * O nó que a seleção quer dizer, ou `null`. Uma forma sozinha é ela mesma. Um nó do código se seleciona junto com as partes dele
 * (nome, legenda, ícone: andam agrupadas), e o nó é a forma dessa seleção. Qualquer outra seleção não é um nó.
 */
export const nodeOf = (selected: readonly FlowItem[]): FlowItem | null => {
  if (selected.length === 1) return isFlowShape(selected[0]) ? selected[0] : null;
  const tiles = selected.filter((el) => isFlowShape(el) && metaOf(el));
  if (tiles.length !== 1) return null;
  // A tabela (#440) e a grade (#441) não têm próximo nó: uma forma solta ao lado não entraria no código.
  const { table, at } = tiles[0].customData?.dsl as { table?: unknown; at?: unknown };
  if (table || at) return null;
  const id = metaOf(tiles[0])!.id;
  const part = (el: FlowItem) => {
    const m = el.customData?.dsl as { k?: unknown; id?: unknown } | undefined;
    return el.containerId === tiles[0].id || (["nlabel", "ncaption", "icon"].includes(String(m?.k)) && m?.id === id);
  };
  return selected.every((el) => el === tiles[0] || part(el)) ? tiles[0] : null;
};

/** O atalho do próximo nó só vale com edição, sem janela aberta e com um nó selecionado. */
export const nextAllowed = (state: { readOnly: boolean; dialogOpen: boolean; selected: readonly FlowItem[] }) =>
  !state.readOnly && !state.dialogOpen && nodeOf(state.selected) !== null;

/**
 * Os lados da forma onde já chega ou sai uma seta: ali o `+` cobriria a ponta, e esse lado já tem seu nó. O lado é o da direção
 * do centro da forma do outro lado da seta, no eixo em que ele mais se afasta.
 */
export const takenSides = (shape: FlowItem, elements: readonly FlowItem[]): Direction[] => {
  const alive = new Map(elements.filter((el) => !el.isDeleted).map((el) => [el.id, el]));
  const sides = new Set<Direction>();
  for (const arrow of alive.values()) {
    if (arrow.type !== "arrow") continue;
    const from = arrow.startBinding?.elementId;
    const to = arrow.endBinding?.elementId;
    const other = from === shape.id ? to : to === shape.id ? from : undefined;
    const el = other && other !== shape.id ? alive.get(other) : undefined;
    if (!el) continue;
    const dx = el.x + el.width / 2 - (shape.x + shape.width / 2);
    const dy = el.y + el.height / 2 - (shape.y + shape.height / 2);
    sides.add(Math.abs(dx) >= Math.abs(dy) ? (dx >= 0 ? "right" : "left") : dy >= 0 ? "down" : "up");
  }
  return [...sides];
};

/**
 * A borda de baixo de onde o `+` de baixo se apoia. Num nó do código com ícone o nome (e a legenda) ficam fora do quadrado,
 * logo abaixo dele: o `+` na borda do quadrado cobriria o nome, e o segundo clique de um duplo clique nele criaria um nó (#485).
 * Então o `+` vai para baixo do que o nó escreve embaixo. Sem partes, é a borda da própria forma.
 */
export const bottomOf = (shape: FlowItem, elements: readonly FlowItem[]): number => {
  const id = metaOf(shape)?.id;
  const inner = Array.isArray(shape.groupIds) ? shape.groupIds[0] : undefined;
  let bottom = shape.y + shape.height;
  if (id === undefined) return bottom;
  for (const el of elements) {
    const m = el.customData?.dsl as { k?: unknown; id?: unknown } | undefined;
    if (el.isDeleted || el.containerId || !["nlabel", "ncaption"].includes(String(m?.k)) || m?.id !== id) continue;
    if (inner !== undefined && Array.isArray(el.groupIds) && el.groupIds[0] !== inner) continue;
    bottom = Math.max(bottom, el.y + el.height);
  }
  return bottom;
};

/**
 * O duplo clique no nome (ou na legenda, no campo ou na célula de uma tabela, ou no nome de uma coluna, linha ou eixo da grade) de um nó do código edita o texto (#485). O nome é um texto solto, agrupado com o
 * quadrado: o primeiro duplo clique só entra no grupo, e a biblioteca abre o editor no segundo. Depois do primeiro, com o grupo
 * aberto e o texto como única seleção, o editor abre na hora. Vale só com edição, sem janela, sem texto já em edição.
 */
export const opensNameEditor = (state: { readOnly: boolean; dialogOpen: boolean; editingGroupId: unknown; editingText: boolean; selected: readonly FlowItem[] }): boolean => {
  if (state.readOnly || state.dialogOpen || state.editingText || !state.editingGroupId || state.selected.length !== 1) return false;
  const [el] = state.selected;
  const m = el.customData?.dsl as { k?: unknown; id?: unknown } | undefined;
  return !el.isDeleted && !el.locked && el.type === "text" && !el.containerId && (m?.k === "bname" || (["nlabel", "ncaption", "nfield", "cell"].includes(String(m?.k)) && typeof m?.id === "string"));
};

/**
 * Quanto subir o desenho, em px de tela, para a parte de baixo do nome (`bottom`) ficar acima da folha de baixo (`sheetTop`)
 * com `gap` de folga. 0 quando já está à mostra, ou sem folha (#485: a 390 px a folha Propriedades cobria o nome).
 */
export const liftAboveSheet = (bottom: number, sheetTop: number | null, gap = 16): number => (sheetTop === null ? 0 : Math.max(0, Math.ceil(bottom + gap - sheetTop)));

/** A seleção tem parte de um nó do código (quadrado, nome ou legenda): é onde o duplo clique no nome começa (#485). */
export const hasCodeNode = (selected: readonly { customData?: Record<string, unknown> }[]): boolean =>
  selected.some((el) => {
    const m = el.customData?.dsl as { k?: unknown; id?: unknown } | undefined;
    return m?.k === "board" || m?.k === "bname" || (typeof m?.id === "string" && ["node", "nlabel", "ncaption", "nfield", "cell"].includes(String(m.k)));
  });

const sub = (a: Point, b: Point): Point => [a[0] - b[0], a[1] - b[1]];

/** Pontos da seta na cena. */
export const arrowPath = (arrow: FlowItem): Point[] => (arrow.points ?? [[0, 0]]).map(([px, py]) => [arrow.x + px, arrow.y + py] as Point);

/** O segmento a-b toca o retângulo (Liang-Barsky). */
const touches = (a: Point, b: Point, box: { x1: number; y1: number; x2: number; y2: number }) => {
  let t0 = 0;
  let t1 = 1;
  const d = sub(b, a);
  const edges: [number, number][] = [
    [-d[0], a[0] - box.x1],
    [d[0], box.x2 - a[0]],
    [-d[1], a[1] - box.y1],
    [d[1], box.y2 - a[1]],
  ];
  for (const [p, q] of edges) {
    if (p === 0) {
      if (q < 0) return false;
      continue;
    }
    const r = q / p;
    if (p < 0) t0 = Math.max(t0, r);
    else t1 = Math.min(t1, r);
    if (t0 > t1) return false;
  }
  return true;
};

const distance = (p: Point, a: Point, b: Point) => {
  const d = sub(b, a);
  const len = d[0] * d[0] + d[1] * d[1];
  const t = len === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * d[0] + (p[1] - a[1]) * d[1]) / len));
  return Math.hypot(p[0] - (a[0] + t * d[0]), p[1] - (a[1] + t * d[1]));
};

/** Uma seta com mais pontos que isto não é dividida: o traço é percorrido a cada passo do arrasto, e uma seta de milhões de pontos o travaria. */
export const MAX_POINTS = 200;

/** Fração do tamanho da forma que conta como "sobre a seta": o miolo, para não dividir uma seta que só roça a borda. */
const CORE = 0.5;

/**
 * A seta que a forma solta divide, ou `null`. Vale uma seta presa nas duas pontas, a duas formas que não são esta, cujo
 * traço passa pelo miolo da forma. Com mais de uma, a mais perto do centro.
 */
export const splitTarget = (shape: FlowItem, elements: readonly FlowItem[]): FlowItem | null => {
  if (!isFlowShape(shape)) return null;
  const alive = new Map(elements.filter((el) => !el.isDeleted).map((el) => [el.id, el]));
  const cx = shape.x + shape.width / 2;
  const cy = shape.y + shape.height / 2;
  const box = { x1: cx - (shape.width * CORE) / 2, y1: cy - (shape.height * CORE) / 2, x2: cx + (shape.width * CORE) / 2, y2: cy + (shape.height * CORE) / 2 };
  let best: { arrow: FlowItem; away: number } | null = null;
  for (const arrow of alive.values()) {
    if (arrow.type !== "arrow") continue;
    const from = arrow.startBinding?.elementId;
    const to = arrow.endBinding?.elementId;
    if (!from || !to || from === to || from === shape.id || to === shape.id) continue;
    const a = alive.get(from);
    const b = alive.get(to);
    if (!a || !b || a.type === "arrow" || b.type === "arrow") continue;
    if ((arrow.points?.length ?? 0) > MAX_POINTS) continue;
    const path = arrowPath(arrow);
    let away = Infinity;
    for (let i = 0; i + 1 < path.length; i++) {
      if (touches(path[i], path[i + 1], box)) away = Math.min(away, distance([cx, cy], path[i], path[i + 1]));
    }
    if (away < Infinity && (!best || away < best.away)) best = { arrow, away };
  }
  return best?.arrow ?? null;
};

export interface Split {
  elements: FlowItem[];
  /** A seta que ficou de A até a forma (guarda o rótulo) e a nova, da forma até B. */
  first: string;
  second: string;
  /** As formas cujas setas a biblioteca precisa recalcular (o trajeto da seta de cotovelo é dela). */
  rebind: string[];
}

/** Largura e altura que a biblioteca grava numa seta: a caixa dos pontos. */
export const extent = (points: readonly Point[]) => ({
  width: Math.max(...points.map((p) => p[0])) - Math.min(...points.map((p) => p[0])),
  height: Math.max(...points.map((p) => p[1])) - Math.min(...points.map((p) => p[1])),
});

/** Onde a reta do ponto `from` ao centro da forma toca o contorno dela (retângulo, elipse ou losango). */
export const edgePoint = (shape: FlowItem, from: Point): Point => {
  const cx = shape.x + shape.width / 2;
  const cy = shape.y + shape.height / 2;
  const a = shape.width / 2 || 1;
  const b = shape.height / 2 || 1;
  const dx = from[0] - cx;
  const dy = from[1] - cy;
  if (!dx && !dy) return [cx, cy];
  const reach = shape.type === "ellipse" ? Math.hypot(dx / a, dy / b) : shape.type === "diamond" ? Math.abs(dx) / a + Math.abs(dy) / b : Math.max(Math.abs(dx) / a, Math.abs(dy) / b);
  return [cx + dx / reach, cy + dy / reach];
};

/** O lado da forma que olha para `from` e o ponto (fração da caixa, um pouco para fora) que a seta de cotovelo usa nele. */
const sideAnchor = (shape: FlowItem, from: Point): [number, number] => {
  const dx = (from[0] - (shape.x + shape.width / 2)) / (shape.width || 1);
  const dy = (from[1] - (shape.y + shape.height / 2)) / (shape.height || 1);
  return Math.abs(dx) >= Math.abs(dy) ? [dx >= 0 ? 1.0428 : -0.0428, 0.5001] : [0.5001, dy >= 0 ? 1.0428 : -0.0428];
};

const bindTo = (shape: FlowItem, from: Point, elbow: boolean): Binding => (elbow ? { elementId: shape.id, focus: 0, gap: 0, fixedPoint: sideAnchor(shape, from) } : { elementId: shape.id, focus: 0, gap: 1 });

/**
 * Divide `arrow` (A → B) com `shape`: A → forma → B. A seta de A fica com o estilo, as pontas e o **rótulo** que tinha; a de B
 * é cópia dela (estilo e pontas) e começa sem rótulo. Os pontos já tocam o contorno da forma; na seta de cotovelo o adaptador
 * manda a biblioteca refazer o trajeto (`rebind`).
 */
export const splitArrow = (arrow: FlowItem, shape: FlowItem, elements: readonly FlowItem[], newId: string, nonce: number): Split => {
  const to = arrow.endBinding as Binding;
  const target = elements.find((el) => el.id === to.elementId) as FlowItem;
  const path = arrowPath(arrow);
  const head = path[0];
  const tail = path[path.length - 1];
  const entry = edgePoint(shape, head);
  const exit = edgePoint(shape, tail);
  const toEntry: Point[] = [[0, 0], sub(entry, head)];
  const toTarget: Point[] = [[0, 0], sub(tail, exit)];
  const first: FlowItem = { ...arrow, endBinding: bindTo(shape, head, !!arrow.elbowed), points: toEntry, ...extent(toEntry), version: (arrow.version as number ?? 0) + 1, versionNonce: nonce };
  const second: FlowItem = {
    ...arrow,
    id: newId,
    x: exit[0],
    y: exit[1],
    points: toTarget,
    ...extent(toTarget),
    startBinding: bindTo(shape, tail, !!arrow.elbowed),
    endBinding: to,
    boundElements: null,
    version: 1,
    versionNonce: nonce + 1,
    seed: nonce + 2,
    index: null,
    isDeleted: false,
  };
  const out: FlowItem[] = [];
  for (const el of elements) {
    if (el.id === arrow.id) out.push(first, second);
    else if (el.id === shape.id) out.push({ ...el, boundElements: [...(el.boundElements ?? []), { id: arrow.id, type: "arrow" }, { id: newId, type: "arrow" }], version: (el.version as number ?? 0) + 1, versionNonce: nonce + 3 });
    else if (el.id === target.id) out.push({ ...el, boundElements: (el.boundElements ?? []).map((b) => (b.id === arrow.id ? { ...b, id: newId } : b)), version: (el.version as number ?? 0) + 1, versionNonce: nonce + 4 });
    else out.push(el);
  }
  return { elements: out, first: arrow.id, second: newId, rebind: arrow.elbowed ? [shape.id] : [] };
};

/** O id do nó no código que ainda não existe: `no_2`, `no_3`… */
const freshId = (used: Set<string>) => {
  for (let n = 2; ; n++) if (!used.has(`no_${n}`)) return `no_${n}`;
};

/**
 * Nó novo feito a partir de um nó do código: ele entra no código com id novo, no mesmo grupo e com o mesmo papel
 * (decisão da issue #384). A origem a partir de uma forma à mão não muda nada: o nó fica só no desenho. O ícone e o
 * documento do código não passam: o documento fica com o nó original.
 */
export const nodeFrom = (source: FlowItem, scene: readonly FlowItem[]): Record<string, unknown> | undefined => {
  const meta = metaOf(source);
  if (!meta) return undefined;
  const used = new Set(scene.flatMap((el) => (metaOf(el) ? [metaOf(el)!.id] : [])));
  const order = Math.max(...scene.flatMap((el) => (metaOf(el) ? [Number(metaOf(el)!.order) || 0] : [0]))) + 1;
  const fresh: NodeMeta = { k: "node", id: freshId(used), group: meta.group, order, eff: meta.eff };
  if (meta.declared !== undefined) fresh.declared = meta.declared;
  return { ...(source.customData ?? {}), dsl: fresh };
};
