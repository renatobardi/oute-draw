// A tinta de dentro segue a trama (#425). Trocar o Preenchimento à mão não repinta: sobre hachura ou cruzado o papel aparece
// entre as linhas, e o texto, o traço de tabela, a chave e o ícone claros vão na tinta escura; de volta ao fundo cheio do
// estilo Forte, o claro volta. O motor do canvas chama isto a cada troca de trama, venha de onde vier (painel, "colar
// estilo", desfazer).
import { INK, PAPER } from "./colors.ts";
import type { DslMeta, ModelFile } from "./compile.ts";
import type { SceneElement } from "./decompile.ts";
import { iconFile, isIconId } from "./icons.ts";
import { contrast } from "./team.ts";

const dslOf = (el: SceneElement) => {
  const meta = el.customData?.dsl as DslMeta | undefined;
  return meta && typeof meta === "object" ? (meta as { k?: string; id?: string; icon?: unknown }) : undefined;
};

/** As partes de um nó que ficam dentro (ou embaixo) do quadrado dele. */
const PARTS = new Set(["nlabel", "ncaption", "icon", "nfield", "nkey", "nrule", "cell"]);
const groupKey = (el: SceneElement, id: string | undefined) => `${id} ${(el.groupIds as string[] | undefined)?.[0]}`;

const middle = (el: SceneElement) => [Number(el.x) + Number(el.width) / 2, Number(el.y) + Number(el.height) / 2];
/** O nome de um nó com ícone fica embaixo do quadrado, sobre o papel da página: a trama não passa por ele. */
const over = (el: SceneElement, tile: SceneElement) => {
  const [x, y] = middle(el);
  return x >= Number(tile.x) && x <= Number(tile.x) + Number(tile.width) && y >= Number(tile.y) && y <= Number(tile.y) + Number(tile.height);
};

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

/** O que muda na tinta de dentro das formas de `changed`. Só mexe em quem o app pinta: nó do código e forma com papel. */
export const inkOnFill = (elements: readonly SceneElement[], changed: ReadonlySet<string>) => {
  const patches = new Map<string, Record<string, unknown>>();
  const files = new Map<string, ModelFile>();
  if (changed.size) {
    const tileOf = tileFinder(elements);
    for (const el of elements) {
      if (el.isDeleted) continue;
      const tile = tileOf(el);
      if (!tile || !changed.has(tile.id) || (typeof el.containerId !== "string" && !over(el, tile))) continue;
      const node = dslOf(tile);
      if (node ? node.k !== "node" : !tile.customData?.role) continue;
      const hatched = (tile.fillStyle ?? "solid") !== "solid";
      // O Forte pinta a forma com o traço na mesma cor do fundo: é onde ele põe o claro.
      const strong = !hatched && tile.backgroundColor === tile.strokeColor && dark(tile.backgroundColor);
      if (!hatched && !strong) continue;
      const m = dslOf(el);
      if (m?.k === "icon") {
        if (!isIconId(node?.icon)) continue;
        const [light, ink] = [iconFile(node.icon, PAPER), iconFile(node.icon, INK)];
        const [from, to] = hatched ? [light, ink] : [ink, light];
        if (!from || !to || from.id === to.id || el.fileId !== from.id) continue;
        patches.set(el.id, { fileId: to.id });
        files.set(to.id, to);
      } else if (hatched) {
        if (String(el.strokeColor).startsWith(PAPER)) patches.set(el.id, { strokeColor: INK });
      } else if (el.strokeColor === INK) patches.set(el.id, { strokeColor: m?.k === "nrule" ? `${PAPER}80` : PAPER });
    }
  }
  return { patches, files: [...files.values()] };
};
