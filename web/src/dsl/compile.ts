// Diagrama → elementos do modelo `.draw`, já posicionados. Cada elemento leva em `custom.dsl` o
// que ele representa, para o desenho poder virar código de novo (`decompile.ts`).

import { toSceneElement, toModel } from "../engine/draw.ts";
import { focusOf } from "../engine/nodeBinding.ts";
import { CAPTION, CONNECTOR, INK, MUTED, PAPER, ROLE_COLORS } from "./colors.ts";
import { ensureTeamStyle, withTeamDefaults } from "./team.ts";
import type { SceneElement } from "./decompile.ts";
import { CAPTION_HEIGHT, CAPTION_TEXT, EDGE_TEXT, LABEL_GAP, LINE, NODE_TEXT, PILL_TEXT, TILE, groupPill, layoutDiagram, pillWidth, textWidth, type Box, type Layout } from "./layout.ts";
import { layoutSequence } from "./sequence.ts";
import { CARD_ICON, CARD_PAD, layoutGrid } from "./grid.ts";
import { layoutSwimlane } from "./swimlane.ts";
import { HEAD_OF, HEADER, KEY_TEXT, PAD, ROW, TABLE_ID, fieldText, gapOf, keyText, keyWidth, layoutTable } from "./table.ts";
import { BLOCK_H, BLOCK_WARNING, blockOf, captionSpot, floorCorners, type Point } from "./iso.ts";
import { NOTE_TEXT, TITLE_TEXT, annotate } from "./annotate.ts";
import type { Cardinality, Diagram, DiagramBoard, DiagramField, DiagramGroup, DiagramEdge, DiagramKind, DiagramNode, DiagramStyle, Lang, Problem, Role, Shape } from "./model.ts";
import { lineGeometry, restyle, type EdgeRoute } from "./restyle.ts";

/** O que o diagrama inteiro guarda; vai num elemento só. */
export interface DslDocument {
  lang: Lang;
  style: DiagramStyle;
  /** O código como a pessoa escreveu (comentários e ordem inclusos). */
  source: string;
  /** O modo do diagrama: na sequência (#382) o desenho se lê como participantes e mensagens; na raia (#439), cada grupo é uma faixa; na tabela (#440), cada nó é uma entidade, ou não há nó e o quadro traz as células; na grade (#441), cada nó é um cartão. */
  kind?: DiagramKind;
}

/** `customData.byHand`: o traço e a trama postos à mão que coincidem com o que o repintar daria; sem a nota, seriam trocados. */
export type HandTexture = Partial<Record<"strokeStyle" | "fillStyle", unknown>>;

export type DslMeta =
  // `iso` (#447): o nó é um bloco; `shape` guarda a `forma` do código, que na vista isométrica não muda o desenho.
  | { k: "node"; id: string; group: string | null; order: number; declared?: Role; eff: Role; icon?: string; iso?: 1; shape?: Shape; table?: 1; grid?: [number, number]; at?: [number, number, number]; doc?: DslDocument }
  // Grade (#441). `at` no nó: é um cartão, na coluna e na linha dadas (a partir de 0), com tantas colunas de largura. O quadro
  // guarda os nomes como foram escritos; cada nome é um texto, e cada traço, uma linha.
  | ({ k: "board"; doc?: DslDocument } & DiagramBoard)
  | { k: "bname"; of: "column" | "row" | "axis"; i: number }
  | { k: "brule"; of: "column" | "row"; i: number }
  // Lateral esquerda, lateral direita ou corpo do cilindro de um bloco (#447).
  | { k: "nside"; id: string; part: "left" | "right" | "body" }
  | { k: "nlabel" | "ncaption" | "icon"; id: string }
  | { k: "group"; gid: string; name: string; parent: string | null; order: number; declared?: Role; eff: Role; doc?: DslDocument; lane?: "x" | "y" }
  | { k: "gpill" | "gname"; gid: string }
  | ({ k: "edge"; i: number; from: string; to: string; ends?: DiagramEdge["ends"] } & Partial<EdgeRoute>)
  // Tabela (#440). `table` no nó: é uma entidade; `grid`: é o quadro de uma tabela simples, com quantas colunas e linhas ela
  // tem (sem contar a dos nomes). O campo `i` da entidade `id`, a marca de chave dele, os traços, e a célula (`r` 0 é a dos nomes).
  | ({ k: "nfield"; id: string; i: number } & DiagramField)
  | { k: "nkey"; id: string; i: number }
  | { k: "nrule"; id: string }
  | { k: "cell"; id: string; r: number; c: number }
  | { k: "epill" | "elabel"; edge: string }
  // Sequência (#382): a mensagem `i` (na ordem do código) vai de `from` a `to`, sem prender-se aos quadrados dos
  // participantes; `life` é a linha de vida de um participante.
  | { k: "msg"; i: number; from: string; to: string }
  | { k: "life"; id: string }
  // Anotações (#369): `i` é a posição no código; o alvo da nota é um nó (`node`) ou um grupo (`gid`).
  | { k: "title" }
  | { k: "note"; i: number; node?: string; gid?: string }
  | { k: "ntext" | "nline"; i: number }
  | { k: "mark"; i: number; nodes: string[]; gids: string[] }
  | { k: "mpill" | "mlabel"; i: number };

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
  /** O que o desenho mostra e a pessoa pode não esperar. */
  warnings?: Problem[];
}

