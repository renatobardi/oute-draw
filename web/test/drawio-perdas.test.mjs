// O que o guia diz sobre a exportação `.drawio` (#554). O guia não promete nada: diz que toda mudança pode não chegar, que
// tudo do arquivo pode sumir, e lista o que já se viu perder. O teste abre cada tipo de peça, muda cada coisa, sozinha e
// com cada outra, exporta e lê o XML. Toda perda medida tem de estar numa frase da lista, e toda frase tem de ter uma
// perda medida. O trecho do guia é o que `GUIDE_LOSSES` monta, sem frase a mais. `npm test`.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { importPage } from "../src/formats/drawio-import.ts";
import { readDrawio } from "../src/formats/drawio-read.ts";
import { parseStyle, plainLabel, resnapshot } from "../src/formats/drawio-scene.ts";
import { writeDrawio } from "../src/formats/drawio-write.ts";

const GUIDE = readFileSync(new URL("../../docs/formatos.md", import.meta.url), "utf8");

const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJ";
const FILES = { img: { id: "img", mimeType: "image/png", dataURL: PNG, created: 1 } };

// ---------------------------------------------------------------- as peças de um arquivo

const attr = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");
const geometry = (x, y, w, h) => `<mxGeometry x="${x}" y="${y}" width="${w}" height="${h}" as="geometry"/>`;
const vertex = (id, value, style, box, parent = "1", inner = "") =>
  `<mxCell id="${id}" value="${attr(value)}" style="${style}" vertex="1" parent="${parent}">${geometry(...box)}${inner}</mxCell>`;
const page = (cells) => `<mxfile><diagram id="p" name="p"><mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/>${cells}</root></mxGraphModel></diagram></mxfile>`;

/** O que o editor não mostra, ou mostra de outro jeito: entra no estilo de uma variante. */
const RICH = "fontStyle=1;fontFamily=Courier New;fontColor=#112233;fontSize=18;align=left;shadow=1;opacity=60;rotation=30;spacingLeft=6;";
const BOXED = "fillColor=#dae8fc;gradientColor=#ff0000;strokeColor=#445566;strokeWidth=3;dashed=1;";
const TRECHO = '<b><font color="#aa0000" face="Georgia" style="font-size: 20px">Um</font></b> dois';

const BOX = [100, 120, 160, 80];
/** As variantes de uma peça de vértice: o estilo mínimo, o carregado, o texto formatado, com dados, aninhada. */
const vertices = (styles, boxed = BOXED) =>
  styles.flatMap((base) => {
    const html = `${base}html=1;`;
    return [
      page(vertex("p", "Pedido", html, BOX)),
      page(vertex("p", "Pedido", base, BOX)),
      page(vertex("p", "Pedido", `${html}${boxed}${RICH}`, BOX)),
      page(vertex("p", "", html, BOX)),
      page(vertex("p", TRECHO, html, BOX)),
      page(`<UserObject id="p" label="Pedido" link="https://example.org/a" tooltip="dica"><mxCell style="${html}" vertex="1" parent="1">${geometry(...BOX)}</mxCell></UserObject>`),
      page(`<UserObject id="p" label="Pedido" Responsável="Ana" descrição="nota" ns:a="1"><mxCell style="${html}" vertex="1" parent="1">${geometry(...BOX)}</mxCell></UserObject>`),
      page(`<mxCell id="camada" value="c" parent="0"/>${vertex("g", "", "group", [20, 30, 400, 300], "camada")}${vertex("p", "Pedido", html, BOX, "g")}`),
      page(`${vertex("raia", "Raia", "swimlane;html=1;", [20, 30, 400, 300])}${vertex("p", "Pedido", html, BOX, "raia")}`),
    ];
  });

const ARROW = (style, value, points, ends = "") =>
  `<mxCell id="p" value="${attr(value)}" style="${style}" edge="1" parent="1" ${ends}><mxGeometry relative="1" as="geometry"><mxPoint x="100" y="100" as="sourcePoint"/><mxPoint x="300" y="220" as="targetPoint"/>${points}</mxGeometry></mxCell>`;
const WAY = '<Array as="points"><mxPoint x="200" y="100"/><mxPoint x="200" y="220"/></Array>';
const EXTRA_LABEL = vertex("r2", "outro", "edgeLabel;html=1;", [0.5, 0, 0, 0], "p");

const FILE_PIECES = {
  // O texto com fundo ou borda o editor abre como forma.
  Forma: vertices(["rounded=0;whiteSpace=wrap;", "ellipse;whiteSpace=wrap;", "rhombus;whiteSpace=wrap;", "rounded=1;whiteSpace=wrap;", "shape=mxgraph.bpmn.task;", "text;fillColor=#dae8fc;", "text;strokeColor=#666666;"]),
  "Forma com o nome de fora": vertices(["rounded=0;verticalLabelPosition=bottom;verticalAlign=top;", "ellipse;labelPosition=left;align=right;"]),
  Contorno: vertices(["shape=hexagon;", "shape=cylinder3;", "shape=cloud;", "triangle;", "shape=parallelogram;", "shape=trapezoid;", "shape=step;", "shape=note;", "shape=document;"]),
  Ator: vertices(["shape=umlActor;verticalLabelPosition=bottom;verticalAlign=top;"]),
  Raia: vertices(["swimlane;", "swimlane;horizontal=0;"]),
  Imagem: vertices([`shape=image;verticalLabelPosition=bottom;verticalAlign=top;image=${PNG.replace(";base64,", ",")};`]),
  "Texto solto": vertices(["text;", "text;whiteSpace=wrap;"], "").filter((xml) => !xml.includes("&lt;b>") && !xml.includes('value=""')),
  "Texto solto com um trecho formatado": vertices(["text;", "text;whiteSpace=wrap;"], "").filter((xml) => xml.includes("&lt;b>")),
  Seta: [
    page(ARROW("endArrow=classic;html=1;", "", WAY)),
    page(ARROW("endArrow=classic;html=1;", "liga", "")),
    page(ARROW("endArrow=classic;html=1;", "liga", WAY)),
    page(ARROW(`endArrow=classic;html=1;${BOXED}${RICH}`, "liga", WAY)),
    page(ARROW("endArrow=classic;html=1;", TRECHO, WAY)),
    page(`<UserObject id="p" label="liga" link="https://example.org/a" tooltip="dica"><mxCell style="endArrow=classic;html=1;" edge="1" parent="1"><mxGeometry relative="1" as="geometry"><mxPoint x="100" y="100" as="sourcePoint"/><mxPoint x="300" y="220" as="targetPoint"/></mxGeometry></mxCell></UserObject>`),
    page(`<UserObject id="p" label="liga" Responsável="Ana" ns:a="1"><mxCell style="endArrow=classic;html=1;" edge="1" parent="1"><mxGeometry relative="1" as="geometry"><mxPoint x="100" y="100" as="sourcePoint"/><mxPoint x="300" y="220" as="targetPoint"/></mxGeometry></mxCell></UserObject>`),
    page(`<mxCell id="camada" value="c" parent="0"/>${ARROW("endArrow=classic;html=1;", "liga", WAY).replace('parent="1"', 'parent="camada"')}`),
    page(`${ARROW("endArrow=classic;html=1;", "liga", "")}${EXTRA_LABEL}`),
    page(
      `${vertex("a", "", "rounded=0;html=1;", [0, 60, 100, 80])}${vertex("b", "", "rounded=0;html=1;", [300, 180, 100, 80])}` +
        `<mxCell id="p" value="liga" style="endArrow=classic;html=1;edgeStyle=orthogonalEdgeStyle;exitX=1;exitY=0.5;exitDx=0;exitDy=0;entryX=0;entryY=0.5;entryDx=0;entryDy=0;" edge="1" parent="1" source="a" target="b"><mxGeometry relative="1" as="geometry"/></mxCell>`,
    ),
  ],
};

