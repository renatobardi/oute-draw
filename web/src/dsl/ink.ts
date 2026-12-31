// A tinta de dentro segue o que está atrás dela (#425). Trocar o Preenchimento à mão não repinta: sobre hachura ou cruzado o
// papel aparece entre as linhas, e o texto, o traço de tabela, a chave e o ícone no papel do app vão na tinta escura; sobre
// fundo cheio e escuro, vão no papel a tinta escura do app e a letra que ficou da própria cor do fundo ("colar estilo" leva
// a cor da borda à letra solta, e ela sumiria). A regra não lembra o que havia antes: decide pela trama e pelo fundo, e
// outra cor escolhida fica. O motor do canvas chama isto a cada troca de trama, venha de onde vier (painel, "colar estilo",
// desfazer).
import { INK, PAPER } from "./colors.ts";
import type { DslMeta, ModelFile } from "./compile.ts";
import type { SceneElement } from "./decompile.ts";
import { iconFiles, isIconId } from "./icons.ts";
import { contrast } from "./team.ts";

const dslOf = (el: SceneElement) => {
  const meta = el.customData?.dsl as DslMeta | undefined;
  return meta && typeof meta === "object" ? (meta as { k?: string; id?: string; icon?: unknown }) : undefined;
};

/** As partes de um nó que ficam dentro (ou embaixo) do quadrado dele. */
const PARTS = new Set(["nlabel", "ncaption", "icon", "nfield", "nkey", "nrule", "cell"]);
const groupKey = (el: SceneElement, id: string | undefined) => `${id} ${(el.groupIds as string[] | undefined)?.[0]}`;

/**
 * A forma que está atrás de cada parte: o contêiner do texto preso, ou o quadrado do nó. A cópia de um nó tem o mesmo id
 * de código que a original; o grupo, que o canvas renova ao duplicar, diz de qual das duas a parte é.
 */
export const tileFinder = (elements: readonly SceneElement[]) => {
  const byId = new Map<string, SceneElement>();
  const byNode = new Map<string | undefined, SceneElement>();
  const byGroup = new Map<string, SceneElement>();
  for (const el of elements) {
    if (el.isDeleted) continue;
    byId.set(el.id, el);
    const m = dslOf(el);
    if (m?.k !== "node") continue;
    byNode.set(m.id, el);
    byGroup.set(groupKey(el, m.id), el);
  }
  return (el: SceneElement) => {
    if (typeof el.containerId === "string") return byId.get(el.containerId);
    const m = dslOf(el);
    return m && PARTS.has(m.k ?? "") ? (byGroup.get(groupKey(el, m.id)) ?? byNode.get(m.id)) : undefined;
  };
};

/** Lembra a trama de cada elemento e devolve, a cada chamada, os que a trocaram desde a anterior. */
export const watchFill = () => {
  const seen = new Map<string, unknown>();
  return (elements: readonly SceneElement[]) => {
    const changed = new Set<string>();
    for (const el of elements) {
      const fill = el.fillStyle ?? "solid";
      if (seen.has(el.id) && seen.get(el.id) !== fill) changed.add(el.id);
      seen.set(el.id, fill);
    }
    return changed;
  };
};

/** Fundo em que o texto claro se lê melhor que o escuro. */
const dark = (color: unknown) => typeof color === "string" && /^#[0-9a-f]{6}$/i.test(color) && contrast(PAPER, color) > contrast(INK, color);

type Point = [number, number];
/** O meio da caixa dos pontos. Num laço: `Math.min(...xs)` estoura a pilha numa linha muito longa. */
const centre = (el: SceneElement): Point => {
  let [left, top, right, bottom] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [x, y] of (el.points as Point[] | undefined) ?? [[0, 0], [Number(el.width), Number(el.height)]]) {
    [left, right] = [Math.min(left, x), Math.max(right, x)];
    [top, bottom] = [Math.min(top, y), Math.max(bottom, y)];
  }
  return [Number(el.x) + (left + right) / 2, Number(el.y) + (top + bottom) / 2];
};

// O bloco do app tem duas faces (o cilindro, uma), e a de mais pontos tem 20; a folga vale para as cópias desagrupadas
// do mesmo nó, que dividem as faces. Um desenho de fora pode ter mais: o que passa daqui não conta, e o custo fica do
// tamanho do desenho, e não de partes × faces × pontos.
const MAX_SIDES = 8;
const MAX_POINTS = 32;

