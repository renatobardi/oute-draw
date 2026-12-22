// Diagrama → elementos do modelo `.draw`, já posicionados. Cada elemento leva em `custom.dsl` o
// que ele representa, para o desenho poder virar código de novo (`decompile.ts`).

import { toSceneElement, toModel } from "../engine/draw.ts";
import { CAPTION, CONNECTOR, INK, MUTED, PAPER, ROLE_COLORS } from "./colors.ts";
import { ensureTeamStyle, withTeamDefaults } from "./team.ts";
import type { SceneElement } from "./decompile.ts";
import { CAPTION_HEIGHT, CAPTION_TEXT, EDGE_TEXT, LABEL_GAP, LINE, NODE_TEXT, PILL_TEXT, TILE, groupPill, layoutDiagram, textWidth, type Box, type Layout } from "./layout.ts";
import type { Diagram, DiagramGroup, DiagramNode, DiagramStyle, Lang, Role } from "./model.ts";
import { lineGeometry, restyle, type EdgeRoute } from "./restyle.ts";

/** O que o diagrama inteiro guarda; vai num elemento só. */
export interface DslDocument {
  lang: Lang;
  style: DiagramStyle;
  /** O código como a pessoa escreveu (comentários e ordem inclusos). */
  source: string;
}

export type DslMeta =
  | { k: "node"; id: string; group: string | null; order: number; declared?: Role; eff: Role; icon?: string; doc?: DslDocument }
  | { k: "nlabel" | "ncaption" | "icon"; id: string }
  | { k: "group"; gid: string; name: string; parent: string | null; order: number; declared?: Role; eff: Role; doc?: DslDocument }
  | { k: "gpill" | "gname"; gid: string }
  | ({ k: "edge"; i: number; from: string; to: string } & Partial<EdgeRoute>)
  | { k: "epill" | "elabel"; edge: string };

export interface ModelFile {
  id: string;
  mimeType: string;
  dataURL: string;
  created: number;
}

export type ModelElement = Record<string, unknown> & { id: string; kind: string };

export interface Compiled {
  elements: ModelElement[];
  files: ModelFile[];
}

/** Fontes do canvas: 6 é Inter e 3 a monoespaçada (ver `engine-assets.mjs`). */
const INTER = 6;
const MONO = 3;

/** Papel em vigor: o do próprio nó ou grupo, senão o do grupo que o contém. */
export const effectiveRole = (d: Diagram, role: Role | undefined, parent: string | null): Role => {
  if (role) return role;
  let key = parent;
  while (key) {
    const g = d.groups.find((x) => x.key === key)!;
    if (g.role) return g.role;
    key = g.parent;
  }
  return "externo";
};

/** Do grupo mais interno para o mais externo. */
const ancestors = (d: Diagram, key: string | null) => {
  const out: string[] = [];
  for (let k = key; k; k = d.groups.find((g) => g.key === k)!.parent) out.push(k);
  return out;
};

/** Aplica o estilo ao que o layout desenhou: o mesmo caminho do painel "Estilo do diagrama". */
const paint = (elements: ModelElement[], style: DiagramStyle): Compiled => {
  const scene = elements.map(toSceneElement) as unknown as SceneElement[];
  const { patches, files } = restyle(scene, style);
  return { elements: scene.map((el) => toModel({ ...el, ...patches.get(el.id) }) as ModelElement), files };
};

