// Elementos do canvas → `.vsdx` (Visio): um pacote zip com uma página. Formas, textos, imagens e
// setas presas às formas. Coordenadas em polegadas, com o eixo Y para cima, como o Visio usa.

import { strToU8, zipSync } from "fflate";

import { absolutePoints, type SceneElement, type SceneFile } from "./drawio-scene.ts";
import { escapeXml } from "./xml.ts";

const DPI = 96;
const inch = (px: number) => String(Math.round((px / DPI) * 1e6) / 1e6);

const cell = (n: string, v: string | number) => `<Cell N="${n}" V="${v}"/>`;
const row = (t: string, ix: number, cells: Record<string, string>) => `<Row T="${t}" IX="${ix}">${Object.entries(cells).map(([n, v]) => cell(n, v)).join("")}</Row>`;
const geometry = (rows: string, noFill: boolean, noLine = false) => `<Section N="Geometry" IX="0">${cell("NoFill", noFill ? 1 : 0)}${cell("NoLine", noLine ? 1 : 0)}${rows}</Section>`;

const HEX = /^#[0-9a-fA-F]{6}$/;
const HEX8 = /^#[0-9a-fA-F]{8}$/;
const HEX3 = /^#[0-9a-fA-F]{3}$/;

/** Cor em `#rrggbb` e a transparência dela; `null` para o que não pinta. */
const colour = (c: string): { rgb: string; trans: number } | null => {
  if (HEX.test(c)) return { rgb: c, trans: 0 };
  if (HEX8.test(c)) return { rgb: c.slice(0, 7), trans: 1 - Number.parseInt(c.slice(7), 16) / 255 };
  if (HEX3.test(c)) return { rgb: `#${[...c.slice(1)].map((h) => h + h).join("")}`, trans: 0 };
  return c && c !== "transparent" && c !== "none" ? { rgb: "#000000", trans: 0 } : null;
};

const PATTERN: Record<string, number> = { solid: 1, dashed: 2, dotted: 3 };
const ARROWS: Record<string, number> = { triangle: 4, triangle_outline: 14, arrow: 1, circle: 10, circle_outline: 20, dot: 10, diamond: 22, diamond_outline: 21, bar: 23, crowfoot_one: 24, crowfoot_many: 27, crowfoot_one_or_many: 28 };

const style = (el: SceneElement) => {
  const line = colour(el.strokeColor);
  const fill = colour(el.backgroundColor);
  const fade = 1 - el.opacity / 100;
  const trans = (t: number) => String(Math.min(1, t + fade));
  return (
    cell("LineWeight", inch(el.strokeWidth)) +
    cell("LinePattern", line ? (PATTERN[el.strokeStyle] ?? 1) : 0) +
    cell("LineColor", line?.rgb ?? "#000000") +
    cell("LineColorTrans", trans(line?.trans ?? 0)) +
    cell("FillPattern", fill ? 1 : 0) +
    cell("FillForegnd", fill?.rgb ?? "#FFFFFF") +
    cell("FillForegndTrans", trans(fill?.trans ?? 0))
  );
};

const ALIGN: Record<string, number> = { left: 0, center: 1, right: 2 };
const VALIGN: Record<string, number> = { top: 0, middle: 1, bottom: 2 };

const textParts = (text: SceneElement | undefined) => {
  if (!text?.text) return { cells: "", body: "" };
  return {
    cells:
      cell("VerticalAlign", VALIGN[String(text.verticalAlign)] ?? 1) +
      cell("LeftMargin", 0) +
      cell("RightMargin", 0) +
      cell("TopMargin", 0) +
      cell("BottomMargin", 0),
    body:
      `<Section N="Character"><Row IX="0">${cell("Color", colour(text.strokeColor)?.rgb ?? "#000000")}${cell("Size", inch(text.fontSize ?? 16))}</Row></Section>` +
      `<Section N="Paragraph"><Row IX="0">${cell("HorzAlign", ALIGN[text.textAlign ?? "center"] ?? 1)}</Row></Section>` +
      `<Text>${escapeXml(text.originalText ?? text.text).replace(/&#10;/g, "\n")}</Text>`,
  };
};

export interface VsdxSource {
  elements: readonly SceneElement[];
  files?: Record<string, SceneFile | undefined>;
  title: string;
}

const NS = 'xmlns="http://schemas.microsoft.com/office/visio/2012/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xml:space="preserve"';
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const rels = (list: [string, string, string][]) =>
  `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${list.map(([id, type, target]) => `<Relationship Id="${id}" Type="${type}" Target="${target}"/>`).join("")}</Relationships>`;
