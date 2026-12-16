// Seta presa a uma forma que cresce com o texto. A biblioteca só recalcula as setas quando a forma é
// arrastada, alinhada ou redimensionada: crescer pelo texto (fonte, atalho de tamanho, digitação) deixa a
// ponta onde estava. A ação de alinhar dela, aplicada a uma forma sozinha, não move a forma e recalcula as
// setas presas a ela. Puro: sem DOM nem biblioteca; os nomes usados são conferidos em `center.test.ts`.

interface Shape {
  id: string;
  type: string;
  width: number;
  height: number;
  isDeleted?: boolean;
  boundElements?: readonly { id: string; type: string }[] | null;
}

type Sizes = Map<string, string>;

const sizeOf = (el: Shape) => `${el.width}x${el.height}`;

/** O tamanho das formas que têm seta presa, para comparar depois. */
export const containerSizes = (elements: readonly Shape[]): Sizes =>
  new Map(
    elements
      .filter((el) => !el.isDeleted && el.type !== "arrow" && el.boundElements?.some((b) => b.type === "arrow"))
      .map((el) => [el.id, sizeOf(el)]),
  );

/** Os ids das formas com seta presa cujo tamanho mudou desde o retrato. */
export const grownWithArrows = (before: Sizes, elements: readonly Shape[]): string[] =>
  elements.filter((el) => !el.isDeleted && before.has(el.id) && before.get(el.id) !== sizeOf(el)).map((el) => el.id);

type Result = { elements?: unknown; captureUpdate?: unknown; [key: string]: unknown };
type Perform = (elements: unknown, appState: object, value: unknown, app: App) => Result;

interface App {
  scene: { getElementsIncludingDeleted: () => readonly Shape[] };
  actionManager: { actions: Record<string, { perform: Perform }> };
}

type Placed = Shape & { x: number; y: number; version?: number; containerId?: string | null; points?: readonly (readonly [number, number])[] };

/** O ponto do meio da linha, onde o rótulo se centra: o ponto central, ou o meio do trecho central. */
const middleOf = (arrow: Placed) => {
  const points = arrow.points ?? [[0, 0]];
  const [ax, ay] = points[Math.floor((points.length - 1) / 2)];
  const [bx, by] = points[Math.floor(points.length / 2)];
  return { x: arrow.x + (ax + bx) / 2, y: arrow.y + (ay + by) / 2 };
};

const arrowMiddles = (elements: readonly Shape[]) =>
  new Map((elements as readonly Placed[]).filter((el) => el.type === "arrow" && !el.isDeleted).map((el) => [el.id, middleOf(el)]));

/** A biblioteca move a seta, mas só acerta o rótulo dela ao pintar: o rótulo gravado anda junto com o meio. */
const moveLabels = (before: ReturnType<typeof arrowMiddles>, elements: readonly Shape[]) => {
  const after = arrowMiddles(elements);
  return elements.map((el) => {
    const label = el as Placed;
    const from = label.type === "text" && label.containerId ? before.get(label.containerId) : undefined;
    const to = from && after.get(label.containerId!);
    if (!from || !to || (from.x === to.x && from.y === to.y)) return el;
    return { ...label, x: label.x + to.x - from.x, y: label.y + to.y - from.y, version: (label.version ?? 0) + 1, versionNonce: Math.floor(Math.random() * 2 ** 31) };
  });
};

// Uma forma por vez: com duas na seleção, a ação alinharia uma com a outra.
const rebind = (ids: readonly string[], elements: unknown, appState: object, app: App) => {
  for (const id of ids) {
    app.actionManager.actions.alignHorizontallyCentered.perform(elements, { ...appState, selectedElementIds: { [id]: true }, selectedGroupIds: {} }, null, app);
  }
};

/** Tecla que nenhum teclado manda: só o adaptador a dispara. */
export const rebindKey = "oute:rebindArrows";

/** Recalcula as setas das formas que `pending` devolve. `capture` decide o passo do desfazer. */
export const rebindAction = (pending: () => { ids: readonly string[]; capture: unknown }) => ({
  name: rebindKey,
  label: "",
  trackEvent: false as const,
  keyTest: (event: { key: string }) => event.key === rebindKey,
  perform: (elements: unknown, appState: object, _value: unknown, app: App): Result => {
    const { ids, capture } = pending();
    const before = arrowMiddles(app.scene.getElementsIncludingDeleted());
    rebind(ids, elements, appState, app);
    return { elements: moveLabels(before, app.scene.getElementsIncludingDeleted()), captureUpdate: capture };
  },
});

export type FontSizeStep = "increaseFontSize" | "decreaseFontSize";

/** O atalho de tamanho de fonte da biblioteca (Ctrl/Cmd+Shift+> e <), ou `null`. */
export const fontSizeStep = (e: { key: string; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean; altKey: boolean }): FontSizeStep | null => {
  if (!(e.ctrlKey || e.metaKey) || !e.shiftKey || e.altKey) return null;
  if (e.key === ">" || e.key === ".") return "increaseFontSize";
  if (e.key === "<" || e.key === ",") return "decreaseFontSize";
  return null;
};

export const fontSizeKey = (step: FontSizeStep) => `oute:${step}`;

/** A ação de fonte da biblioteca seguida do recálculo das setas, num passo só do desfazer. */
export const fontSizeAction = (step: FontSizeStep) => ({
  name: fontSizeKey(step),
  label: "",
  trackEvent: false as const,
  keyTest: (event: { key: string }) => event.key === fontSizeKey(step),
  perform: (elements: unknown, appState: object, value: unknown, app: App): Result => {
    const before = containerSizes(app.scene.getElementsIncludingDeleted());
    const middles = arrowMiddles(app.scene.getElementsIncludingDeleted());
    const result = app.actionManager.actions[step].perform(elements, appState, value, app);
    // A ação muda a forma no lugar, então a cena já tem o tamanho novo.
    rebind(grownWithArrows(before, app.scene.getElementsIncludingDeleted()), result.elements, appState, app);
    return { ...result, elements: moveLabels(middles, (result.elements ?? app.scene.getElementsIncludingDeleted()) as readonly Shape[]) };
  },
});