// ---------------------------------------------------------------- as peças criadas no editor

const el = (type, extra = {}) => ({
  id: "n", type, x: 100, y: 120, width: 160, height: 80, angle: 0, strokeColor: "#1e1e1e", backgroundColor: "transparent", fillStyle: "solid", strokeWidth: 1, strokeStyle: "solid", roughness: 0, opacity: 100, roundness: null, groupIds: [], boundElements: null, link: null, locked: false, ...extra,
});
const words = (extra = {}) => ({ text: "Pedido", originalText: "Pedido", fontSize: 16, fontFamily: 6, textAlign: "center", verticalAlign: "middle", lineHeight: 1.25, autoResize: true, containerId: null, ...extra });
const name = (holder) => el("text", { id: "nome", x: holder.x + 40, y: holder.y + 30, width: 60, height: 20, ...words({ containerId: holder.id }) });
const named = (holder) => [holder, name(holder)];
const line = (extra = {}) => el("arrow", { x: 100, y: 100, width: 200, height: 120, points: [[0, 0], [100, 0], [100, 120], [200, 120]], startArrowhead: null, endArrowhead: "arrow", startBinding: null, endBinding: null, ...extra });

const NEW_PIECES = {
  Forma: ["rectangle", "ellipse", "diamond"].flatMap((type) => [[el(type)], named(el(type))]),
  "Texto solto": [
    [el("text", { width: 60, height: 20, ...words() })],
    [el("text", { width: 60, height: 40, ...words({ text: "um\ndois", originalText: "um\ndois", verticalAlign: "top" }) })],
    [el("text", { width: 60, height: 20, ...words({ autoResize: false }) })],
  ],
  "Seta, linha e traço": [[line()], named(line()), [line({ type: "line", endArrowhead: null })], [line({ type: "freedraw", endArrowhead: null })]],
  Imagem: [[el("image", { fileId: "img", scale: [1, 1], status: "saved", strokeColor: "transparent" })]],
  Quadro: [[el("frame", { name: "Loja" })]],
  "Contorno desenhado": [[el("line", { points: [[0, 0], [160, 0], [80, 80], [0, 0]], startArrowhead: null, endArrowhead: null, startBinding: null, endBinding: null })]],
};

// ---------------------------------------------------------------- ler o XML

const cellsOf = async (xml) => (await readDrawio(new TextEncoder().encode(xml)))[0].cells;
const byId = (cells) => new Map(cells.map((c) => [c.id, c]));
/** O canto dos pais de uma célula. */
const origin = (cells, cell) => {
  const map = byId(cells);
  let [x, y] = [0, 0];
  for (let p = map.get(cell.parent); p?.vertex; p = map.get(p.parent)) [x, y] = [x + p.x, y + p.y];
  return [x, y];
};
const boxOf = (cells, cell) => {
  const [x, y] = origin(cells, cell);
  return { x: x + cell.x, y: y + cell.y, w: cell.width, h: cell.height };
};
const pointsOf = (cells, cell) => {
  const [x, y] = origin(cells, cell);
  return [cell.sourcePoint, ...cell.points, cell.targetPoint].filter(Boolean).map((p) => [x + p[0], y + p[1]]);
};
const close = (a, b) => Math.abs(a - b) < 0.05;
const closePoints = (a, b) => a.length === b.length && a.every((p, i) => close(p[0], b[i][0]) && close(p[1], b[i][1]));
const styleOf = (cell) => parseStyle(cell.style);
const textOfCell = (cell) => plainLabel(cell.value, styleOf(cell).get("html") === "1");
/** O draw.io usa o que o HTML do valor diz antes do que o estilo da célula diz. */
const inline = (cell, re) => styleOf(cell).get("html") === "1" && re.test(cell.value);

/** O traçado do editor no arquivo. Na ponta presa a uma forma o arquivo não grava ponto: aí contam os do meio. */
const arrives = (cells, cell, main) => {
  const want = unturned(main);
  // O contorno fechado invertido sai como polígono: os vértices vêm no estilo, em frações da caixa.
  const polygon = styleOf(cell).get("polyCoords");
  if (polygon) {
    const box = boxOf(cells, cell);
    const at = JSON.parse(polygon).map(([u, v]) => [box.x + u * box.w, box.y + v * box.h]);
    return closePoints([...at, at[0]], want);
  }
  const got = pointsOf(cells, cell);
  return closePoints(got, want.slice(cell.sourcePoint ? 0 : 1, cell.targetPoint ? undefined : -1));
};

// ---------------------------------------------------------------- as mudanças

const isText = (e) => e.type === "text";
const all = (scene, test, change) => (scene.piece.some(test) ? scene.elements.map((e) => (scene.ids.has(e.id) && test(e) ? { ...e, ...change(e) } : e)) : null);
const textChange = (change) => (scene) => all(scene, isText, change);
const shapeChange = (change) => (scene) => all(scene, (e) => !isText(e), change);
const everyChange = (change) => (scene) => all(scene, () => true, change);

/** O que o painel do editor oferece a cada tipo (`hasBackground`, `hasStrokeColor`… da biblioteca). */
const OFFERS = {
  stroke: ["rectangle", "ellipse", "diamond", "arrow", "line", "freedraw"],
  fill: ["rectangle", "ellipse", "diamond", "line", "freedraw"],
  width: ["rectangle", "ellipse", "diamond", "arrow", "line", "freedraw"],
  dash: ["rectangle", "ellipse", "diamond", "arrow", "line"],
  corners: ["rectangle", "diamond", "line", "image"],
};
const offered = (what, change, test = () => true) => (scene) => all(scene, (e) => OFFERS[what].includes(e.type) && test(e), change);
/** Muda a peça principal. */
const mainChange = (test, change) => (scene) => (test(scene.main) ? all(scene, (e) => e.id === scene.main.id, change) : null);
/** Os pontos de uma seta como o `.drawio` os guarda: sem o giro. */
const unturned = (e) => e.points.map((p) => [e.x + p[0], e.y + p[1]]);
const neighbour = (extra = {}) => el("ellipse", { id: "q", x: 600, y: 600, width: 7, height: 7, ...extra });