export const compileLayout = (d: Diagram, layout: Layout, source: string): Compiled => {
  const elements: ModelElement[] = [];
  let doc: DslDocument | undefined = { lang: d.lang, style: d.style, source };
  // Só o primeiro nó ou grupo leva o documento.
  const takeDoc = () => {
    const out = doc;
    doc = undefined;
    return out;
  };

  const push = (id: string, kind: string, box: Box, meta: DslMeta, extra: Record<string, unknown>) => {
    const el: ModelElement = { id, kind, x: box.x, y: box.y, width: box.width, height: box.height, angle: 0, custom: { dsl: meta }, ...extra };
    elements.push(el);
    return el;
  };

  const shape = (stroke: string, fill: string, radius: number) => ({
    style: { stroke, fill, fillStyle: "solid", strokeWidth: 1, strokeStyle: "solid", roughness: 0, opacity: 100, roundness: { type: 3, value: radius } },
  });

  const text = (value: string, cx: number, cy: number, size: number, color: string, font = INTER) => {
    const width = textWidth(value, size, font === MONO);
    const height = Math.round(size * LINE * 10) / 10;
    return {
      box: { x: cx - width / 2, y: cy - height / 2, width, height },
      extra: {
        style: { stroke: color, fill: "transparent", fillStyle: "solid", strokeWidth: 1, strokeStyle: "solid", roughness: 0, opacity: 100 },
        text: { value, original: value, size, font, align: "center", valign: "middle", lineHeight: LINE, autoResize: true },
      },
    };
  };

  const addText = (id: string, meta: DslMeta, groups: string[], t: ReturnType<typeof text>) => push(id, "text", t.box, meta, { ...t.extra, groups });

  // No canvas só andam juntas as partes de uma mesma coisa (quadrado, ícone e nome; caixa e
  // etiqueta). Se o grupo do código fosse um grupo do canvas, um clique num nó selecionaria o
  // grupo inteiro, e mudar o papel pintaria tudo.
  // Grupos de fora para dentro: os de dentro são pintados por cima.
  const depth = (g: DiagramGroup) => ancestors(d, g.key).length;
  for (const g of [...d.groups].sort((a, b) => depth(a) - depth(b) || a.order - b.order)) {
    const box = layout.groups[g.key];
    const eff = effectiveRole(d, g.role, g.parent);
    const color = ROLE_COLORS[eff].stroke;
    const groups = [`dsl-gg-${g.key}`];
    const meta: DslMeta = { k: "group", gid: g.key, name: g.name, parent: g.parent, order: g.order, declared: g.role, eff, doc: takeDoc() };
    push(`dsl-g-${g.key}`, "rectangle", box, meta, { ...shape(`${color}73`, `${color}12`, 14), role: eff, groups });
    const pill = groupPill(box, g.name);
    push(`dsl-g-${g.key}-pill`, "rectangle", pill, { k: "gpill", gid: g.key }, { ...shape(`${color}73`, PAPER, 10), groups });
    addText(`dsl-g-${g.key}-name`, { k: "gname", gid: g.key }, groups, text(g.name.toUpperCase(), pill.x + pill.width / 2, pill.y + pill.height / 2, PILL_TEXT, color, MONO));
  }

  const tiles = new Map<string, ModelElement>();
  const nodeElement = (n: DiagramNode) => {
    const box = layout.nodes[n.id];
    const eff = effectiveRole(d, n.role, n.group);
    const { stroke, soft } = ROLE_COLORS[eff];
    const groups = [`dsl-ng-${n.id}`];
    const meta: DslMeta = { k: "node", id: n.id, group: n.group, order: n.order, declared: n.role, eff, icon: n.icon, doc: takeDoc() };
    const cx = box.x + box.width / 2;
    const tile = n.icon ? { x: cx - TILE / 2, y: box.y, width: TILE, height: TILE } : box;
    tiles.set(n.id, push(`dsl-n-${n.id}`, "rectangle", tile, meta, { ...shape(`${stroke}40`, soft, 11), role: eff, groups, bound: [] }));
    if (n.icon) {
      // O arquivo e a cor do ícone saem do estilo, no fim.
      push(`dsl-n-${n.id}-icon`, "image", { x: cx - 12, y: box.y + 10, width: 24, height: 24 }, { k: "icon", id: n.id }, {
        groups,
        style: { stroke: "transparent", fill: "transparent", fillStyle: "solid", strokeWidth: 1, strokeStyle: "solid", roughness: 0, opacity: 100 },
        image: { status: "saved", scale: [1, 1] },
      });
    }
    // Na caixa sem ícone, nome e legenda dividem o meio.
    const under = !n.icon && n.caption ? CAPTION_HEIGHT / 2 : 0;
    const labelY = n.icon ? box.y + TILE + LABEL_GAP + (NODE_TEXT * LINE) / 2 : box.y + box.height / 2 - under;
    addText(`dsl-n-${n.id}-label`, { k: "nlabel", id: n.id }, groups, text(n.label, cx, labelY, NODE_TEXT, INK));
    if (n.caption) {
      const captionY = labelY + (NODE_TEXT * LINE) / 2 + CAPTION_HEIGHT / 2;
      addText(`dsl-n-${n.id}-caption`, { k: "ncaption", id: n.id }, groups, text(n.caption, cx, captionY, CAPTION_TEXT, CAPTION));
    }
  };
  for (const n of d.nodes) nodeElement(n);

  d.edges.forEach((e, i) => {
    const { points, label } = layout.edges[i];
    if (points.length < 2) return;
    const id = `dsl-e-${i}`;
    const groups = [`dsl-eg-${i}`];
    const { points: local, ...geometry } = lineGeometry(points);
    // A rota fica guardada em relação ao quadrado de origem, para o conector poder mudar e voltar.
    const from = tiles.get(e.from)! as unknown as Box;
    const to = tiles.get(e.to)! as unknown as Box;
    const rel = (px: number, py: number): [number, number] => [Math.round((px - from.x) * 10) / 10, Math.round((py - from.y) * 10) / 10];
    const route: EdgeRoute = {
      route: points.map(([px, py]) => rel(px, py)),
      rel: rel(to.x, to.y),
      ...(label ? { pill: [...rel(label.x, label.y), label.width, label.height] as EdgeRoute["pill"] } : {}),
    };
    const bind = (node: string) => ({ elementId: `dsl-n-${node}`, focus: 0, gap: 1 });
    push(id, "arrow", geometry, { k: "edge", i, from: e.from, to: e.to, ...route }, {
      groups,
      style: { stroke: CONNECTOR, fill: "transparent", fillStyle: "solid", strokeWidth: 1.25, strokeStyle: e.async ? "dashed" : "solid", roughness: 0, opacity: 100, roundness: null },
      connection: { from: bind(e.from), to: bind(e.to), startHead: null, endHead: "triangle", elbowed: false },
      path: { points: local },
    });
    for (const node of new Set([e.from, e.to])) (tiles.get(node)!.bound as unknown[]).push({ id, type: "arrow" });
    if (e.label && label) {
      push(`${id}-pill`, "rectangle", label, { k: "epill", edge: id }, { ...shape(`${INK}1a`, PAPER, 10), groups });
      addText(`${id}-label`, { k: "elabel", edge: id }, groups, text(e.label, label.x + label.width / 2, label.y + label.height / 2, EDGE_TEXT, MUTED));
    }
  });

  return paint(elements, d.style);
};

export const compileDiagram = async (d: Diagram, source: string): Promise<Compiled> => {
  // O desenho novo e o que a IA gera nascem no estilo do time; o que o código escreve vale mais.
  await ensureTeamStyle();
  const styled = withTeamDefaults(d);
  return compileLayout(styled, await layoutDiagram(styled), source);
};
