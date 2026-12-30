// Elementos do canvas → arquivo `.drawio` (XML sem compactar, que o draw.io abre). O que veio de
// um arquivo do draw.io e não foi mexido sai como entrou.

import type { Cell, Point } from "./drawio-read.ts";
import {
  absolutePoints,
  htmlLabel,
  metaOf,
  parseStyle,
  printStyle,
  same,
  type Ancestor,
  type Meta,
  type SceneElement,
  type SceneFile,
} from "./drawio-scene.ts";
import { escapeXml } from "./xml.ts";

type Style = Map<string, string | null>;

interface Out {
  id: string;
  parent: string;
  value: string;
  style: string;
  vertex?: boolean;
  edge?: boolean;
  source?: string;
  target?: string;
  attrs?: Record<string, string>;
  collapsed?: boolean;
  geometry?: { x?: number; y?: number; width?: number; height?: number; relative?: boolean; offset?: Point; sourcePoint?: Point; targetPoint?: Point; points?: Point[] };
}

const round = (v: number) => Math.round(v * 10_000) / 10_000;
const colorOut = (c: string) => (c === "transparent" || !c ? "none" : c);

const HEADS: Record<string, string> = { triangle: "block", arrow: "open", circle: "oval", dot: "oval", diamond: "diamond", bar: "dash", crowfoot_one: "ERone", crowfoot_many: "ERmany", crowfoot_one_or_many: "ERoneToMany" };

const headStyle = (style: Style, end: "start" | "end", head: string | null | undefined) => {
  if (!head) {
    style.set(`${end}Arrow`, "none");
    style.delete(`${end}Fill`);
    return;
  }
  style.set(`${end}Arrow`, HEADS[head.replace(/_outline$/, "")] ?? "open");
  style.set(`${end}Fill`, head.endsWith("_outline") ? "0" : "1");
};

/** Sem mudança, o estilo sai como veio: há chave repetida que o par `chave=valor` não guarda. */
const keptStyle = (cell: Cell | undefined, style: Style) => {
  const printed = printStyle(style);
  return cell && printed === printStyle(parseStyle(cell.style)) ? cell.style : printed;
};

/** Grava no estilo só o que mudou desde a importação (ou tudo, num elemento novo). */
const restyle = (style: Style, el: SceneElement, meta: Meta | undefined, filled: boolean) => {
  const s = meta?.snap;
  if (!s || s.stroke !== el.strokeColor) style.set("strokeColor", colorOut(el.strokeColor));
  if (filled && (!s || s.fill !== el.backgroundColor)) style.set("fillColor", colorOut(el.backgroundColor));
  if (!s || !same(s.strokeWidth, el.strokeWidth)) style.set("strokeWidth", String(round(el.strokeWidth)));
  if (!s || s.strokeStyle !== el.strokeStyle) {
    if (el.strokeStyle === "solid") {
      style.delete("dashed");
      style.delete("dashPattern");
    } else {
      style.set("dashed", "1");
      if (el.strokeStyle === "dotted") style.set("dashPattern", "1 4");
      else style.delete("dashPattern");
    }
  }
  if (s ? !same(s.opacity, el.opacity) : el.opacity !== 100) style.set("opacity", String(round(el.opacity)));
  if (s ? !same(s.angle, el.angle) : el.angle) style.set("rotation", String(round((el.angle * 180) / Math.PI)));
};

const textOf = (el: SceneElement | undefined) => (el ? (el.originalText ?? el.text ?? "") : "");

/** Entrelinha do texto. Vai para o HTML do valor: o que não é um número razoável vira a do canvas. */
const lineHeightOf = (el: SceneElement) => (typeof el.lineHeight === "number" && el.lineHeight > 0 && el.lineHeight < 10 ? round(el.lineHeight) : 1.25);

const textStyle = (style: Style, text: SceneElement) => {
  style.set("fontSize", String(round(text.fontSize ?? 16)));
  style.set("fontColor", colorOut(text.strokeColor));
  style.set("align", text.textAlign ?? "center");
  if (text.fontFamily === 3 || text.fontFamily === 8) style.set("fontFamily", "Courier New");
};