const rotate = ([x, y], [cx, cy], a) => [cx + (x - cx) * Math.cos(a) - (y - cy) * Math.sin(a), cy + (x - cx) * Math.sin(a) + (y - cy) * Math.cos(a)];
const centre = (e) => {
  if (!e.points) return [e.x + e.width / 2, e.y + e.height / 2];
  const xs = e.points.map((p) => p[0]);
  const ys = e.points.map((p) => p[1]);
  return [e.x + (Math.min(...xs) + Math.max(...xs)) / 2, e.y + (Math.min(...ys) + Math.max(...ys)) / 2];
};
const absolute = (e) => e.points.map((p) => rotate([e.x + p[0], e.y + p[1]], centre(e), e.angle));
const loose = { startBinding: null, endBinding: null };

const TURN = 0.5;
const NEW_POINTS = (points) => (points.length > 2 ? points.map((p, i) => (i === 1 ? [p[0] + 30, p[1] - 30] : p)) : [points[0], [points[1][0] / 2 + 30, points[1][1] / 2 - 30], points[1]]);

/**
 * Cada mudança: o nome da perda (`muda: <row>`), o que ela mexe (`key`, para não juntar duas que mexem no mesmo), o gesto e onde
 * se vê no XML que ela chegou. `null` no gesto: não existe para a peça.
 */
