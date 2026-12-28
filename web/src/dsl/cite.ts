// O que está selecionado no desenho, dito pelos ids do código (#561): é o que "este" e "esses dois" querem dizer na conversa.
// Sem imports de runtime do navegador: roda no Node.

import { codeFromScene, parseCode } from "./index.ts";
import { decompile, metaOf, type SceneElement } from "./decompile.ts";
import type { Diagram } from "./model.ts";

export interface Cited {
  nodes: { id: string; label: string }[];
  groups: { key: string; name: string }[];
  /** `at`: a posição da conexão no código, a partir de 1. */
  edges: { at: number; text: string }[];
  /** Elementos selecionados feitos à mão, fora do código. */
  loose: number;
}

/** As chaves dos grupos na ordem em que o código os escreve: é a ordem em que o leitor lhes dá `g1`, `g2`… */
export const groupOrder = (d: Diagram, parent: string | null = null): string[] =>
  d.groups
    .filter((g) => g.parent === parent)
    .sort((a, b) => a.order - b.order)
    .flatMap((g) => [g.key, ...groupOrder(d, g.key)]);

export const citeSelection = (elements: readonly SceneElement[], selected: ReadonlySet<string>): Cited => {
  const out: Cited = { nodes: [], groups: [], edges: [], loose: 0 };
  if (!selected.size) return out;
  const picked = elements.filter((el) => !el.isDeleted && selected.has(el.id));
  const found = decompile(elements);
  if (!found) return { ...out, loose: picked.length };

  const { diagram, nodeOf, edgeOf } = found;
  const nodes = new Set<string>();
  const groups = new Set<string>();
  const edges = new Set<number>();
  for (const el of picked) {
    const meta = metaOf(el);
    const node = nodeOf.get(el.id);
    const edge = edgeOf.get(el.id);
    if (node !== undefined) nodes.add(node);
    else if (edge !== undefined) edges.add(edge);
    else if (meta?.k === "group" || meta?.k === "gpill" || meta?.k === "gname") groups.add(meta.gid);
    else if (typeof el.containerId === "string" && selected.has(el.containerId)) continue;
    else out.loose++;
  }
  const label = new Map(diagram.nodes.map((n) => [n.id, n.label]));
  for (const id of nodes) out.nodes.push({ id, label: label.get(id) ?? id });
  for (const i of [...edges].sort((a, b) => a - b)) {
    const e = diagram.edges[i];
    out.edges.push({ at: i + 1, text: `${label.get(e.from) ?? e.from} → ${label.get(e.to) ?? e.to}` });
  }
  if (groups.size) {
    // O código dá aos grupos as próprias chaves, pela ordem: a do desenho não serve para citar.
    const read = parseCode(codeFromScene(elements) ?? "").diagram.groups;
    groupOrder(diagram).forEach((key, i) => {
      if (groups.has(key) && read[i]) out.groups.push({ key: read[i].key, name: read[i].name });
    });
  }
  return out;
};

/** "API, Banco e mais 2 feitos à mão": a seleção para a tela. Vazio: não há nada selecionado. */
export const citedText = (c: Cited): string => {
  const names = [...c.nodes.map((n) => n.label), ...c.groups.map((g) => g.name), ...c.edges.map((e) => e.text)];
  const hand = c.loose ? [`${c.loose} ${c.loose === 1 ? "elemento feito" : "elementos feitos"} à mão`] : [];
  return [...names, ...hand].join(", ");
};