/**
 * O texto solto, na caixa que o canvas mediu: uma linha que o canvas não quebra sai no meio dela. Com mais linhas, o
 * draw.io pode desenhar menos (o Enter do fim, a quebra dele): aí a primeira fica presa no alto. No alto ele desce o
 * texto 7 px (`spacing` 2 mais `baseSpacingTop` 5), que o `spacingTop` tira; as margens de um arquivo saem junto.
 */
const looseText = (style: Style, el: SceneElement) => {
  // Texto que o canvas não quebra também não quebra no draw.io: a fonte dele pode passar da caixa estimada.
  if (el.autoResize === false) style.set("whiteSpace", "wrap");
  else style.delete("whiteSpace");
  for (const key of ["spacing", "spacingTop", "spacingBottom", "spacingLeft", "spacingRight"]) style.delete(key);
  const several = el.autoResize === false || textOf(el).includes("\n");
  style.set("html", "1").set("strokeColor", "none").set("fillColor", "none").set("verticalAlign", several ? "top" : "middle");
  if (several) style.set("spacingTop", "-7");
  textStyle(style, el);
};

/**
 * As linhas presas no alto levam a entrelinha do editor (a do draw.io é 1,2), para as de baixo não subirem. O valor de um
 * arquivo que já a trazia fica com a de agora, num `<div>` só.
 */
const withLineHeight = (html: string, el: SceneElement) => `<div style="line-height:${lineHeightOf(el)}">${html.replace(/^<div style="line-height:[0-9.]+">([\s\S]*)<\/div>$/, "$1")}</div>`;

export interface DrawioSource {
  elements: readonly SceneElement[];
  files?: Record<string, SceneFile | undefined>;
  title: string;
}