const CHANGES = [
  {
    row: "mover",
    key: "lugar",
    apply: everyChange((e) => ({ x: e.x + 37, y: e.y + 23, ...(e.points ? loose : {}) })),
    shows: ({ cell, cells, was, wasCells, main, before }) => {
      const [dx, dy] = [main.x - before.x, main.y - before.y];
      if (cell.edge || styleOf(cell).has("polyCoords")) return arrives(cells, cell, main);
      const [a, b] = [boxOf(cells, cell), boxOf(wasCells, was)];
      return (close(a.x, main.x) && close(a.y, main.y)) || (close(a.x - b.x, dx) && close(a.y - b.y, dy));
    },
  },
  {
    row: "redimensionar",
    key: "tamanho",
    apply: (scene) => {
      const { x, y } = scene.main;
      const free = (e) => isText(e) && !e.containerId && e.id === scene.main.id;
      return everyChange((e) =>
        free(e)
          ? { width: e.width * 1.25, height: e.height * 1.25, fontSize: e.fontSize * 1.25 }
          : { x: x + (e.x - x) * 1.5, y: y + (e.y - y) * 1.25, width: e.width * 1.5, height: e.height * 1.25, ...(e.points ? { points: e.points.map((p) => [p[0] * 1.5, p[1] * 1.25]), ...loose } : {}) },
      )(scene);
    },
    shows: ({ cell, cells, was, main, before }) => {
      if (cell.edge) return arrives(cells, cell, main);
      return (close(cell.width, main.width) && close(cell.height, main.height)) || (close(cell.width - was.width, main.width - before.width) && close(cell.height - was.height, main.height - before.height));
    },
  },
  {
    row: "alargar o texto",
    key: "tamanho",
    apply: mainChange((e) => isText(e) && !e.containerId, (e) => ({ width: e.width * 1.5, autoResize: false })),
    shows: ({ cell, main }) => close(cell.width, main.width) && styleOf(cell).get("whiteSpace") === "wrap",
  },
  {
    row: "girar",
    key: "giro",
    apply: (scene) => {
      const pivot = centre(scene.main);
      return everyChange((e) => {
        const at = centre(e);
        const to = rotate(at, pivot, TURN);
        return { x: e.x + to[0] - at[0], y: e.y + to[1] - at[1], angle: e.angle + TURN, ...(e.points ? loose : {}) };
      })(scene);
    },
    // O draw.io não gira seta: nela o giro só chega se os pontos chegarem girados.
    shows: ({ cell, cells, main }) => {
      if (cell.edge) return closePoints(pointsOf(cells, cell), absolute(main));
      const turn = Number(styleOf(cell).get("rotation") ?? 0) - (main.angle * 180) / Math.PI;
      return Math.abs(turn - 360 * Math.round(turn / 360)) < 0.01;
    },
  },
  {
    row: "trocar o texto ou o nome",
    key: "texto",
    apply: textChange((e) => ({ text: "Novo", originalText: "Novo", height: e.fontSize * e.lineHeight })),
    shows: ({ cell }) => textOfCell(cell) === "Novo",
  },
  {
    row: "trocar o texto ou o nome", // também por duas linhas, com `<` e `&`
    key: "texto",
    apply: textChange((e) => ({ text: "a<b\n& c", originalText: "a<b\n& c", height: 2 * e.fontSize * e.lineHeight })),
    shows: ({ cell }) => textOfCell(cell) === "a<b\n& c",
  },
  {
    row: "apagar o nome",
    key: "texto",
    alone: true,
    apply: (scene) => {
      const gone = new Set(scene.piece.filter((e) => isText(e) && e.id !== scene.main.id).map((e) => e.id));
      return gone.size ? scene.elements.filter((e) => !gone.has(e.id)) : null;
    },
    shows: ({ cell }) => textOfCell(cell) === "",
  },
  {
    row: "cor da letra",
    key: "cor",
    apply: textChange(() => ({ strokeColor: "#e03131" })),
    shows: ({ cell }) => styleOf(cell).get("fontColor") === "#e03131" && !inline(cell, /color/i),
  },
  {
    row: "tamanho da letra",
    key: "letra",
    apply: textChange((e) => ({ fontSize: 28, width: (e.width * 28) / e.fontSize, height: (e.height * 28) / e.fontSize })),
    // O tamanho que o elemento tem na hora: redimensionar um texto solto também muda o tamanho da letra.
    shows: ({ cell, text }) => close(Number(styleOf(cell).get("fontSize")), text.fontSize) && !inline(cell, /font-size|size=/i),
  },
  {
    row: "trocar para a letra de código",
    key: "fonte",
    apply: (scene) => all(scene, (e) => isText(e) && e.fontFamily !== 3, () => ({ fontFamily: 3 })),
    shows: ({ cell }) => /courier/i.test(styleOf(cell).get("fontFamily") ?? "") && !inline(cell, /face=|font-family/i),
  },
  {
    row: "trocar para a letra sem serifa",
    key: "fonte",
    apply: (scene) => all(scene, (e) => isText(e) && e.fontFamily === 3, () => ({ fontFamily: 6 })),
    shows: ({ cell }) => !/courier|mono|consolas/i.test(styleOf(cell).get("fontFamily") ?? ""),
  },
  {
    row: "trocar para a letra desenhada à mão",
    key: "fonte",
    apply: textChange(() => ({ fontFamily: 5 })),
    shows: ({ cell }) => /excalifont|comic|hand|virgil/i.test(styleOf(cell).get("fontFamily") ?? ""),
  },
  {
    row: "alinhamento do texto",
    key: "alinhamento",
    apply: textChange((e) => ({ textAlign: e.textAlign === "right" ? "left" : "right" })),
    shows: ({ cell, text }) => styleOf(cell).get("align") === text.textAlign && !inline(cell, /align/i),
  },
  {
    row: "cor do traço",
    key: "cor",
    apply: (scene) => (scene.piece.some((e) => OFFERS.stroke.includes(e.type)) ? all(scene, (e) => isText(e) || OFFERS.stroke.includes(e.type), () => ({ strokeColor: "#e03131" })) : null),
    shows: ({ cell }) => styleOf(cell).get("strokeColor") === "#e03131",
  },
  {
    row: "cor do fundo",
    key: "fundo",
    apply: offered("fill", () => ({ backgroundColor: "#ffec99" })),
    shows: ({ cell }) => styleOf(cell).get("fillColor") === "#ffec99",
  },
  {
    row: "tirar o fundo",
    key: "fundo",
    apply: offered("fill", () => ({ backgroundColor: "transparent" }), (e) => e.backgroundColor !== "transparent"),
    // Sem a chave, o draw.io pinta a forma de branco: só `none` é sem fundo.
    shows: ({ cell }) => styleOf(cell).get("fillColor") === "none",
  },
  {
    row: "espessura do traço",
    key: "espessura",
    apply: offered("width", () => ({ strokeWidth: 4 })),
    shows: ({ cell }) => styleOf(cell).get("strokeWidth") === "4",
  },
  {
    row: "tracejar ou pontilhar",
    key: "tracejado",
    apply: offered("dash", (e) => ({ strokeStyle: e.strokeStyle === "dotted" ? "dashed" : "dotted" })),
    shows: ({ cell }) => styleOf(cell).get("dashed") === "1" && styleOf(cell).get("dashPattern") === "1 4",
  },
  {
    row: "voltar ao traço contínuo",
    key: "tracejado",
    apply: offered("dash", () => ({ strokeStyle: "solid" }), (e) => e.strokeStyle !== "solid"),
    shows: ({ cell }) => styleOf(cell).get("dashed") !== "1",
  },
  {
    row: "opacidade",
    key: "opacidade",
    apply: everyChange(() => ({ opacity: 30 })),
    shows: ({ cell }) => styleOf(cell).get("opacity") === "30",
  },
  {
    row: "pontas da seta",
    key: "pontas",
    apply: mainChange((e) => e.type === "arrow", () => ({ startArrowhead: "bar", endArrowhead: null })),
    shows: ({ cell }) => styleOf(cell).get("startArrow") === "dash" && styleOf(cell).get("endArrow") === "none",
  },
  {
    row: "mexer no traçado",
    key: "traçado",
    apply: (scene) => (scene.main.points && scene.main.type === "arrow" ? shapeChange((e) => ({ points: NEW_POINTS(e.points) }))(scene) : null),
    shows: ({ cell, cells, main }) => arrives(cells, cell, main),
  },
  {
    row: "prender a ponta da seta a uma forma",
    key: "traçado",
    alone: true,
    apply: (scene) => {
      if (scene.main.type !== "arrow" || scene.main.endBinding) return null;
      const [x, y] = unturned(scene.main).at(-1);
      return [
        ...scene.elements.map((e) => (e.id === scene.main.id ? { ...e, endBinding: { elementId: "q", focus: 0, gap: 1 } } : e)),
        neighbour({ x, y: y - 3 }),
      ];
    },
    shows: ({ cell, cells }) => !!cell.target && byId(cells).get(cell.target)?.width === 7,
  },
  {
    row: "soltar o nome da forma",
    key: "texto",
    alone: true,
    apply: (scene) => all(scene, (e) => isText(e) && !!e.containerId && scene.main.type !== "arrow", () => ({ containerId: null, x: 700, y: 700 })),
    shows: ({ cell, cells }) => textOfCell(cell) === "" && cells.some((c) => c.id !== cell.id && textOfCell(c) === "Pedido"),
  },
  {
    row: "pôr o texto solto dentro de uma forma",
    key: "texto",
    alone: true,
    apply: (scene) =>
      isText(scene.main)
        ? [el("rectangle", { id: "q", x: scene.main.x - 20, y: scene.main.y - 20, width: 7, height: 7 }), ...scene.elements.map((e) => (e.id === scene.main.id ? { ...e, containerId: "q" } : e))]
        : null,
    shows: ({ cells }) => cells.some((c) => c.width === 7 && textOfCell(c) !== ""),
  },
  {
    row: "pôr um link",
    key: "link",
    apply: (scene) => scene.elements.map((e) => (e.id === scene.main.id ? { ...e, link: "https://example.com/x" } : e)),
    shows: ({ cell }) => cell.attrs.link === "https://example.com/x",
  },
  {
    row: "tirar o link",
    key: "link",
    apply: mainChange((e) => !!e.link, () => ({ link: null })),
    shows: ({ cell }) => !cell.attrs.link,
  },
  {
    row: "desfazer o grupo do arquivo",
    key: "grupo",
    alone: true,
    apply: (scene) => (scene.source?.includes('style="group"') ? all(scene, () => true, () => ({ groupIds: [] })) : null),
    // A peça sai do grupo do arquivo: a célula dela não fica dentro de um `group`.
    shows: ({ cell, cells }) => byId(cells).get(cell.parent)?.style !== "group",
  },
  {
    row: "agrupar com outra peça",
    key: "grupo",
    apply: (scene) => [...scene.elements.map((e) => (scene.ids.has(e.id) ? { ...e, groupIds: [...e.groupIds, "feito"] } : e)), neighbour({ groupIds: ["feito"] })],
    shows: ({ cell, cells }) => byId(cells).get(cell.parent)?.style === "group" && cells.some((c) => c.parent === cell.parent && c.width === 7),
  },
  { row: "travar", key: "trava", apply: everyChange(() => ({ locked: true })), shows: ({ cell }) => styleOf(cell).get("locked") === "1" || styleOf(cell).get("movable") === "0" },
  {
    row: "preenchimento hachurado",
    key: "fundo",
    apply: offered("fill", (e) => ({ fillStyle: "hachure", ...(e.backgroundColor === "transparent" ? { backgroundColor: "#ffec99" } : {}) })),
    shows: ({ cell }) => styleOf(cell).get("fillStyle") === "hachure",
  },
  { row: "traço de rascunho", key: "rascunho", apply: offered("dash", () => ({ roughness: 2 })), shows: ({ cell }) => styleOf(cell).get("sketch") === "1" },
  {
    row: "cantos do retângulo (redondos ou retos)",
    key: "cantos",
    apply: mainChange((e) => e.type === "rectangle", (e) => ({ roundness: e.roundness ? null : { type: 3 } })),
    shows: ({ cell, main }) => (styleOf(cell).get("rounded") === "1") === !!main.roundness,
  },
  {
    row: "cantos do losango",
    key: "cantos",
    apply: mainChange((e) => e.type === "diamond", (e) => ({ roundness: e.roundness ? null : { type: 3 } })),
    shows: ({ cell, main }) => (styleOf(cell).get("rounded") === "1") === !!main.roundness,
  },
  {
    row: "cantos da imagem",
    key: "cantos",
    apply: mainChange((e) => e.type === "image", (e) => ({ roundness: e.roundness ? null : { type: 3 } })),
    shows: ({ cell, main }) => (styleOf(cell).get("rounded") === "1") === !!main.roundness,
  },
  {
    row: "deixar a seta curva",
    key: "cantos",
    apply: (scene) => (scene.style.has("curved") ? null : mainChange((e) => e.type === "arrow", () => ({ roundness: { type: 2 } }))(scene)),
    shows: ({ cell }) => styleOf(cell).get("curved") === "1",
  },
  {
    row: "alinhar o nome no alto da forma",
    key: "alinhamento vertical",
    apply: (scene) => all(scene, (e) => isText(e) && !!e.containerId && scene.main.type !== "arrow", () => ({ verticalAlign: "top" })),
    shows: ({ cell }) => styleOf(cell).get("verticalAlign") === "top",
  },
  {
    row: "dar um nome a quem não tinha",
    key: "texto",
    apply: (scene) =>
      ["rectangle", "ellipse", "diamond", "arrow"].includes(scene.main.type) && !scene.piece.some(isText)
        ? [...scene.elements, el("text", { id: "novo", x: scene.main.x + 5, y: scene.main.y + 5, width: 40, height: 20, ...words({ text: "Novo", originalText: "Novo", containerId: scene.main.id }) })]
        : null,
    shows: ({ cell }) => textOfCell(cell) === "Novo",
  },
  {
    row: "espelhar a imagem",
    key: "espelho",
    apply: mainChange((e) => e.type === "image", () => ({ scale: [-1, 1] })),
    shows: ({ cell }) => styleOf(cell).get("flipH") === "1",
  },
  {
    row: "recortar a imagem",
    key: "recorte",
    apply: mainChange((e) => e.type === "image", () => ({ crop: { x: 0, y: 0, width: 0.5, height: 0.5, naturalWidth: 1, naturalHeight: 1 } })),
    shows: ({ cell }) => styleOf(cell).has("clipPath"),
  },
  {
    row: "trazer outra peça para trás dela",
    key: "ordem",
    alone: true,
    apply: (scene) => [neighbour(), ...scene.elements],
    shows: ({ cell, cells }) => cells.findIndex((c) => c.width === 7) < cells.indexOf(cell),
  },
  {
    row: "pôr dentro de um quadro",
    key: "quadro",
    apply: (scene) => [el("frame", { id: "f", name: "Novo quadro", x: -50, y: -50, width: 900, height: 700 }), ...scene.elements.map((e) => (scene.ids.has(e.id) ? { ...e, frameId: "f" } : e))],
    shows: ({ cell, cells }) => byId(cells).get(cell.parent)?.value === "Novo quadro",
  },
  {
    row: "apagar a peça",
    key: "apagar",
    alone: true,
    apply: (scene) => scene.elements.filter((e) => !scene.ids.has(e.id)),
    shows: ({ cells, was }) => !cells.some((c) => c.id === was.id),
  },
  {
    row: "mudar só a cor de um traço dela",
    key: "parte",
    alone: true,
    apply: (scene) => {
      const part = scene.piece.find((e) => e.id !== scene.main.id && !isText(e));
      return part ? scene.elements.map((e) => (e === part ? { ...e, strokeColor: "#e03131" } : e)) : null;
    },
    shows: ({ xml }) => xml.includes("#e03131"),
  },
  {
    row: "apagar só um traço dela",
    key: "parte",
    alone: true,
    apply: (scene) => {
      const part = scene.piece.find((e) => e.id !== scene.main.id && !isText(e));
      return part ? scene.elements.filter((e) => e !== part) : null;
    },
    shows: ({ xml, wasXml }) => xml !== wasXml,
  },
  {
    row: "mover só uma parte dela (o nome ou um traço)",
    key: "parte",
    alone: true,
    apply: (scene) => {
      const part = scene.piece.find((e) => e.id !== scene.main.id && !e.containerId);
      return part ? scene.elements.map((e) => (e === part ? { ...e, x: e.x + 37, y: e.y + 23 } : e)) : null;
    },
    shows: ({ xml, wasXml }) => xml !== wasXml,
  },
];