const VISIO = "http://schemas.microsoft.com/visio/2010/relationships";
const IMAGE_REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/image";
const MEDIA: Record<string, [string, string]> = { "image/png": ["png", "PNG"], "image/jpeg": ["jpeg", "JPEG"], "image/gif": ["gif", "GIF"] };

export const writeVsdx = ({ elements, files = {}, title }: VsdxSource): Uint8Array => {
  const live = elements.filter((el) => !el.isDeleted);
  const byId = new Map(live.map((el) => [el.id, el]));
  const bound = new Map<string, SceneElement>();
  for (const el of live) if (el.type === "text" && el.containerId && byId.has(el.containerId)) bound.set(el.containerId, el);

  const corners = live.flatMap((el): [number, number][] => (el.points ? absolutePoints(el) : [[el.x, el.y], [el.x + el.width, el.y + el.height]]));
  const margin = 40;
  const xs = corners.map((p) => p[0]);
  const ys = corners.map((p) => p[1]);
  const left = corners.length ? Math.min(...xs) - margin : 0;
  const top = corners.length ? Math.min(...ys) - margin : 0;
  const width = corners.length ? Math.max(...xs) - left + margin : 816;
  const height = corners.length ? Math.max(...ys) - top + margin : 1056;
  const px = (x: number) => inch(x - left);
  const py = (y: number) => inch(height - (y - top));

  const media: Record<string, Uint8Array> = {};
  const pageRels: [string, string, string][] = [];
  const shapes: string[] = [];
  const connects: string[] = [];
  const sheet = new Map<string, number>();
  const drawn = live.filter((el) => !(el.type === "text" && el.containerId && byId.has(el.containerId)));
  drawn.forEach((el, i) => sheet.set(el.id, i + 1));

  const box = (el: SceneElement, id: number, type: string, extra: string, sections: string) =>
    `<Shape ID="${id}" Type="${type}" LineStyle="0" FillStyle="0" TextStyle="0">` +
    cell("PinX", px(el.x + el.width / 2)) +
    cell("PinY", py(el.y + el.height / 2)) +
    cell("Width", inch(el.width)) +
    cell("Height", inch(el.height)) +
    cell("LocPinX", inch(el.width / 2)) +
    cell("LocPinY", inch(el.height / 2)) +
    cell("Angle", String(-el.angle)) +
    extra +
    sections +
    "</Shape>";

  const labelAt = (label: SceneElement | undefined, bx: number, by: number) => {
    if (!label) return "";
    const [w, h] = [inch(label.width), inch(label.height)];
    return (
      cell("TxtPinX", inch(label.x + label.width / 2 - bx)) +
      cell("TxtPinY", inch(by - label.y - label.height / 2)) +
      cell("TxtWidth", w) +
      cell("TxtHeight", h) +
      cell("TxtLocPinX", inch(label.width / 2)) +
      cell("TxtLocPinY", inch(label.height / 2))
    );
  };

  const rel = (x: number, y: number) => ({ X: String(x), Y: String(y) });
  const closedPath = (points: [number, number][]) => points.map(([x, y], i) => row(i ? "RelLineTo" : "RelMoveTo", i + 1, rel(x, y))).join("");

  for (const el of drawn) {
    const id = sheet.get(el.id)!;
    const text = textParts(el.type === "text" ? el : bound.get(el.id));
    if (el.points) {
      const points = absolutePoints(el);
      const [bx, by] = points[0];
      const [ex, ey] = points[points.length - 1];
      const arrow = el.type === "arrow";
      // Coordenadas locais a partir do começo, com Y para cima.
      const path = points.map(([x, y], i) => row(i ? "LineTo" : "MoveTo", i + 1, { X: inch(x - bx), Y: inch(by - y) })).join("");
      const closed = !arrow && bx === ex && by === ey;
      shapes.push(
        `<Shape ID="${id}" Type="Shape" LineStyle="0" FillStyle="0" TextStyle="0">` +
          cell("PinX", px((bx + ex) / 2)) +
          cell("PinY", py((by + ey) / 2)) +
          cell("Width", inch(ex - bx)) +
          cell("Height", inch(by - ey)) +
          cell("LocPinX", inch((ex - bx) / 2)) +
          cell("LocPinY", inch((by - ey) / 2)) +
          cell("Angle", 0) +
          cell("BeginX", px(bx)) +
          cell("BeginY", py(by)) +
          cell("EndX", px(ex)) +
          cell("EndY", py(ey)) +
          (arrow ? cell("ObjType", 2) : "") +
          cell("BeginArrow", ARROWS[el.startArrowhead ?? ""] ?? 0) +
          cell("EndArrow", ARROWS[el.endArrowhead ?? ""] ?? 0) +
          style(el) +
          text.cells +
          // O nome fica onde o canvas o mostra, não no meio da caixa do traçado.
          labelAt(bound.get(el.id), bx, by) +
          geometry(path, !closed) +
          text.body +
          "</Shape>",
      );
      for (const [binding, from, part] of [[el.startBinding, "BeginX", 9], [el.endBinding, "EndX", 12]] as const) {
        const to = binding ? sheet.get(binding.elementId) : undefined;
        if (to) connects.push(`<Connect FromSheet="${id}" FromCell="${from}" FromPart="${part}" ToSheet="${to}" ToCell="PinX" ToPart="3"/>`);
      }
    } else if (el.type === "image") {
      const file = el.fileId ? files[el.fileId] : undefined;
      const kind = file ? MEDIA[file.mimeType] : undefined;
      if (!file || !kind) {
        continue;
      }
      const n = pageRels.length + 1;
      const name = `image${n}.${kind[0]}`;
      media[`visio/media/${name}`] = Uint8Array.from(atob(file.dataURL.slice(file.dataURL.indexOf(",") + 1)), (c) => c.charCodeAt(0));
      pageRels.push([`rId${n}`, IMAGE_REL, `../media/${name}`]);
      const extra = cell("ImgOffsetX", 0) + cell("ImgOffsetY", 0) + cell("ImgWidth", inch(el.width)) + cell("ImgHeight", inch(el.height));
      shapes.push(box(el, id, "Foreign", extra, `<ForeignData ForeignType="Bitmap" CompressionType="${kind[1]}"><Rel r:id="rId${n}"/></ForeignData>`));
    } else {
      let rows: string;
      if (el.type === "ellipse") {
        const [w, h] = [el.width, el.height];
        rows = row("Ellipse", 1, { X: inch(w / 2), Y: inch(h / 2), A: inch(w), B: inch(h / 2), C: inch(w / 2), D: inch(h) });
      } else if (el.type === "diamond") rows = closedPath([[0.5, 0], [1, 0.5], [0.5, 1], [0, 0.5], [0.5, 0]]);
      else rows = closedPath([[0, 0], [1, 0], [1, 1], [0, 1], [0, 0]]);
      const plain = el.type === "text";
      // No texto solto a cor do elemento é a da letra, não a de um contorno.
      const look = plain ? cell("LinePattern", 0) + cell("FillPattern", 0) : style(el);
      const round = el.roundness ? cell("Rounding", inch(Math.min(el.width, el.height) / 8)) : "";
      shapes.push(box(el, id, "Shape", look + round + text.cells, geometry(rows, plain || el.type === "frame", plain) + text.body));
    }
  }

  const page = `${HEAD}<PageContents ${NS}><Shapes>${shapes.join("")}</Shapes>${connects.length ? `<Connects>${connects.join("")}</Connects>` : ""}</PageContents>`;
  const name = escapeXml(title.slice(0, 31) || "Desenho");
  const pages = `${HEAD}<Pages ${NS}><Page ID="0" NameU="${name}" Name="${name}"><PageSheet>${cell("PageWidth", inch(width))}${cell("PageHeight", inch(height))}${cell("PageScale", 1)}${cell("DrawingScale", 1)}</PageSheet><Rel r:id="rId1"/></Page></Pages>`;
  const type = "application/vnd.ms-visio";
  const contentTypes =
    `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>' +
    '<Default Extension="png" ContentType="image/png"/><Default Extension="jpeg" ContentType="image/jpeg"/><Default Extension="gif" ContentType="image/gif"/>' +
    `<Override PartName="/visio/document.xml" ContentType="${type}.drawing.main+xml"/>` +
    `<Override PartName="/visio/pages/pages.xml" ContentType="${type}.pages+xml"/>` +
    `<Override PartName="/visio/pages/page1.xml" ContentType="${type}.page+xml"/></Types>`;

  const parts: Record<string, string> = {
    "[Content_Types].xml": contentTypes,
    "_rels/.rels": rels([["rId1", `${VISIO}/document`, "visio/document.xml"]]),
    "visio/document.xml": `${HEAD}<VisioDocument ${NS}><StyleSheets><StyleSheet ID="0" NameU="No Style" Name="No Style"/></StyleSheets></VisioDocument>`,
    "visio/_rels/document.xml.rels": rels([["rId1", `${VISIO}/pages`, "pages/pages.xml"]]),
    "visio/pages/pages.xml": pages,
    "visio/pages/_rels/pages.xml.rels": rels([["rId1", `${VISIO}/page`, "page1.xml"]]),
    "visio/pages/page1.xml": page,
    ...(pageRels.length ? { "visio/pages/_rels/page1.xml.rels": rels(pageRels) } : {}),
  };
  return zipSync({ ...Object.fromEntries(Object.entries(parts).map(([k, v]) => [k, strToU8(v)])), ...media });
};