/** Se um ponto cai dentro do contorno: a face do bloco (linha fechada), o losango, a elipse ou a caixa, girados ou não. */
const outline = (shape: SceneElement): ((point: Point) => boolean) => {
  const points = shape.points as Point[] | undefined;
  if (points && points.length > MAX_POINTS) return () => false;
  const [cx, cy] = centre(shape);
  const turn = -Number(shape.angle ?? 0);
  const [cos, sin] = [Math.cos(turn), Math.sin(turn)];
  const [halfWidth, halfHeight] = [Number(shape.width) / 2, Number(shape.height) / 2];
  // Só a linha os usa. Sem pontos (dado de fora), nenhum canto, e o ponto não cai dentro.
  const corners = (points ?? []).map(([px, py]) => [Number(shape.x) + px - cx, Number(shape.y) + py - cy]);
  return ([px, py]) => {
    const x = (px - cx) * cos - (py - cy) * sin;
    const y = (px - cx) * sin + (py - cy) * cos;
    if (shape.type === "diamond") return Math.abs(x) / halfWidth + Math.abs(y) / halfHeight <= 1;
    if (shape.type === "ellipse") return Math.hypot(x / halfWidth, y / halfHeight) <= 1;
    if (shape.type !== "line") return Math.abs(x) <= halfWidth && Math.abs(y) <= halfHeight;
    return corners.reduce((inside, [ax, ay], i) => {
      const [bx, by] = corners.at(i - 1)!;
      return ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax ? !inside : inside;
    }, false);
  };
};

/**
 * O que está atrás de cada parte. O texto preso se lê sobre o contêiner; a parte solta, sobre o que está embaixo do meio
 * dela: o quadrado, a face do bloco (a legenda isométrica) ou o papel da página (o nome de um nó com ícone), onde a trama
 * não passa. O motor do canvas e o repintar perguntam à mesma função.
 */
export const backFinder = (elements: readonly SceneElement[], tileOf = tileFinder(elements)) => {
  const sides = new Map<string, SceneElement[]>();
  for (const el of elements) {
    const m = dslOf(el);
    if (el.isDeleted || m?.k !== "nside") continue;
    const key = groupKey(el, m.id);
    const faces = sides.get(key);
    if (!faces) sides.set(key, [el]);
    else if (faces.length < MAX_SIDES) faces.push(el);
  }
  // Os contornos de cada quadrado, feitos na primeira parte que perguntar.
  const under = new Map<SceneElement, [SceneElement, (point: Point) => boolean][]>();
  return (el: SceneElement) => {
    const tile = tileOf(el);
    if (!tile || typeof el.containerId === "string") return tile;
    let shapes = under.get(tile);
    if (!shapes) {
      // O quadrado é desenhado por cima das faces: ele vem primeiro.
      const all = [tile, ...(sides.get(groupKey(tile, dslOf(tile)?.id)) ?? [])];
      under.set(tile, (shapes = all.map((shape) => [shape, outline(shape)])));
    }
    const point = centre(el);
    return shapes.find(([, covers]) => covers(point))?.[0];
  };
};

/** O que muda na tinta de dentro das formas de `changed`. Só mexe em quem o app pinta: nó do código e forma com papel. */
export const inkOnFill = (elements: readonly SceneElement[], changed: ReadonlySet<string>) => {
  const patches = new Map<string, Record<string, unknown>>();
  const files = new Map<string, ModelFile>();
  if (changed.size) {
    const tileOf = tileFinder(elements);
    const backOf = backFinder(elements, tileOf);
    const fileOf = iconFiles();
    for (const el of elements) {
      if (el.isDeleted) continue;
      const tile = tileOf(el);
      if (!tile) continue;
      const node = dslOf(tile);
      if (node ? node.k !== "node" : !tile.customData?.role) continue;
      const back = backOf(el);
      if (!back || !changed.has(back.id)) continue;
      const hatched = (back.fillStyle ?? "solid") !== "solid";
      if (!hatched && !dark(back.backgroundColor)) continue;
      const m = dslOf(el);
      if (m?.k === "icon") {
        if (!isIconId(node?.icon)) continue;
        const [light, ink] = [fileOf(node.icon, PAPER), fileOf(node.icon, INK)];
        // A figura de cor própria (time, nuvem, peça) tem um arquivo só, e fica.
        if (!light || !ink || light.id === ink.id) continue;
        // Ícone não tem cor que a pessoa escolha: sobre o cheio e escuro vai no papel, venha da tinta ou da cor do papel.
        const to = !hatched ? light : el.fileId === light.id ? ink : null;
        if (!to || el.fileId === to.id) continue;
        patches.set(el.id, { fileId: to.id });
        files.set(to.id, to);
      } else if (hatched) {
        if (String(el.strokeColor).startsWith(PAPER)) patches.set(el.id, { strokeColor: INK });
      } else if (el.strokeColor === INK || el.strokeColor === back.backgroundColor) patches.set(el.id, { strokeColor: m?.k === "nrule" ? `${PAPER}80` : PAPER });
    }
  }
  return { patches, files: [...files.values()] };
};