/** Os valores do painel (`editor/style.ts`) que os gestos acima não usam. */
const styled = (prop) => (e) => Number(e[prop] ?? 1);
for (const w of [1, 2]) { // "Fino" e "Médio"
  CHANGES.push({ row: "espessura do traço", key: "espessura", apply: offered("width", () => ({ strokeWidth: w }), (e) => styled("strokeWidth")(e) !== w), shows: ({ cell }) => Number(styleOf(cell).get("strokeWidth") ?? 1) === w });
}
CHANGES.push(
  { row: "opacidade", key: "opacidade", apply: (scene) => (scene.piece.some((e) => e.opacity !== 100) ? everyChange(() => ({ opacity: 100 }))(scene) : null), shows: ({ cell }) => Number(styleOf(cell).get("opacity") ?? 100) === 100 },
  { row: "tracejar ou pontilhar", key: "tracejado", apply: offered("dash", () => ({ strokeStyle: "dashed" }), (e) => e.strokeStyle !== "dashed"), shows: ({ cell }) => styleOf(cell).get("dashed") === "1" && !styleOf(cell).has("dashPattern") },
  { row: "preenchimento cruzado", key: "fundo", apply: offered("fill", (e) => ({ fillStyle: "cross-hatch", ...(e.backgroundColor === "transparent" ? { backgroundColor: "#ffec99" } : {}) })), shows: ({ cell }) => styleOf(cell).get("fillStyle") === "cross-hatch" },
);
for (const size of [16, 20, 36]) {
  CHANGES.push({ row: "tamanho da letra", key: "letra", apply: textChange((e) => ({ fontSize: size, width: (e.width * size) / e.fontSize, height: (e.height * size) / e.fontSize })), shows: ({ cell, text }) => close(Number(styleOf(cell).get("fontSize")), text.fontSize) && !inline(cell, /font-size|size=/i) });
}
CHANGES.push({ row: "alinhamento do texto", key: "alinhamento", apply: textChange((e) => ({ textAlign: e.textAlign === "center" ? "left" : "center" })), shows: ({ cell, text }) => (styleOf(cell).get("align") ?? "center") === text.textAlign && !inline(cell, /align/i) });
CHANGES.push({ row: "alinhar o nome embaixo na forma", key: "alinhamento vertical", apply: (scene) => all(scene, (e) => isText(e) && !!e.containerId && scene.main.type !== "arrow", () => ({ verticalAlign: "bottom" })), shows: ({ cell }) => styleOf(cell).get("verticalAlign") === "bottom" });