/** O elemento do canvas que desenha cada forma de nó. */
const FORMS = { decision: "diamond", terminal: "ellipse" } as const;

/** Quanto a ponta de uma relação sai do nível do trecho dela. */
const LEAN = 0.4;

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

export const compileLayout = (d: Diagram, layout: Layout, source: string, finish = paint): Compiled => {
  const elements: ModelElement[] = [];
  let doc: DslDocument | undefined = { lang: d.lang, style: d.style, source, ...(d.kind ? { kind: d.kind } : {}) };
  // Só o quadro da grade, ou o primeiro nó ou grupo, leva o documento.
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

  // Sequência: as linhas de vida ficam por baixo de tudo.
  for (const [id, life] of Object.entries(layout.lifelines ?? {})) {
    const { points: local, ...geometry } = lineGeometry([[life.x, life.top], [life.x, life.bottom]]);
    push(`dsl-l-${id}`, "line", geometry, { k: "life", id }, {
      groups: [`dsl-lg-${id}`],
      style: { stroke: `${INK}59`, fill: "transparent", fillStyle: "solid", strokeWidth: 1, strokeStyle: "dashed", roughness: 0, opacity: 100, roundness: null },
      path: { points: local },
    });
  }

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
    // Na raia, a faixa diz em que eixo as faixas se empilham: o quadro de uma raia colada num desenho de outro tipo se reconhece sozinho (#589).
    const lane = d.kind === "swimlane" ? (d.style.direction === "down" || d.style.direction === "up" ? "x" : "y") : undefined;
    const meta: DslMeta = { k: "group", gid: g.key, name: g.name, parent: g.parent, order: g.order, declared: g.role, eff, doc: takeDoc(), ...(lane ? { lane } : {}) };
    // Vista isométrica: o grupo é um piso, o retângulo do plano girado, com a etiqueta sobre o canto de cima.
    const corners = layout.iso ? floorCorners(layout.iso, layout.iso.floors[g.key]) : undefined;
    if (corners) {
      const { points: local, ...geometry } = lineGeometry([...corners, corners[0]]);
      push(`dsl-g-${g.key}`, "line", geometry, meta, { style: { ...shape(`${color}73`, `${color}12`, 14).style, roundness: null }, role: eff, groups, path: { points: local } });
    } else push(`dsl-g-${g.key}`, "rectangle", box, meta, { ...shape(`${color}73`, `${color}12`, 14), role: eff, groups });
    const pill = corners ? { x: corners[0][0] - pillWidth(g.name) / 2, y: corners[0][1] - 24, width: pillWidth(g.name), height: 20 } : (layout.pills?.[g.key] ?? groupPill(box, g.name));
    push(`dsl-g-${g.key}-pill`, "rectangle", pill, { k: "gpill", gid: g.key }, { ...shape(`${color}73`, PAPER, 10), groups });
    addText(`dsl-g-${g.key}-name`, { k: "gname", gid: g.key }, groups, text(g.name.toUpperCase(), pill.x + pill.width / 2, pill.y + pill.height / 2, PILL_TEXT, color, MONO));
  }

  const tiles = new Map<string, ModelElement>();
  const nodeElement = (n: DiagramNode) => {
    const box = layout.nodes[n.id];
    const eff = effectiveRole(d, n.role, n.group);
    const { stroke, soft } = ROLE_COLORS[eff];
    const groups = [`dsl-ng-${n.id}`];
    const shaped = n.icon ? undefined : n.shape;
    const meta: DslMeta = { k: "node", id: n.id, group: n.group, order: n.order, declared: n.role, eff, icon: n.icon, doc: takeDoc() };
    const cx = box.x + box.width / 2;
    const tile = n.icon ? { x: cx - TILE / 2, y: box.y, width: TILE, height: TILE } : box;
    // Losango e elipse não têm canto para arredondar.
    const look = shaped ? { style: { ...shape(`${stroke}40`, soft, 0).style, roundness: null } } : shape(`${stroke}40`, soft, 11);
    tiles.set(n.id, push(`dsl-n-${n.id}`, shaped ? FORMS[shaped] : "rectangle", tile, meta, { ...look, role: eff, groups, bound: [] }));
    if (n.icon) {
      // O arquivo e a cor do ícone saem do estilo, no fim.
      // A peça (#451) ocupa o quadrado inteiro, que não se pinta; o ícone, 24 px no meio dele.
      const face = n.icon.startsWith("piece:") ? { x: tile.x, y: tile.y, width: TILE, height: TILE } : { x: cx - 12, y: box.y + 10, width: 24, height: 24 };
      push(`dsl-n-${n.id}-icon`, "image", face, { k: "icon", id: n.id }, {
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
  // Vista isométrica (#447): o bloco é o losango do topo (o quadrado do nó, com o nome por cima) e duas laterais, no
  // mesmo grupo do canvas. Pintado de trás para frente, por `x + y` no plano.
  const blockElement = (n: DiagramNode) => {
    const foot = layout.iso!.feet[n.id];
    const block = blockOf(layout.iso!, foot);
    const eff = effectiveRole(d, n.role, n.group);
    const { stroke, soft } = ROLE_COLORS[eff];
    const groups = [`dsl-ng-${n.id}`];
    const meta: DslMeta = { k: "node", id: n.id, group: n.group, order: n.order, declared: n.role, eff, icon: n.icon, iso: 1, ...(n.shape ? { shape: n.shape } : {}), doc: takeDoc() };
    const look = { ...shape(`${stroke}40`, soft, 0).style, roundness: null };
    const side = (part: "left" | "right" | "body", points: Point[]) => {
      const { points: local, ...geometry } = lineGeometry(points);
      push(`dsl-n-${n.id}-${part}`, "line", geometry, { k: "nside", id: n.id, part }, { style: look, role: eff, groups, path: { points: local } });
    };
    if (block.body) side("body", block.body);
    else {
      side("left", block.left!);
      side("right", block.right!);
    }
    tiles.set(n.id, push(`dsl-n-${n.id}`, foot.cylinder ? "ellipse" : "diamond", block.top, meta, { style: look, role: eff, groups, bound: [] }));
    const [cx, cy] = block.center;
    const withIcon = n.icon && !foot.cylinder;
    if (withIcon) {
      push(`dsl-n-${n.id}-icon`, "image", { x: cx - 12, y: cy - 28, width: 24, height: 24 }, { k: "icon", id: n.id }, {
        groups,
        style: { stroke: "transparent", fill: "transparent", fillStyle: "solid", strokeWidth: 1, strokeStyle: "solid", roughness: 0, opacity: 100 },
        image: { status: "saved", scale: [1, 1] },
      });
    }
    addText(`dsl-n-${n.id}-label`, { k: "nlabel", id: n.id }, groups, text(n.label, cx, withIcon ? cy + 10 : cy, NODE_TEXT, INK));
    if (!n.caption) return;
    // A legenda fica na lateral esquerda, inclinada como a aresta; no cilindro, no meio do corpo.
    const spot = captionSpot(block);
    const at: Point = spot ? spot.center : [cx, cy + BLOCK_H / 2 + 4];
    const t = text(n.caption, at[0], at[1], CAPTION_TEXT, CAPTION);
    push(`dsl-n-${n.id}-caption`, "text", t.box, { k: "ncaption", id: n.id }, { ...t.extra, groups, angle: spot ? Math.round(spot.angle * 1000) / 1000 : 0 });
  };
  /** Um texto que cresce para a direita a partir de `x`, com o meio em `cy`. */
  const sideText = (id: string, meta: DslMeta, groups: string[], value: string, x: number, cy: number, size: number, color: string, font = INTER) => {
    const t = text(value, 0, cy, size, color, font);
    push(id, "text", { ...t.box, x }, meta, { ...t.extra, text: { ...t.extra.text, align: "left" }, groups });
  };
  const rule = (id: string, owner: string | DslMeta, groups: string[], stroke: string, points: Point[]) => {
    const { points: local, ...geometry } = lineGeometry(points);
    push(id, "line", geometry, typeof owner === "string" ? { k: "nrule", id: owner } : owner, {
      groups,
      style: { stroke, fill: "transparent", fillStyle: "solid", strokeWidth: 1, strokeStyle: "solid", roughness: 0, opacity: 100, roundness: null },
      path: { points: local },
    });
  };
  // Tabela (#440): o quadro da entidade, o nome, um traço e um texto por campo, com a marca de chave à esquerda.
  const entityElement = (n: DiagramNode) => {
    const box = layout.nodes[n.id];
    const eff = effectiveRole(d, n.role, null);
    const { stroke, soft, ink } = ROLE_COLORS[eff];
    const groups = [`dsl-ng-${n.id}`];
    const meta: DslMeta = { k: "node", id: n.id, group: null, order: n.order, declared: n.role, eff, table: 1, doc: takeDoc() };
    tiles.set(n.id, push(`dsl-n-${n.id}`, "rectangle", box, meta, { ...shape(`${stroke}40`, soft, 11), role: eff, groups, bound: [] }));
    addText(`dsl-n-${n.id}-label`, { k: "nlabel", id: n.id }, groups, text(n.label, box.x + box.width / 2, box.y + HEADER / 2, NODE_TEXT, INK));
    if (!n.fields?.length) return;
    rule(`dsl-r-${n.id}`, n.id, groups, `${stroke}40`, [[box.x, box.y + HEADER], [box.x + box.width, box.y + HEADER]]);
    const keys = keyWidth(n);
    n.fields.forEach((f, i) => {
      const cy = box.y + HEADER + ROW * (i + 0.5);
      if (f.key || f.ref) sideText(`dsl-k-${n.id}-${i}`, { k: "nkey", id: n.id, i }, groups, keyText(f), box.x + PAD, cy, KEY_TEXT, ink, MONO);
      sideText(`dsl-f-${n.id}-${i}`, { k: "nfield", id: n.id, i, ...f }, groups, fieldText(f), box.x + PAD + keys, cy, NODE_TEXT, INK);
    });
  };
  // Tabela simples (#440): um quadro, os traços e um texto por célula. A célula vazia não tem texto.
  if (d.table && layout.grid) {
    const { box, xs, ys } = layout.grid;
    const { stroke, soft } = ROLE_COLORS.externo;
    const groups = [`dsl-ng-${TABLE_ID}`];
    const id = TABLE_ID;
    push(`dsl-n-${id}`, "rectangle", box, { k: "node", id, group: null, order: 0, eff: "externo", grid: [d.table.columns.length, d.table.rows.length], doc: takeDoc() }, { ...shape(`${stroke}40`, soft, 11), role: "externo", groups, bound: [] });
    xs.slice(1, -1).forEach((x, i) => rule(`dsl-r-c-${i}`, id, groups, `${stroke}40`, [[x, box.y], [x, box.y + box.height]]));
    ys.slice(1, -1).forEach((y, i) => rule(`dsl-r-l-${i}`, id, groups, `${stroke}40`, [[box.x, y], [box.x + box.width, y]]));
    [d.table.columns, ...d.table.rows].forEach((cells, r) =>
      cells.forEach((value, c) => {
        if (!value) return;
        const cy = (ys[r] + ys[r + 1]) / 2;
        const meta: DslMeta = { k: "cell", id, r, c };
        // A primeira coluna é a dos nomes das linhas: à esquerda. As outras, no meio.
        if (c === 0) sideText(`dsl-c-${r}-${c}`, meta, groups, value, xs[c] + PAD, cy, NODE_TEXT, INK);
        else addText(`dsl-c-${r}-${c}`, meta, groups, text(value, (xs[c] + xs[c + 1]) / 2, cy, NODE_TEXT, INK));
      }),
    );
  }
  // Grade (#441): o quadro sem fundo (um clique numa célula vazia não o pega), os traços e os nomes, e os cartões por cima.
  if (d.board && layout.board) {
    const { box, xs, ys, names } = layout.board;
    const line = `${ROLE_COLORS.externo.stroke}73`;
    const groups = ["dsl-bg"];
    push("dsl-b", "rectangle", box, { k: "board", ...d.board, doc: takeDoc() }, { ...shape(line, "transparent", 11), groups });
    xs.slice(1, -1).forEach((x, i) => rule(`dsl-b-c-${i}`, { k: "brule", of: "column", i }, groups, line, [[x, box.y], [x, box.y + box.height]]));
    ys.slice(1, -1).forEach((y, i) => rule(`dsl-b-l-${i}`, { k: "brule", of: "row", i }, groups, line, [[box.x, y], [box.x + box.width, y]]));
    for (const { of, i, value, cx, cy } of names) {
      const t = text(value, cx, cy, NODE_TEXT, INK);
      // O eixo vertical é girado e se lê de baixo para cima.
      push(`dsl-b-${of}-${i}`, "text", t.box, { k: "bname", of, i }, { ...t.extra, groups, ...(of === "axis" && i === 1 ? { angle: 1.5 * Math.PI } : {}) });
    }
  }
  // O cartão ocupa a largura das colunas dele. O ícone fica dentro, à esquerda, e o nome e a legenda, no meio.
  const cardElement = (n: DiagramNode) => {
    const box = layout.nodes[n.id];
    const eff = effectiveRole(d, n.role, null);
    const { stroke, soft } = ROLE_COLORS[eff];
    const groups = [`dsl-ng-${n.id}`];
    const shaped = n.icon ? undefined : n.shape;
    const { column, row, span } = n.cell!;
    const meta: DslMeta = { k: "node", id: n.id, group: null, order: n.order, declared: n.role, eff, icon: n.icon, at: [column, row, span] };
    const look = shaped ? { style: { ...shape(`${stroke}40`, soft, 0).style, roundness: null } } : shape(`${stroke}40`, soft, 11);
    push(`dsl-n-${n.id}`, shaped ? FORMS[shaped] : "rectangle", box, meta, { ...look, role: eff, groups, bound: [] });
    const cy = box.y + box.height / 2;
    if (n.icon) {
      const side = CARD_ICON(n.icon);
      push(`dsl-n-${n.id}-icon`, "image", { x: box.x + CARD_PAD, y: cy - side / 2, width: side, height: side }, { k: "icon", id: n.id }, {
        groups,
        style: { stroke: "transparent", fill: "transparent", fillStyle: "solid", strokeWidth: 1, strokeStyle: "solid", roughness: 0, opacity: 100 },
        image: { status: "saved", scale: [1, 1] },
      });
    }
    const cx = box.x + box.width / 2;
    const labelY = cy - (n.caption ? CAPTION_HEIGHT / 2 : 0);
    addText(`dsl-n-${n.id}-label`, { k: "nlabel", id: n.id }, groups, text(n.label, cx, labelY, NODE_TEXT, INK));
    if (n.caption) addText(`dsl-n-${n.id}-caption`, { k: "ncaption", id: n.id }, groups, text(n.caption, cx, labelY + (NODE_TEXT * LINE) / 2 + CAPTION_HEIGHT / 2, CAPTION_TEXT, CAPTION));
  };
  if (d.kind === "table") d.nodes.forEach(entityElement);
  else if (d.board) d.nodes.forEach(cardElement);
  else if (layout.iso) {
    // Mais perto da tela por último: `x + y` do centro da pegada, no plano.
    const behind = (n: DiagramNode) => layout.iso!.feet[n.id].x + layout.iso!.feet[n.id].y + layout.iso!.feet[n.id].side;
    for (const n of [...d.nodes].sort((a, b) => behind(a) - behind(b) || a.order - b.order)) blockElement(n);
  } else for (const n of d.nodes) nodeElement(n);

  d.edges.forEach((e, i) => {
    const { label } = layout.edges[i];
    // Tabela (#440): as pontas saem do nível por menos de meio pixel. Numa linha bem deitada, fora do centro da entidade, a
    // biblioteca erra o canto em que ela mira ao soltar um arrasto, e a ponta pula para o meio do lado.
    const points = d.kind === "table" ? layout.edges[i].points.map(([x, y], k, all): [number, number] => [x, k === 0 ? y - LEAN : k === all.length - 1 ? y + LEAN : y]) : layout.edges[i].points;
    if (points.length < 2) return;
    const id = `dsl-e-${i}`;
    const groups = [`dsl-eg-${i}`];
    const { points: local, ...geometry } = lineGeometry(points);
    if (d.kind === "sequence") {
      // A mensagem fica na linha de vida, não presa ao quadrado do participante: quem diz de onde a onde é o código.
      push(id, "arrow", geometry, { k: "msg", i, from: e.from, to: e.to }, {
        groups,
        style: { stroke: CONNECTOR, fill: "transparent", fillStyle: "solid", strokeWidth: 1.25, strokeStyle: e.async ? "dashed" : "solid", roughness: 0, opacity: 100, roundness: null },
        connection: { startHead: null, endHead: "triangle", elbowed: false },
        path: { points: local },
      });
      if (e.label && label) {
        push(`${id}-pill`, "rectangle", label, { k: "epill", edge: id }, { ...shape(`${INK}1a`, PAPER, 10), groups });
        addText(`${id}-label`, { k: "elabel", edge: id }, groups, text(e.label, label.x + label.width / 2, label.y + label.height / 2, EDGE_TEXT, MUTED));
      }
      return;
    }
    // A rota fica guardada em relação ao quadrado de origem, para o conector poder mudar e voltar.
    const from = tiles.get(e.from)! as unknown as Box;
    const to = tiles.get(e.to)! as unknown as Box;
    const rel = (px: number, py: number): [number, number] => [Math.round((px - from.x) * 10) / 10, Math.round((py - from.y) * 10) / 10];
    // Na vista isométrica a linha não é refeita pelo conector (as paradas do plano projetadas valem): sem rota guardada.
    const route: Partial<EdgeRoute> = layout.iso
      ? {}
      : {
          route: points.map(([px, py]) => rel(px, py)),
          rel: rel(to.x, to.y),
          ...(label ? { pill: [...rel(label.x, label.y), label.width, label.height] as EdgeRoute["pill"] } : {}),
        };
    const bind = (node: string, end?: Cardinality) => ({ elementId: `dsl-n-${node}`, focus: 0, gap: gapOf(end) });
    // Na tabela cada relação tem a altura dela no lado da entidade, e fica nela quando a entidade anda.
    const aim = (box: Box, near: Point, tip: Point) => (d.kind === "table" ? { focus: focusOf(box, near, tip) } : {});
    const last = points.length - 1;
    const head = (end: Cardinality | undefined) => (end ? HEAD_OF[end] : null);
    push(id, "arrow", geometry, { k: "edge", i, from: e.from, to: e.to, ...(e.ends ? { ends: e.ends } : {}), ...route }, {
      groups,
      style: { stroke: CONNECTOR, fill: "transparent", fillStyle: "solid", strokeWidth: 1.25, strokeStyle: e.async ? "dashed" : "solid", roughness: 0, opacity: 100, roundness: null },
      connection: { from: { ...bind(e.from, e.ends?.from), ...aim(from, points[1], points[0]) }, to: { ...bind(e.to, e.ends?.to), ...aim(to, points[last - 1], points[last]) }, startHead: head(e.ends?.from), endHead: d.kind === "table" ? head(e.ends?.to) : "triangle", elbowed: false },
      path: { points: local },
    });
    for (const node of new Set([e.from, e.to])) (tiles.get(node)!.bound as unknown[]).push({ id, type: "arrow" });
    if (e.label && label) {
      push(`${id}-pill`, "rectangle", label, { k: "epill", edge: id }, { ...shape(`${INK}1a`, PAPER, 10), groups });
      addText(`${id}-label`, { k: "elabel", edge: id }, groups, text(e.label, label.x + label.width / 2, label.y + label.height / 2, EDGE_TEXT, MUTED));
    }
  });

  // Muito bloco pesa e fica difícil de ler (#447).
  const heavy: Problem[] = layout.iso && d.nodes.length > BLOCK_WARNING ? [{ line: 1, column: 1, message: `A vista isométrica tem ${d.nodes.length} blocos: acima de ${BLOCK_WARNING} fica pesada e difícil de ler. Use a vista plana ou divida o diagrama.` }] : [];
  if (!d.title && !d.notes?.length && !d.highlights?.length) return { ...finish(elements, d.style), ...(heavy.length ? { warnings: heavy } : {}) };
  // Por cima do diagrama, em volta do que o layout fez.
  const notes = annotate(d, layout);
  const { stroke: ring, ink } = ROLE_COLORS.destaque;
  const { stroke: border, soft: sticky } = ROLE_COLORS.mensageria;
  const plain = (stroke: string) => ({ stroke, fill: "transparent", fillStyle: "solid", strokeWidth: 1, strokeStyle: "solid", roughness: 0, opacity: 100 });
  const leftText = (value: string, box: Box, size: number, color: string) => ({
    box,
    extra: { style: plain(color), text: { value, original: value, size, font: INTER, align: "left", valign: "top", lineHeight: LINE, autoResize: true } },
  });
  notes.marks.forEach(({ box, pill }, i) => {
    const h = d.highlights![i];
    const groups = [`dsl-mg-${i}`];
    push(`dsl-m-${i}`, "rectangle", box, { k: "mark", i, nodes: h.nodes, gids: h.groups }, { style: { ...shape(ring, "transparent", 14).style, strokeWidth: 2, strokeStyle: "dashed" }, groups });
    if (!h.label || !pill) return;
    push(`dsl-m-${i}-pill`, "rectangle", pill, { k: "mpill", i }, { ...shape(ring, PAPER, 10), groups });
    addText(`dsl-m-${i}-label`, { k: "mlabel", i }, groups, text(h.label, pill.x + pill.width / 2, pill.y + pill.height / 2, PILL_TEXT, ink, MONO));
  });
  notes.notes.forEach(({ box, lines, leader }, i) => {
    const n = d.notes![i];
    const groups = [`dsl-tg-${i}`];
    if (leader) {
      const { points: local, ...geometry } = lineGeometry(leader);
      push(`dsl-t-${i}-line`, "line", geometry, { k: "nline", i }, { groups, style: { ...plain(border), strokeStyle: "dotted", roundness: null }, path: { points: local } });
    }
    const target = n.node !== undefined ? { node: n.node } : n.group !== undefined ? { gid: n.group } : {};
    push(`dsl-t-${i}`, "rectangle", box, { k: "note", i, ...target }, { ...shape(`${border}73`, sticky, 6), groups });
    const pad = (box.width - Math.max(...lines.map((l) => textWidth(l, NOTE_TEXT)))) / 2;
    addText(`dsl-t-${i}-text`, { k: "ntext", i }, groups, leftText(lines.join("\n"), { x: box.x + pad, y: box.y + pad, width: box.width - 2 * pad, height: box.height - 2 * pad }, NOTE_TEXT, INK));
  });
  if (d.title && notes.title) addText("dsl-title", { k: "title" }, [], leftText(d.title, notes.title, TITLE_TEXT, INK));
  return { ...finish(elements, d.style), warnings: [...heavy, ...notes.warnings] };
};

/** As posições do diagrama, com o layout do modo dele. */
export const layoutFor = async (d: Diagram): Promise<Layout> => (d.kind === "sequence" ? layoutSequence(d) : d.kind === "swimlane" ? layoutSwimlane(d) : d.kind === "table" ? layoutTable(d) : d.kind === "grid" ? layoutGrid(d) : layoutDiagram(d));

export const compileDiagram = async (d: Diagram, source: string): Promise<Compiled> => {
  // O desenho novo e o que a IA gera nascem no estilo do time; o que o código escreve vale mais.
  await ensureTeamStyle();
  const styled = withTeamDefaults(d);
  return compileLayout(styled, await layoutFor(styled), source);
};