export const writeDrawio = ({ elements, files = {}, title }: DrawioSource): string => {
  const live = elements.filter((el) => !el.isDeleted);
  const byId = new Map(live.map((el) => [el.id, el]));
  const taken = new Set(["0", "1"]);
  let next = 0;
  const fresh = () => {
    let id = "";
    do id = `oute-${++next}`;
    while (taken.has(id));
    return id;
  };
  const claim = (wanted: string | undefined) => {
    const id = wanted && !taken.has(wanted) ? wanted : fresh();
    taken.add(id);
    return id;
  };

  // As partes de apoio (nome em texto solto, contorno) acompanham a célula principal.
  const mains = new Map<string, SceneElement>();
  const labels = new Map<string, SceneElement>();
  const decos = new Map<string, SceneElement[]>();
  const ids = new Map<string, string>();
  // Cópias coladas repetem o id do arquivo: só a primeira fica com ele.
  const copies = new Set<string>();
  for (const el of live) {
    const meta = metaOf(el);
    if (meta?.part !== "main") continue;
    if (mains.has(meta.id)) copies.add(el.id);
    else mains.set(meta.id, el);
  }
  for (const el of live) {
    const meta = metaOf(el);
    if (!meta || !mains.has(meta.id)) continue;
    if (meta.part === "label") labels.set(meta.id, el);
    if (meta.part === "deco") decos.set(meta.id, [...(decos.get(meta.id) ?? []), el]);
  }
  const bound = new Map<string, SceneElement>();
  for (const el of live) if (el.type === "text" && el.containerId && byId.has(el.containerId)) bound.set(el.containerId, el);
  const isPart = (el: SceneElement) => {
    const meta = metaOf(el);
    if (meta && meta.part !== "main" && mains.has(meta.id)) return true;
    return el.type === "text" && !!el.containerId && byId.has(el.containerId);
  };
  for (const el of live) {
    if (isPart(el)) continue;
    const meta = metaOf(el);
    ids.set(el.id, claim(meta?.part === "main" && !copies.has(el.id) ? meta.id : undefined));
  }

  // Camadas e grupos do arquivo, e os grupos feitos aqui.
  const ancestors = new Map<string, Ancestor>();
  const members = new Map<string, SceneElement[]>();
  for (const el of mains.values()) {
    for (const a of metaOf(el)!.ancestors ?? []) {
      ancestors.set(a.id, a);
      members.set(a.id, [...(members.get(a.id) ?? []), el]);
    }
  }

  const moved = (el: SceneElement) => {
    const s = metaOf(el)?.snap;
    return !s || !same(s.x, el.x) || !same(s.y, el.y) || !same(s.width, el.width) || !same(s.height, el.height);
  };

  const cells: Out[] = [];
  const origins = new Map<string, Point>([["1", [0, 0]]]);
  const emitted = new Set<string>(["0"]);

  const emitAncestor = (id: string): Point => {
    if (emitted.has(id)) return origins.get(id) ?? [0, 0];
    const a = ancestors.get(id);
    if (!a) return [0, 0];
    emitted.add(id);
    taken.add(id);
    if (a.kind === "layer") {
      origins.set(id, [0, 0]);
      cells.push({ id, parent: "0", value: a.value, style: a.style, attrs: a.attrs });
      return [0, 0];
    }
    const container = ancestors.has(a.parent) ? undefined : mains.get(a.parent);
    const parent = ancestors.has(a.parent) ? a.parent : container ? ids.get(container.id)! : "1";
    const base = container ? position(container) : emitAncestor(parent);
    const inside = members.get(id) ?? [];
    let box = { x: a.x, y: a.y, width: a.width, height: a.height };
    if (inside.some(moved)) {
      const xs = inside.flatMap((e) => (e.points ? absolutePoints(e).map((p) => p[0]) : [e.x, e.x + e.width]));
      const ys = inside.flatMap((e) => (e.points ? absolutePoints(e).map((p) => p[1]) : [e.y, e.y + e.height]));
      const [x, y] = [Math.min(...xs), Math.min(...ys)];
      box = { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
    }
    origins.set(id, [box.x, box.y]);
    cells.push({
      id,
      parent,
      value: a.value,
      style: a.style,
      vertex: true,
      collapsed: a.collapsed,
      attrs: a.attrs,
      geometry: { x: round(box.x - base[0]), y: round(box.y - base[1]), width: round(box.width), height: round(box.height) },
    });
    return [box.x, box.y];
  };

  const parentOf = (meta: Meta | undefined): { id: string; origin: Point } => {
    const wanted = meta?.cell?.parent;
    if (wanted) {
      if (ancestors.has(wanted)) return { id: wanted, origin: emitAncestor(wanted) };
      const container = mains.get(wanted);
      if (container) return { id: ids.get(container.id)!, origin: position(container) };
    }
    return { id: "1", origin: [0, 0] };
  };

  /**
   * Texto solto de um arquivo que mudou de texto ou de tamanho aqui. A caixa do arquivo não é a medida do texto, que pode
   * passar dela: acertá-la pela diferença dá altura negativa. Ele sai como um texto novo, na caixa que o canvas mediu.
   */
  const redone = (el: SceneElement) => {
    const meta = metaOf(el);
    if (el.type !== "text" || meta?.part !== "main" || !meta.cell || copies.has(el.id)) return false;
    const s = meta.snap;
    return !s || meta.text !== textOf(el) || !same(s.width, el.width) || !same(s.height, el.height);
  };

  /** Onde a célula de um vértice fica: a posição do arquivo, deslocada do que o elemento andou. */
  const position = (el: SceneElement): Point => {
    const meta = metaOf(el);
    // A cópia traz o `customData` do original: ela está onde o canvas a mostra, e não onde o arquivo tinha o outro.
    if (!meta?.at || !meta.snap || copies.has(el.id) || redone(el)) return [el.x, el.y];
    return [meta.at[0] + el.x - meta.snap.x, meta.at[1] + el.y - meta.snap.y];
  };

  const groupsMade = new Map<string, Point | null>();
  const groupParent = (el: SceneElement): { id: string; origin: Point } => {
    // Grupos desenhados aqui (os do arquivo têm célula própria e os de apoio não contam).
    const own = el.groupIds.filter((g) => !g.startsWith("dio-"));
    let parent = { id: "1", origin: [0, 0] as Point };
    for (const group of own.reverse()) {
      const id = `g-${group}`;
      // Cada grupo é medido uma vez, na primeira parte dele que sai.
      const known = groupsMade.get(id);
      if (known !== undefined) {
        if (known) parent = { id, origin: known };
        continue;
      }
      const inside = live.filter((e) => e.groupIds.includes(group) && !isPart(e));
      groupsMade.set(id, null);
      if (inside.length < 2) continue;
      const xs = inside.flatMap((e) => [e.x, e.x + e.width]);
      const ys = inside.flatMap((e) => [e.y, e.y + e.height]);
      const [x, y] = [Math.min(...xs), Math.min(...ys)];
      groupsMade.set(id, [x, y]);
      taken.add(id);
      cells.push({ id, parent: parent.id, value: "", style: "group", vertex: true, geometry: { x: round(x - parent.origin[0]), y: round(y - parent.origin[1]), width: round(Math.max(...xs) - x), height: round(Math.max(...ys) - y) } });
      parent = { id, origin: [x, y] };
    }
    return parent;
  };

  const vertex = (el: SceneElement) => {
    const meta = metaOf(el)?.part === "main" && !copies.has(el.id) ? metaOf(el) : undefined;
    const cell = meta?.cell;
    const parent = cell ? parentOf(meta) : groupParent(el);
    const label = cell ? labels.get(cell.id) : undefined;
    const deco = cell ? decos.get(cell.id)?.[0] : undefined;
    const text = el.type === "text" ? el : (bound.get(el.id) ?? label);
    const style: Style = parseStyle(cell?.style ?? "");
    let value = text ? textOf(text) : "";
    const loose = el.type === "text" && (!cell || redone(el));
    const wasHtml = style.get("html") === "1";

    if (!cell) {
      if (el.type === "ellipse") style.set("ellipse", null);
      if (el.type === "diamond") style.set("rhombus", null);
      if (el.type === "text") style.set("text", null);
      if (el.type === "rectangle") style.set("rounded", el.roundness ? "1" : "0");
      if (el.type === "frame") style.set("container", "1").set("verticalAlign", "top").set("fillColor", "none");
      if (el.type !== "text") style.set("whiteSpace", "wrap").set("html", "1");
      if (el.type === "text") {
        looseText(style, el);
        if (el.angle) style.set("rotation", String(round((el.angle * 180) / Math.PI)));
      } else if (el.type === "image") {
        const file = el.fileId ? files[el.fileId] : undefined;
        style.clear();
        style.set("shape", "image").set("verticalLabelPosition", "bottom").set("verticalAlign", "top");
        if (file) style.set("image", file.dataURL.replace(";base64,", ","));
      } else {
        restyle(style, el, undefined, el.type !== "frame");
        if (text) textStyle(style, text);
      }
      if (el.type === "frame") value = String(el.name ?? "");
    } else if (el.type !== "text" && el.type !== "image") {
      // A caixa de apoio é invisível: cores e traço são os do contorno desenhado por cima.
      const invisible = !!deco && el.strokeColor === meta!.snap!.stroke && el.strokeColor === "transparent";
      const source = invisible ? deco! : el;
      const sourceMeta = invisible ? metaOf(deco!) : meta;
      if (!(style.has("swimlane") && !invisible)) restyle(style, source, sourceMeta, true);
      else restyle(style, el, meta, false);
    } else {
      if (loose) looseText(style, el);
      if (meta!.snap && !same(meta!.snap.angle, el.angle)) style.set("rotation", String(round((el.angle * 180) / Math.PI)));
    }

    // Nome sem mudança volta como estava, com a formatação HTML; o que só aqui passou a ser HTML é escrito de novo.
    if (cell && meta!.text === textOf(text) && (wasHtml || style.get("html") !== "1")) value = cell.value;
    else if (el.type !== "frame" && style.get("html") === "1") value = htmlLabel(value);
    if (loose && style.has("spacingTop")) value = withLineHeight(value, el);

    const snap = meta?.snap;
    const [x, y] = position(el);
    // O texto solto é a caixa que o canvas mediu, ou a célula do arquivo, intacta. As outras células guardam o tamanho
    // delas, mais o que o elemento cresceu.
    const size = cell && snap && !loose ? { width: cell.width + el.width - snap.width, height: el.type === "text" ? cell.height : cell.height + el.height - snap.height } : el;
    let geometry: Out["geometry"] = { x: round(x - parent.origin[0]), y: round(y - parent.origin[1]), width: round(size.width), height: round(size.height) };
    const holder = cell ? mains.get(cell.parent) : undefined;
    if (cell?.relative && holder && !loose && !moved(el) && !moved(holder) && !redone(holder)) {
      geometry = { x: cell.x, y: cell.y, width: cell.width, height: cell.height, relative: true, offset: cell.offset };
    }
    cells.push({
      id: ids.get(el.id)!,
      parent: parent.id,
      value,
      style: keptStyle(cell, style),
      vertex: true,
      collapsed: cell?.collapsed,
      attrs: cell ? cell.attrs : el.link ? { link: String(el.link) } : {},
      geometry,
    });
  };

  const edge = (el: SceneElement) => {
    const meta = metaOf(el)?.part === "main" && !copies.has(el.id) ? metaOf(el) : undefined;
    const cell = meta?.cell;
    const snap = meta?.snap;
    const parent = cell ? parentOf(meta) : groupParent(el);
    const points = absolutePoints(el);
    const text = bound.get(el.id);
    const style: Style = parseStyle(cell?.style ?? "");
    if (!cell) {
      style.set("rounded", el.type === "freedraw" ? "1" : "0").set("html", "1");
      if (el.type === "freedraw") style.set("curved", "1");
    }
    restyle(style, el, meta, false);
    if (!snap || snap.startHead !== (el.startArrowhead ?? null)) headStyle(style, "start", el.startArrowhead);
    if (!snap || snap.endHead !== (el.endArrowhead ?? null)) headStyle(style, "end", el.endArrowhead);
    if (!cell && text) textStyle(style, text);

    const end = (binding: { elementId: string } | null | undefined, before: string | undefined, raw: string | undefined) => {
      if (binding && ids.has(binding.elementId)) return ids.get(binding.elementId);
      // Forma que o canvas não prende (linha): a ligação do arquivo vale enquanto a seta não mudar.
      return cell && !binding && !before && raw && mains.has(raw) ? ids.get(mains.get(raw)!.id) : undefined;
    };
    const source = end(el.startBinding, snap?.from, cell?.source);
    const target = end(el.endBinding, snap?.to, cell?.target);

    const kept = !!cell && !!snap?.points && snap.points.length === points.length && points.every((p, i) => same(p[0], snap.points![i][0]) && same(p[1], snap.points![i][1]));
    const local = (p: Point): Point => [round(p[0] - parent.origin[0]), round(p[1] - parent.origin[1])];
    const geometry: Out["geometry"] = kept
      ? { relative: cell.relative, x: cell.x || undefined, y: cell.y || undefined, width: cell.width || undefined, height: cell.height || undefined, offset: cell.offset, sourcePoint: cell.sourcePoint, targetPoint: cell.targetPoint, points: cell.points }
      : {
          relative: true,
          sourcePoint: source ? undefined : local(points[0]),
          targetPoint: target ? undefined : local(points[points.length - 1]),
          points: points.slice(1, -1).map(local),
        };
    if (!kept && cell) {
      // O ponto fixo de saída e de entrada era do traçado antigo.
      for (const key of ["exitX", "exitY", "exitDx", "exitDy", "entryX", "entryY", "entryDx", "entryDy"]) style.delete(key);
    }

    const unchanged = !!cell && meta!.text === textOf(text);
    const id = ids.get(el.id)!;
    cells.push({
      id,
      parent: parent.id,
      value: unchanged ? cell.value : style.get("html") === "1" ? htmlLabel(textOf(text)) : textOf(text),
      style: keptStyle(cell, style),
      edge: true,
      source,
      target,
      attrs: cell?.attrs ?? {},
      geometry,
    });
    if (!unchanged) return;
    for (const label of meta!.labels ?? []) cells.push(labelCell(label, claim(label.id), id));
  };

  const labelCell = (cell: Cell, id: string, parent: string): Out => ({
    id,
    parent,
    value: cell.value,
    style: cell.style,
    vertex: true,
    attrs: cell.attrs,
    geometry: { x: cell.x, y: cell.y, width: cell.width, height: cell.height, relative: cell.relative, offset: cell.offset },
  });

  /** Contorno fechado desenhado à mão: forma poligonal, para o preenchimento vir junto. */
  const polygon = (el: SceneElement) => {
    const points = el.points!;
    const xs = points.map((p) => p[0]);
    const ys = points.map((p) => p[1]);
    const [x0, y0, w, h] = [Math.min(...xs), Math.min(...ys), Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)];
    if (!w || !h) return edge(el);
    const style: Style = new Map([["shape", "mxgraph.basic.polygon"], ["html", "1"]]);
    style.set("polyCoords", JSON.stringify(points.slice(0, -1).map((p) => [round((p[0] - x0) / w), round((p[1] - y0) / h)]))).set("polyline", "0");
    restyle(style, el, undefined, true);
    const parent = groupParent(el);
    cells.push({ id: ids.get(el.id)!, parent: parent.id, value: "", style: printStyle(style), vertex: true, geometry: { x: round(el.x + x0 - parent.origin[0]), y: round(el.y + y0 - parent.origin[1]), width: round(w), height: round(h) } });
  };

  for (const el of live) {
    if (isPart(el)) continue;
    const imported = metaOf(el)?.part === "main" && !copies.has(el.id);
    const closed = el.type === "line" && el.points && el.points.length > 3 && same(el.points[0][0], el.points[el.points.length - 1][0]) && same(el.points[0][1], el.points[el.points.length - 1][1]);
    if (closed && !imported) polygon(el);
    else if (el.points) edge(el);
    else vertex(el);
  }

  const pointXml = (p: Point | undefined, as: string) => (p ? `<mxPoint x="${p[0]}" y="${p[1]}" as="${as}"/>` : "");
  const geometryXml = (g: NonNullable<Out["geometry"]>) => {
    const attrs = (["x", "y", "width", "height"] as const).map((k) => (g[k] === undefined ? "" : ` ${k}="${g[k]}"`)).join("");
    const inner =
      pointXml(g.sourcePoint, "sourcePoint") +
      pointXml(g.targetPoint, "targetPoint") +
      pointXml(g.offset, "offset") +
      (g.points?.length ? `<Array as="points">${g.points.map((p) => `<mxPoint x="${p[0]}" y="${p[1]}"/>`).join("")}</Array>` : "");
    const head = `<mxGeometry${attrs}${g.relative ? ' relative="1"' : ""} as="geometry"`;
    return inner ? `${head}>${inner}</mxGeometry>` : `${head}/>`;
  };
  const attr = (name: string, value: string | undefined) => (value === undefined ? "" : ` ${name}="${escapeXml(value)}"`);
  const cellXml = (c: Out) => {
    const custom = Object.entries(c.attrs ?? {}).filter(([k]) => /^[A-Za-z_][\w.-]*$/.test(k));
    const wrapped = custom.length > 0;
    const head =
      `<mxCell${wrapped ? "" : attr("id", c.id) + attr("value", c.value)}${attr("style", c.style)}${c.vertex ? ' vertex="1"' : ""}${c.edge ? ' edge="1"' : ""}` +
      `${c.collapsed ? ' collapsed="1"' : ""}${attr("parent", c.parent)}${attr("source", c.source)}${attr("target", c.target)}`;
    const cell = c.geometry ? `${head}>${geometryXml(c.geometry)}</mxCell>` : `${head}/>`;
    return wrapped ? `<UserObject${attr("label", c.value)}${custom.map(([k, v]) => attr(k, v)).join("")}${attr("id", c.id)}>${cell}</UserObject>` : cell;
  };

  // A camada padrão do arquivo de origem pode ter nome ou estilo próprios.
  const base = emitted.has("1") ? [] : ['<mxCell id="1" parent="0"/>'];
  const body = ['<mxCell id="0"/>', ...base, ...cells.map(cellXml)].join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>\n<mxfile host="oute-draw">\n<diagram id="p1" name="${escapeXml(title)}">\n<mxGraphModel grid="1" gridSize="10" page="0" math="0" shadow="0">\n<root>\n${body}\n</root>\n</mxGraphModel>\n</diagram>\n</mxfile>\n`;
};