/** Inverter, como o editor: a peça espelhada em volta do meio dela. */
const flip = (axis) => (scene) => {
  const i = axis === "x" ? 0 : 1;
  const size = i ? "height" : "width";
  const middle = centre(scene.main)[i];
  const flipped = scene.elements.map((e) => {
    if (!scene.ids.has(e.id)) return e;
    const angle = e.angle ? 2 * Math.PI - e.angle : 0;
    if (e.points) return { ...e, angle, [axis]: 2 * middle - e[axis], points: e.points.map((p) => (i ? [p[0], -p[1]] : [-p[0], p[1]])) };
    return { ...e, angle, [axis]: 2 * middle - e[axis] - e[size], ...(e.type === "image" ? { scale: i ? [e.scale?.[0] ?? 1, -1] : [-1, e.scale?.[1] ?? 1] } : {}) };
  });
  // O que se vê: os cantos e os pontos de cada parte. Peça simétrica não muda na tela.
  const seen = (list) => JSON.stringify(list.filter((e) => scene.ids.has(e.id)).map((e) => [e.type, e.scale ?? "", Math.round((e.angle % (2 * Math.PI)) * 100), (e.points ? e.points.map((p) => [e.x + p[0], e.y + p[1]]) : [[e.x, e.y], [e.x + e.width, e.y + e.height]]).map((p) => p.map(Math.round).join()).sort()].join("|")).sort());
  return seen(flipped) === seen(scene.elements) ? null : flipped;
};
for (const [axis, where] of [["x", "horizontal"], ["y", "vertical"]]) {
  CHANGES.push({ row: `inverter na ${where}`, key: "inverter", apply: flip(axis), shows: ({ cell, cells, main, xml, wasXml }) => (cell.edge ? arrives(cells, cell, main) : xml !== wasXml) });
}
for (let k = 1; k < 6; k++) {
  CHANGES.push({
    row: "mudar só a cor do segundo traço dela em diante",
    key: "parte",
    alone: true,
    apply: (scene) => {
      const part = scene.piece.filter((e) => e.id !== scene.main.id && !isText(e))[k];
      return part ? scene.elements.map((e) => (e === part ? { ...e, strokeColor: "#e03131" } : e)) : null;
    },
    shows: ({ xml }) => xml.includes("#e03131"),
  });
}

/** A cópia colada: os mesmos elementos, com outros ids, ao lado. */
const pasted = (scene, change = {}) => {
  const id = (old) => `${old}-copia`;
  const copy = scene.piece.map((e) => ({
    ...e,
    ...(isText(e) ? change : {}),
    id: id(e.id),
    x: e.x + 500,
    groupIds: e.groupIds.map((g) => `${g}-copia`),
    ...(e.containerId ? { containerId: id(e.containerId) } : {}),
  }));
  return [...scene.elements, ...copy];
};

// ---------------------------------------------------------------- as cenas

const piece = (elements, main) => {
  const members = elements.filter((e) => e.id === main.id || e.containerId === main.id || (main.customData && e.customData?.drawio?.id === main.customData.drawio.id));
  return { elements, main, piece: members, ids: new Set(members.map((e) => e.id)) };
};

/** O que veio de um arquivo, como o editor o guarda. */
const opened = async (xml) => {
  const imported = importPage((await readDrawio(new TextEncoder().encode(xml)))[0]);
  const elements = resnapshot(imported.elements);
  const main = elements.find((e) => e.customData.drawio.id === "p" && e.customData.drawio.part === "main");
  return { ...piece(elements, main), files: Object.fromEntries(imported.files.map((f) => [f.id, f])), id: "p", source: xml };
};

const made = (elements) => ({ ...piece(elements, elements[0]), files: FILES, id: null });

const write = (scene, elements) => writeDrawio({ elements, files: scene.files, title: "t" });
/** A célula da peça: a de id `p`, ou, na criada aqui, a primeira que não é grupo nem a companheira. */
const cellOfPiece = (scene, cells) => (scene.id ? cells.find((c) => c.id === scene.id) : cells.find((c) => (c.vertex || c.edge) && c.style !== "group" && c.width !== 7 && c.value !== "Novo quadro"));

// ---------------------------------------------------------------- o que o arquivo tinha e o editor não mostra

const KEPT = [
  { row: "estilo da célula que o editor não tem (negrito, itálico, degradê, sombra)", has: (c) => ["fontStyle", "gradientColor", "shadow"].filter((k) => styleOf(c).has(k)).join() },
  { row: "formatação de um trecho do texto", has: (c) => (/<b>/.test(c.value) ? "b" : "") },
  { row: "margens do texto (`spacing`)", has: (c) => (styleOf(c).has("spacingLeft") ? "s" : "") },
  { row: "dados e link da célula", has: (c) => Object.keys(c.attrs).join() },
  { row: "camada, grupo ou raia onde ela está", has: (c) => (c.parent === "1" ? "" : c.parent) },
  { row: "pontos de ligação da seta", has: (c) => ["exitX", "entryX"].filter((k) => styleOf(c).has(k)).join() },
  { row: "os outros rótulos da seta", has: (c, cells) => cells.filter((o) => o.parent === c.id && o.vertex && c.edge).map((o) => o.value).join() },
];

// ---------------------------------------------------------------- a volta

const BACK = { Forma: () => named(el("rectangle")), "Texto solto": () => [el("text", { width: 200, height: 20, ...words() })], "Nome de seta": () => named(line()) };
const onText = (change) => ({ text: true, change: () => change });
const onPiece = (change, types) => ({ types, change: () => change });
const said = (text) => onText({ text, originalText: text, height: text.split("\n").length * 20 });

/** Cada linha: o que se pôs na peça e o que tem de voltar igual. */
const ROUND = [
  ["as linhas do texto, com as em branco no meio", said("um\n\ndois"), "text"],
  ["a linha em branco no começo ou no fim do texto", said("\num\n"), "text"],
  ["os espaços seguidos", said("um    dois"), "text"],
  ["o espaço no começo de uma linha", said("  um"), "text"],
  ["o espaço no fim de uma linha", said("um  \ndois"), "text"],
  ["a letra sem serifa", onText({ fontFamily: 6 }), "fontFamily"],
  ["a letra de código", onText({ fontFamily: 3 }), "fontFamily"],
  ["a letra desenhada à mão", onText({ fontFamily: 5 }), "fontFamily"],
  ["o tamanho da letra, de 4 a 200", onText({ fontSize: 40, height: 50 }), "fontSize"],
  ["o tamanho da letra menor que 4", onText({ fontSize: 2, height: 2.5 }), "fontSize"],
  ["o tamanho da letra maior que 200", onText({ fontSize: 300, height: 375 }), "fontSize"],
  ["a cor da letra", onText({ strokeColor: "#e03131" }), "strokeColor"],
  ["o alinhamento do texto", onText({ textAlign: "right" }), "textAlign"],
  ["a largura fixa do texto solto", { ...onText({ autoResize: false }), only: ["Texto solto"] }, "autoResize"],
  ["a cor do traço", onPiece({ strokeColor: "#e03131" }, OFFERS.stroke), "strokeColor"],
  ["a cor do fundo", onPiece({ backgroundColor: "#ffec99" }, OFFERS.fill), "backgroundColor"],
  ["a espessura do traço", onPiece({ strokeWidth: 4 }, OFFERS.width), "strokeWidth"],
  ["o traço tracejado", onPiece({ strokeStyle: "dashed" }, OFFERS.dash), "strokeStyle"],
  ["o traço pontilhado", onPiece({ strokeStyle: "dotted" }, OFFERS.dash), "strokeStyle"],
  ["a opacidade", { ...onPiece({ opacity: 30 }), text: "too" }, "opacity"],
  ["o giro", { ...onPiece({ angle: TURN }), text: "too" }, "angle"],
  ["as pontas da seta", onPiece({ startArrowhead: "bar", endArrowhead: null }, ["arrow"]), "startArrowhead"],
  ...["arrow", "triangle", "circle", "crowfoot_one", "circle_outline", "crowfoot_one_or_many", "crowfoot_many"].map((head) => [`a ponta de seta ${head}`, onPiece({ startArrowhead: head, endArrowhead: head }, ["arrow"]), "endArrowhead"]),
  ["os cantos redondos", onPiece({ roundness: { type: 3 } }, ["rectangle"]), "roundness"],
  ["o link", { ...onPiece({ link: "https://example.com/x" }), text: "too" }, "link"],
  ["a trava", { ...onPiece({ locked: true }), text: "too" }, "locked"],
  ["o preenchimento hachurado", onPiece({ fillStyle: "hachure", backgroundColor: "#ffec99" }, OFFERS.fill), "fillStyle"],
  ["o traço de rascunho", onPiece({ roughness: 2 }, OFFERS.dash), "roughness"],
];

/** Se o que se pôs volta igual depois de exportar e abrir de novo; `null` se a peça não tem isso. */
const cameBack = async (column, [, spec, key]) => {
  if (spec.only && !spec.only.includes(column)) return null;
  const elements = BACK[column]();
  const holder = elements[0];
  const wanted = (e) => (isText(e) ? spec.text === true || (spec.text === "too" && elements.length === 1) : spec.text !== true && (!spec.types || spec.types.includes(e.type)));
  if (!elements.some(wanted)) return null;
  const changed = elements.map((e) => (wanted(e) ? { ...e, ...spec.change() } : e));
  const target = changed[elements.findIndex(wanted)];
  const xml = writeDrawio({ elements: changed, files: {}, title: "t" });
  const back = importPage((await readDrawio(new TextEncoder().encode(xml)))[0]).elements;
  const got = back.find((e) => (isText(target) ? isText(e) : e.type === holder.type));
  const equal = typeof target[key] === "number" ? close(got?.[key] ?? NaN, target[key]) : JSON.stringify(got?.[key]) === JSON.stringify(target[key]);
  return equal;
};

// ---------------------------------------------------------------- medir

/** Cada perda que acontece em alguma peça, com a mudança sozinha ou em par, e quantas conferências houve. */
const measure = async () => {
  const losses = new Set();
  let total = 0;
  const note = (loss, arrived) => {
    total++;
    if (!arrived) losses.add(loss);
  };
  const run = async (scene) => {
    const wasXml = write(scene, scene.elements);
    const wasCells = await cellsOf(wasXml);
    const was = cellOfPiece(scene, wasCells);
    scene = { ...scene, style: styleOf(was) };
    const source = scene.source ? await cellsOf(scene.source) : null;

    // Exporta o resultado de um ou dois gestos e anota o que de cada um chegou, e o que do arquivo sumiu.
    const check = async (changes, elements) => {
      const xml = write(scene, elements);
      const cells = await cellsOf(xml);
      const cell = cellOfPiece(scene, cells);
      const main = elements.find((e) => e.id === scene.main.id) ?? scene.main;
      const text = elements.find((e) => isText(e) && scene.ids.has(e.id));
      for (const c of changes) note(`muda: ${c.row}`, !!c.shows({ cell, cells, was, wasCells, main, text, before: scene.main, xml, wasXml }));
      if (!source) return;
      const input = cellOfPiece(scene, source);
      for (const k of KEPT) note(`do arquivo: ${k.row}`, !cell || !k.has(input, source) || k.has(cell, cells) === k.has(input, source));
    };

    if (source) {
      const input = cellOfPiece(scene, source);
      const parts = (c) => JSON.stringify([c.style, c.value, c.parent, c.attrs, c.x, c.y, c.width, c.height, c.sourcePoint, c.targetPoint, c.points]);
      note("sem mudança", parts(was) === parts(input) && KEPT.every((k) => k.has(was, wasCells) === k.has(input, source)));
    }

    // Primeiro cada mudança sozinha, depois cada par, nas duas ordens.
    for (const change of CHANGES) {
      const one = change.apply(scene);
      if (one) await check([change], one);
    }
    for (const [i, change] of CHANGES.entries()) {
      const one = change.apply(scene);
      if (change.alone || !one) continue;
      for (const [j, other] of CHANGES.entries()) {
        if (j === i) continue;
        if (other.alone || other.key === change.key || !other.apply(scene)) continue;
        const main = one.find((e) => e.id === scene.main.id);
        const two = other.apply({ ...scene, elements: one, main, piece: one.filter((e) => scene.ids.has(e.id)) });
        if (two) await check([change, other], two);
      }
    }

    const copyCells = await cellsOf(write(scene, pasted(scene)));
    if (source) {
      const input = cellOfPiece(scene, source);
      const extras = KEPT.slice(0, 4).filter((k) => k.has(input, source) && k.has(was, wasCells));
      const original = cellOfPiece(scene, copyCells);
      const copy = copyCells.find((c) => c.id.startsWith("oute-") && !!c.edge === !!original.edge && c.style !== "group");
      if (extras.length) note("colar: o que só o arquivo tinha", !!copy && extras.every((k) => k.has(copy, copyCells) === k.has(input, source)));
    }
    if (scene.piece.some(isText)) {
      const renamed = await cellsOf(write(scene, pasted(scene, { text: "Outro", originalText: "Outro" })));
      note("colar: o nome da original", textOfCell(cellOfPiece(scene, renamed)) === textOfCell(was));
    }
  };

  for (const variants of Object.values(FILE_PIECES)) {
    for (const xml of variants) await run(await opened(xml));
  }
  // Desenho reaberto: o que se criou aqui, exportado e aberto de novo, também é uma peça de arquivo.
  for (const column of ["Forma", "Texto solto", "Seta, linha e traço", "Imagem"]) {
    for (const elements of NEW_PIECES[column]) {
      const exported = write(made(elements), elements);
      const cell = cellOfPiece(made(elements), await cellsOf(exported));
      await run(await opened(exported.replace(`id="${cell.id}"`, 'id="p"').replaceAll(`parent="${cell.id}"`, 'parent="p"')));
    }
  }
  for (const variants of Object.values(NEW_PIECES)) {
    for (const elements of variants) await run(made(elements));
  }
  for (const row of ROUND) {
    for (const column of Object.keys(BACK)) note(`reaberto: ${row[0]}`, (await cameBack(column, row)) !== false);
  }
  return { losses, total };
};

// ---------------------------------------------------------------- o guia

const EXPORT = "- **draw.io:** XML sem compactar, uma página. A exportação não é uma cópia fiel: ver\n  [O que pode se perder no `.drawio`](#o-que-pode-se-perder-no-drawio).";

const INTRO = `### O que pode se perder no \`.drawio\`

**Na exportação para \`.drawio\`, qualquer mudança feita aqui pode não chegar ao arquivo. Tudo o que o arquivo de origem
tinha pode sumir ou mudar, mesmo sem mudança sua. E o desenho reaberto aqui pode voltar diferente.** Guarde o arquivo
original e confira o exportado no draw.io.

A lista abaixo é o que já se viu ([#554](https://github.com/renatobardi/oute-draw/issues/554)). Ela não é completa: o que não está nela também
pode se perder.`;

const muda = (...rows) => rows.map((r) => `muda: ${r}`);
const some = (...rows) => rows.map((r) => `do arquivo: ${r}`);
const volta = (...rows) => rows.map((r) => `reaberto: ${r}`);

/** Cada grupo do guia: o título e, por frase, as perdas medidas que ela diz. */
const GUIDE_LOSSES = [
  ["**Mudança feita aqui que pode não chegar:**", [
    ["no texto: a cor, o tamanho, a letra (sem serifa, de código ou desenhada à mão), o alinhamento nos dois sentidos e soltar o nome da forma;",
      muda("cor da letra", "tamanho da letra", "trocar para a letra sem serifa", "trocar para a letra de código", "trocar para a letra desenhada à mão", "alinhamento do texto", "alinhar o nome no alto da forma", "alinhar o nome embaixo na forma", "soltar o nome da forma")],
    ["no traço e no fundo: a cor do fundo, tirar o fundo, a espessura, voltar ao traço contínuo, o preenchimento hachurado ou cruzado e o traço de rascunho;",
      muda("cor do fundo", "tirar o fundo", "espessura do traço", "voltar ao traço contínuo", "preenchimento hachurado", "preenchimento cruzado", "traço de rascunho")],
    ["na forma: girar, inverter na horizontal ou na vertical, os cantos redondos ou retos e a seta curva;",
      muda("girar", "inverter na horizontal", "inverter na vertical", "cantos do retângulo (redondos ou retos)", "cantos do losango", "deixar a seta curva")],
    ["a opacidade;", muda("opacidade")],
    ["pôr e tirar o link, agrupar, desfazer o grupo do arquivo, travar e pôr dentro de um quadro;",
      muda("pôr um link", "tirar o link", "agrupar com outra peça", "desfazer o grupo do arquivo", "travar", "pôr dentro de um quadro")],
    ["na imagem: espelhar, recortar e os cantos;", muda("espelhar a imagem", "recortar a imagem", "cantos da imagem")],
    ["numa peça de vários traços, como o ator e o cilindro: mudar a cor, apagar ou mover um traço ou o nome sozinho.",
      muda("mudar só a cor de um traço dela", "mudar só a cor do segundo traço dela em diante", "apagar só um traço dela", "mover só uma parte dela (o nome ou um traço)")],
  ]],
  ["**Do arquivo de origem, pode sumir ou mudar:**", [
    ["a formatação de um trecho do texto, as margens do texto, os pontos de ligação da seta e os outros rótulos da seta;",
      some("formatação de um trecho do texto", "margens do texto (`spacing`)", "pontos de ligação da seta", "os outros rótulos da seta")],
    ["um dado da célula com acento, cedilha ou dois-pontos no nome, como `Responsável`, mesmo sem mudança sua\n  ([#645](https://github.com/renatobardi/oute-draw/issues/645));",
      [...some("dados e link da célula"), "sem mudança"]],
    ["numa cópia colada, o estilo e os dados que só o arquivo tinha, e mudar o nome da cópia pode mudar o da original\n  ([#643](https://github.com/renatobardi/oute-draw/issues/643)).",
      ["colar: o que só o arquivo tinha", "colar: o nome da original"]],
  ]],
  ["**Reaberto aqui, pode voltar diferente:**", [
    ["no texto: os espaços seguidos, os do começo e do fim da linha e as linhas em branco;",
      volta("os espaços seguidos", "o espaço no começo de uma linha", "o espaço no fim de uma linha", "as linhas do texto, com as em branco no meio", "a linha em branco no começo ou no fim do texto")],
    ["a letra desenhada à mão, o alinhamento e o tamanho menor que 4 ou maior que 200, que pode voltar como 4 ou 200;",
      volta("a letra desenhada à mão", "o alinhamento do texto", "o tamanho da letra menor que 4", "o tamanho da letra maior que 200")],
    ["o giro, o link, a opacidade, a trava, o preenchimento hachurado e o traço de rascunho;",
      volta("o giro", "o link", "a opacidade", "a trava", "o preenchimento hachurado", "o traço de rascunho")],
    ["a ponta de seta \"Um\", que pode voltar como \"Barra\".", volta("a ponta de seta crowfoot_one")],
  ]],
];

/** O que o XML não mede: depende da fonte e do leiaute do draw.io. Os casos ficam em `drawio-labels.test.mjs`. */
const SEEN_ON_SCREEN = `**Na tela, o texto pode ficar diferente:**

- o draw.io usa a fonte dele: o texto pode passar dos lados da caixa, e o de largura fixa pode quebrar em outro ponto;
- reaberto aqui, o texto de largura fixa é quebrado de novo, com a fonte do editor, e pode mudar de linhas;
- o texto solto pode ficar em outro ponto da caixa, e um \`.drawio\` exportado antes da #554 pode sair com o texto no alto.`;

const guideText = () =>
  [INTRO, ...GUIDE_LOSSES.map(([title, lines]) => `${title}\n\n${lines.map(([said]) => `- ${said}`).join("\n")}`), SEEN_ON_SCREEN].join("\n\n");

test("draw.io: o guia não promete o que o arquivo exportado não faz, e diz cada perda medida", async () => {
  const { losses, total } = await measure();
  const said = new Set(GUIDE_LOSSES.flatMap(([, lines]) => lines.flatMap(([, keys]) => keys)));
  assert.deepEqual(
    { semFrase: [...losses].filter((l) => !said.has(l)), semPerda: [...said].filter((l) => !losses.has(l)) },
    { semFrase: [], semPerda: [] },
    `${total} conferências no XML`,
  );
  // O trecho inteiro, da primeira linha de `## Exportar` sobre o draw.io até a imagem: uma frase a mais, numa promessa ou
  // numa tabela, reprova.
  const flat = (text) => text.replace(/\s+/g, " ").trim();
  const between = (from, to) => GUIDE.slice(GUIDE.indexOf(from), GUIDE.indexOf(to, GUIDE.indexOf(from)));
  assert.equal(flat(between("- **draw.io:**", "- **Visio")), flat(EXPORT));
  assert.equal(flat(between("### O que pode se perder", "### Imagem")), flat(guideText()), guideText());
});
