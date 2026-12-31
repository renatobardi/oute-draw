// "Contra a base" da exportação `.drawio` (#554): o exportador da base (OUTE_BASE) e o desta árvore lado a lado, sobre
// o mesmo desenho, sem servidor. Na raiz do repositório, com `npm ci` feito em `web/` nas duas árvores:
//   OUTE_BASE=<checkout da base> [OUTE_SEMENTE=<n>] node scripts/contra-a-base/drawio.mjs compara|carga
//
// compara: sorteia (OUTE_SEMENTE) OUTE_OPERACOES operações (3.000, se não disser) num desenho: criar forma, texto
// solto, texto preso, seta, linha, traço livre, quadro e imagem; mover, redimensionar, apagar, desfazer, duplicar,
// agrupar, escrever, pintar, girar, reabrir o `.drawio` exportado e abrir um arquivo de fora, com textos em caixa
// própria (mais baixa ou mais alta que o texto, girada, com margem, dentro de grupo). Os textos têm Enter no começo e
// no fim, muitas linhas, entrelinhas diferentes e largura fixa. Depois de cada uma, compara o arquivo que as duas
// escrevem. Só duas células podem diferir, porque a #554 manda mudar:
//   - o texto solto novo (estilo e valor), uma por texto. Nele se mede onde o draw.io desenha cada linha, na base e no
//     PR, contra o canvas (na largura fixa, a primeira, com o draw.io quebrando em um número de linhas sorteado), e onde
//     o texto volta quando cada árvore reabre o próprio arquivo (os quatro cantos). O PR nunca pode ficar mais longe
//     que a base. Na cópia de um texto de arquivo muda também a posição da célula: a base a punha onde o arquivo tinha o
//     original, deslocada; o PR a põe na caixa da cópia, e isso é conferido;
//   - o texto solto que veio de um arquivo e mudou de texto ou de tamanho aqui: sai como um novo, na caixa do canvas.
//     Nele se medem, na base e no PR: o tamanho da célula, que tem de ser maior que zero; onde o draw.io desenha cada
//     linha, com a caixa, a margem e o giro da célula, contra o canvas; e onde o texto volta quando cada árvore reabre
//     o próprio arquivo (os quatro cantos da caixa, já girada). O PR nunca pode ficar mais longe que a base.
// Quando o original de uma cópia foi apagado, o passo não é medido (o motivo está no código).
// Toda abertura passa pelo `settleImported` da própria árvore, como no editor, com um motor de mentira
// (`web/test/motor.mjs`, a regra da biblioteca) que mede outra largura e, na largura fixa, outras linhas:
//   - cada arquivo de fora é aberto nas duas árvores, e cada texto solto é medido contra onde o draw.io o desenha. O PR
//     nunca pode ficar mais longe que a base;
//   - nos textos soltos novos, o ponto do alinhamento, no alto, tem de voltar onde estava também com outra largura.
// carga: desenhos de 30 mil elementos (textos soltos, setas com nome, no mesmo lugar ou espalhados, texto enorme): o
// tempo de exportar, e o de cada árvore importar o mesmo arquivo do PR: o máximo de textos de uma página e o máximo de
// linhas em branco que cabe num arquivo.
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const mode = process.argv[2];
const baseDir = process.env.OUTE_BASE;
if (!baseDir || !["compara", "carga"].includes(mode)) {
  console.error("uso: OUTE_BASE=<checkout da base> [OUTE_SEMENTE=<n>] node scripts/contra-a-base/drawio.mjs compara|carga");
  process.exit(2);
}
const here = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const load = async (dir, file) => import(pathToFileURL(resolve(dir, "web/src/formats", file)).href);
const write = { base: (await load(baseDir, "drawio-write.ts")).writeDrawio, pr: (await load(here, "drawio-write.ts")).writeDrawio };

let seed = Number(process.env.OUTE_SEMENTE ?? 1) >>> 0;
const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32;
const int = (from, to) => from + Math.floor(random() * (to - from + 1));
const any = (list) => list[Math.floor(random() * list.length)];

const WORDS = ["POST /pedido", "valida", "201", "QQQQQ OOOOO", "duas\nlinhas", "fim\n", "dois\n\n", "espaço\n  ", "\ncomeço", "a\n\nb", Array.from({ length: 12 }, (_, k) => `l${k}`).join("\n"), "A & <B> \"C\"", "日本語のラベル", "@@@@ %%%%", "", "seta   com   espaços", "x".repeat(300)];
const COLORS = ["#1c1917", "#ddedff", "transparent", "#e03131"];
let made = 0;
const element = (type, extra = {}) => ({
  id: `e${++made}`,
  type,
  x: int(-500, 1500),
  y: int(-500, 1500),
  width: int(1, 300),
  height: int(1, 200),
  angle: 0,
  strokeColor: any(COLORS),
  backgroundColor: "transparent",
  strokeWidth: any([1, 1.25, 2, 4]),
  strokeStyle: any(["solid", "dashed", "dotted"]),
  opacity: any([100, 60]),
  groupIds: [],
  ...extra,
});
const words = (extra = {}) => {
  const text = any(WORDS);
  const fontSize = any([10, 11, 16, 36]);
  const lineHeight = any([1.15, 1.25, 1.35]);
  return { text, originalText: text, fontSize, lineHeight, fontFamily: any([3, 6, 8]), textAlign: any(["left", "center", "right"]), verticalAlign: any(["top", "middle"]), height: text.split("\n").length * fontSize * lineHeight, ...extra };
};
const points = (n) => [[0, 0], ...Array.from({ length: n }, () => [int(-200, 300), int(-200, 300)])];

const CREATE = {
  forma: () => [element(any(["rectangle", "ellipse", "diamond"]), { backgroundColor: any(COLORS), roundness: any([null, { type: 3 }]) })],
  texto: () => [element("text", words({ autoResize: any([true, true, false, undefined]) }))],
  preso: () => {
    const box = element(any(["rectangle", "ellipse", "diamond"]));
    return [box, element("text", words({ containerId: box.id }))];
  },
  seta: (live) => {
    const shapes = live.filter((e) => ["rectangle", "ellipse", "diamond"].includes(e.type));
    const bind = () => (shapes.length && random() < 0.6 ? { elementId: any(shapes).id } : null);
    const arrow = element("arrow", { points: points(int(1, 3)), startBinding: bind(), endBinding: bind(), startArrowhead: any([null, "bar"]), endArrowhead: any(["triangle", "arrow", null]) });
    return random() < 0.5 ? [arrow, element("text", words({ containerId: arrow.id }))] : [arrow];
  },
  linha: () => [element("line", { points: random() < 0.5 ? [[0, 0], [60, 0], [30, 50], [0, 0]] : points(int(1, 2)) })],
  traco: () => [element("freedraw", { points: points(int(2, 6)) })],
  quadro: () => [element("frame", { name: any(WORDS) })],
  imagem: () => [element("image", { fileId: "f1" })],
};
const FILES = { f1: { id: "f1", mimeType: "image/png", dataURL: "data:image/png;base64,iVBORw0KGgo=", created: 1 } };

// Um arquivo de fora: textos soltos em caixa própria, que o texto pode passar, uma forma com nome e uma seta.
const FILE_WORDS = ["Confirma o pagamento do pedido", "e avisa a loja", "Paga", "POST /pedido", "A & B", "um texto bem mais comprido que a caixa dele"];
const xmlAttr = (text) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;").replace(/\n/g, "&#10;");
let opened = 0;
const foreignFile = () => {
  const n = ++opened;
  const geometry = (w, h) => `<mxGeometry x="${int(-300, 600)}" y="${int(-300, 600)}" width="${w}" height="${h}" as="geometry"/>`;
  const grouped = random() < 0.4;
  const cells = grouped ? [`<mxCell id="f${n}g" value="" style="group" vertex="1" parent="1">${geometry(600, 400)}</mxCell>`] : [];
  for (let k = int(1, 5); k > 0; k--) {
    const html = random() < 0.7;
    const value = Array.from({ length: any([1, 1, 2, 3, 6]) }, () => any(FILE_WORDS)).join(html ? "<br>" : "\n");
    const style = ["text", html ? "html=1" : "", "strokeColor=none", "fillColor=none", `align=${any(["left", "center", "right"])}`, `verticalAlign=${any(["top", "middle", "bottom"])}`, random() < 0.5 ? "whiteSpace=wrap" : "", `fontSize=${any([10, 12, 20])}`, any(["", "", "rotation=30", "rotation=90", "rotation=180"]), any(["", "", "spacing=10", "spacingTop=6;spacingBottom=3", "spacingLeft=4"])];
    cells.push(`<mxCell id="f${n}t${k}" value="${xmlAttr(value)}" style="${style.filter(Boolean).join(";")};" vertex="1" parent="${grouped && random() < 0.5 ? `f${n}g` : "1"}">${geometry(int(20, 300), int(5, 200))}</mxCell>`);
  }
  cells.push(`<mxCell id="f${n}s" value="Loja" style="rounded=1;whiteSpace=wrap;html=1;" vertex="1" parent="1">${geometry(120, 60)}</mxCell>`);
  cells.push(`<mxCell id="f${n}e" value="vai" style="endArrow=classic;html=1;" edge="1" parent="1" source="f${n}s"><mxGeometry relative="1" as="geometry"><mxPoint x="700" y="700" as="targetPoint"/></mxGeometry></mxCell>`);
  return `<mxfile><diagram id="p" name="p"><mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/>${cells.join("")}</root></mxGraphModel></diagram></mxfile>`;
};

const blank = (line) => !/[^ \t\r\f]/.test(line);
const attr = (line, name) => new RegExp(` ${name}="([^"]*)"`).exec(line)?.[1];
const unescape = (text) => text.replace(/&#10;/g, "\n").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
const styleOf = (cell) => new Map(attr(cell, "style").split(";").map((part) => part.split("=")));

/**
 * Onde o draw.io desenha o meio de cada linha de uma célula, a contar do alto dela (`mxText.getSpacing`, draw.io 33.0.9,
 * com o `baseSpacingTop` 5 e o `baseSpacingBottom` 1 do `Graph.js`). O `<br>` do fim não faz linha; `wrapped` é a quebra
 * dele, na largura fixa. Sem `html=1` a linha é a do texto puro.
 */
const drawn = (cell, wrapped) => {
  const style = styleOf(cell);
  const value = unescape(attr(cell, "value") ?? attr(cell, "label") ?? "");
  const wrapper = /^<div style="line-height:([0-9.]+)">([\s\S]*)<\/div>$/.exec(value);
  const lines = (wrapper ? wrapper[2] : value).split(style.get("html") === "1" ? "<br>" : "\n");
  const count = wrapped ?? (lines.length > 1 && blank(lines.at(-1)) ? lines.length - 1 : lines.length);
  const line = Number(wrapper?.[1] ?? 1.2) * Number(style.get("fontSize") ?? 12);
  const top = Number(style.get("spacing") ?? 2) + Number(style.get("spacingTop") ?? 0);
  const bottom = Number(style.get("spacing") ?? 2) + Number(style.get("spacingBottom") ?? 0);
  const height = Number(attr(cell, "height"));
  const align = style.get("verticalAlign");
  const start = align === "top" ? top + 5 : align === "bottom" ? height - bottom - 1 - count * line : height / 2 + (top - bottom) / 2 - (count * line) / 2;
  return (k) => start + (k + 0.5) * line;
};

/** A maior distância, em px, entre as linhas no draw.io e no canvas. `top`: onde o canvas começa, a contar da célula. */
const distance = (cell, el, wrapped, top = 0) => {
  const at = drawn(cell, wrapped);
  const lines = (el.text ?? "").split("\n");
  const line = (el.lineHeight ?? 1.25) * el.fontSize;
  const seen = el.autoResize === false ? [0] : lines.flatMap((text, k) => (blank(text) ? [] : [k]));
  return Math.max(0, ...seen.map((k) => Math.abs(at(k) - top - (k + 0.5) * line)));
};

// ---------------------------------------------------------------- texto de arquivo mudado aqui

const side = (box, align) => (align === "left" ? box.x : align === "right" ? box.x + box.width : box.x + box.width / 2);
/** Um ponto da caixa, `down` px abaixo do alto e do lado do alinhamento, depois do giro em volta do meio dela. */
const placed = (box, align, angle, down) => {
  const [cx, cy] = [box.x + box.width / 2, box.y + box.height / 2];
  const [dx, dy] = [side(box, align) - cx, box.y + down - cy];
  return [cx + dx * Math.cos(angle) - dy * Math.sin(angle), cy + dx * Math.sin(angle) + dy * Math.cos(angle)];
};
/** A caixa de uma célula na página: a do arquivo, somada à dos grupos em que está. O tamanho vem com o sinal do arquivo. */
const boxIn = (cells, id) => {
  const cell = cells.get(id);
  const box = { x: Number(attr(cell, "x") ?? 0), y: Number(attr(cell, "y") ?? 0), width: Number(attr(cell, "width")), height: Number(attr(cell, "height")) };
  for (let parent = cells.get(attr(cell, "parent")); parent?.includes(' vertex="1"'); parent = cells.get(attr(parent, "parent"))) {
    box.x += Number(attr(parent, "x") ?? 0);
    box.y += Number(attr(parent, "y") ?? 0);
  }
  return box;
};
/** A maior distância, em px, entre cada linha do texto no canvas e a mesma linha no draw.io, com caixa, margem e giro. */
const farInDrawio = (cells, id, el, wrapped) => {
  const cell = cells.get(id);
  const style = styleOf(cell);
  const at = drawn(cell, wrapped);
  const box = boxIn(cells, id);
  const align = ["left", "right"].includes(style.get("align")) ? style.get("align") : "center";
  const angle = (Number(style.get("rotation") ?? 0) * Math.PI) / 180;
  const line = (el.lineHeight ?? 1.25) * el.fontSize;
  const seen = el.autoResize === false ? [0] : (el.originalText ?? "").split("\n").flatMap((text, k) => (blank(text) ? [] : [k]));
  return Math.max(0, ...seen.map((k) => {
    const [there, here] = [placed(box, align, angle, at(k)), placed(el, el.textAlign, el.angle, (k + 0.5) * line)];
    return Math.hypot(there[0] - here[0], there[1] - here[1]);
  }));
};
/** Os quatro cantos de um texto, depois do giro em volta do meio da caixa dele. */
const corners = (el) => [0, el.height].flatMap((down) => ["left", "right"].map((align) => placed(el, align, el.angle, down)));
/** A maior distância entre um canto do texto antes de exportar e o mesmo canto depois de reaberto. */
const farReopened = (back, el) => {
  if (!back) return Number.POSITIVE_INFINITY;
  const [there, here] = [corners(back), corners(el)];
  return Math.max(...here.map((corner, k) => Math.hypot(there[k][0] - corner[0], there[k][1] - corner[1])));
};
const turn = (angle) => ((((angle * 180) / Math.PI) % 360) + 360) % 360;

if (mode === "compara") {
  const { readDrawio } = await load(here, "drawio-read.ts");
  const { importPage } = await load(here, "drawio-import.ts");
  const reader = { base: { read: (await load(baseDir, "drawio-read.ts")).readDrawio, page: (await load(baseDir, "drawio-import.ts")).importPage }, pr: { read: readDrawio, page: importPage } };
  const { fakeEngine } = await import(pathToFileURL(resolve(here, "web/test/motor.mjs")).href);
  const openers = { base: (await load(baseDir, "../engine/open.ts")).createOpeners, pr: (await load(here, "../engine/open.ts")).createOpeners };
  /** O que o editor mostra: os elementos da página depois de o motor os medir, com a largura `factor` vezes a estimada. */
  const settled = (who, elements, factor = 1, extra = 0) => openers[who](fakeEngine(factor, extra)).settleImported(elements);
  /** Cada árvore reabre o próprio arquivo; o que ela não lê volta vazio. Com `factor`, o motor mede de novo. */
  const reopened = async (who, xml, factor) => {
    try {
      const [page] = await reader[who].read(new TextEncoder().encode(xml));
      const { elements: read } = reader[who].page(page);
      return factor ? await settled(who, read, factor) : read;
    } catch {
      return [];
    }
  };
  /** A maior distância, em px, entre cada linha de um texto de um arquivo de fora no draw.io e a mesma linha no editor. */
  const farForeign = (cells, id, el, extra) => {
    const cell = cells.get(id);
    const style = styleOf(cell);
    const wraps = el.autoResize === false;
    const lines = el.text.split("\n").length + (wraps ? extra : 0);
    const at = drawn(cell, wraps ? lines : undefined);
    const align = ["left", "right"].includes(style.get("align")) ? style.get("align") : "center";
    // A caixa da célula, andada para o lado pelas margens do draw.io (`spacing` e as de cada lado).
    const side = (name) => Number(style.get("spacing") ?? 2) + Number(style.get(name) ?? 0);
    const box = boxIn(cells, id);
    const shift = align === "left" ? side("spacingLeft") : align === "right" ? -side("spacingRight") : (side("spacingLeft") - side("spacingRight")) / 2;
    const angle = (Number(style.get("rotation") ?? 0) * Math.PI) / 180;
    return Math.max(...Array.from({ length: lines }, (_, k) => {
      // Primeiro a margem, depois o giro em volta do meio da célula.
      const [cx, cy] = [box.x + box.width / 2, box.y + box.height / 2];
      const [px, py] = placed(box, align, 0, at(k));
      const there = [cx + (px + shift - cx) * Math.cos(angle) - (py - cy) * Math.sin(angle), cy + (px + shift - cx) * Math.sin(angle) + (py - cy) * Math.cos(angle)];
      const here = placed(el, el.textAlign, el.angle, ((k + 0.5) * el.height) / lines);
      return Math.hypot(there[0] - here[0], there[1] - here[1]);
    }));
  };
  const total = Number(process.env.OUTE_OPERACOES ?? 3000);
  let elements = [];
  let files = { ...FILES };
  const outside = { count: 0, worse: 0, excess: 0, base: 0, pr: 0, moved: 0 };
  const remeasured = { count: 0, base: 0, pr: 0 };
  const history = [];
  const kinds = new Map();
  let differences = 0;
  let measured = 0;
  let copied = 0;
  let reused = 0;
  const fresher = { count: 0, base: 0, pr: 0 };
  let farthest = { base: 0, pr: 0 };
  const redone = { count: 0, rotated: 0, nothing: { base: 0, pr: 0 }, drawio: { base: 0, pr: 0 }, reopened: { base: 0, pr: 0 }, worse: { drawio: 0, reopened: 0 } };
  for (let n = 0; n < total; n++) {
    const live = elements.filter((e) => !e.isDeleted);
    const roll = random();
    const op = !live.length || roll < 0.35 ? `criar ${any(Object.keys(CREATE))}` : any(["mover", "redimensionar", "apagar", "desfazer", "duplicar", "agrupar", "escrever", "escrever", "pintar", "girar", "reabrir", "abrir", "abrir", "recomeçar"]);
    const before = elements;
    const target = any(live);
    const change = (fn) => (elements = elements.map((e) => (e.id === target.id ? { ...e, ...fn(e) } : e)));
    if (op.startsWith("criar ")) elements = [...elements, ...CREATE[op.slice(6)](live)];
    else if (op === "mover") {
      const [dx, dy] = [int(-200, 200), int(-200, 200)];
      const together = new Set([target.id, ...live.filter((e) => e.containerId === target.id || (target.groupIds[0] && e.groupIds.includes(target.groupIds[0]))).map((e) => e.id)]);
      elements = elements.map((e) => (together.has(e.id) ? { ...e, x: e.x + dx, y: e.y + dy } : e));
    } else if (op === "redimensionar") change((e) => (e.type === "text" ? { width: int(10, 400) } : { width: int(1, 400), height: int(1, 300) }));
    else if (op === "apagar") elements = elements.map((e) => (e.id === target.id || e.containerId === target.id ? { ...e, isDeleted: true } : e));
    else if (op === "desfazer") elements = history.pop() ?? elements;
    else if (op === "duplicar") elements = [...elements, { ...target, id: `e${++made}`, x: target.x + 10, y: target.y + 10 }];
    else if (op === "agrupar") {
      const group = `g${++made}`;
      const chosen = new Set([target.id, any(live).id]);
      elements = elements.map((e) => (chosen.has(e.id) ? { ...e, groupIds: target.groupIds.length ? [] : [group] } : e));
    } else if (op === "escrever")
      change((e) => {
        if (e.type !== "text") return {};
        if (e.containerId) return { ...words(), containerId: e.containerId };
        if (!e.customData?.drawio) return words();
        // O texto de arquivo fica com a entrelinha que tinha, como no editor, e não fica vazio: o canvas o apagaria.
        const text = any(WORDS.filter(Boolean));
        const fontSize = any([10, 11, 16, 36]);
        return { text, originalText: text, fontSize, textAlign: any(["left", "center", "right"]), height: text.split("\n").length * fontSize * e.lineHeight };
      });
    else if (op === "pintar") change(() => ({ strokeColor: any(COLORS), backgroundColor: any(COLORS) }));
    else if (op === "girar") change(() => ({ angle: any([0, 0.5, Math.PI / 2]) }));
    else if (op === "reabrir") {
      // Um desenho enorme não passa do limite de entrada: aí começa outro.
      try {
        const [page] = await readDrawio(new TextEncoder().encode(write.pr({ elements, files, title: "t" })));
        const back = importPage(page);
        elements = await settled("pr", back.elements);
        files = { ...FILES, ...Object.fromEntries(back.files.map((f) => [f.id, f])) };
      } catch (error) {
        console.log(`operação ${n + 1}: reabrir falhou: ${error.message}`);
        differences++;
        elements = [];
      }
    } else if (op === "abrir") {
      const xml = foreignFile();
      const cells = new Map(xml.match(/<mxCell [^>]*?\/>|<mxCell [\s\S]*?<\/mxCell>/g).map((cell) => [attr(cell, "id"), cell]));
      const [factor, extra] = [any([0.6, 1, 1.6]), any([0, 0, 1])];
      const shown = {};
      for (const who of ["base", "pr"]) {
        const [page] = await reader[who].read(new TextEncoder().encode(xml));
        shown[who] = await settled(who, reader[who].page(page).elements, factor, extra);
      }
      elements = shown.pr;
      for (const el of elements.filter((e) => e.type === "text" && !e.containerId && e.customData?.drawio?.part === "main")) {
        const id = el.customData.drawio.id;
        const old = shown.base.find((e) => e.type === "text" && e.customData?.drawio?.id === id && e.customData.drawio.part === "main");
        const [inBase, after] = [farForeign(cells, id, old, extra), farForeign(cells, id, el, extra)];
        outside.count++;
        outside.base = Math.max(outside.base, inBase);
        outside.pr = Math.max(outside.pr, after);
        if (Math.abs(after - inBase) > 0.01) outside.moved++;
        outside.excess = Math.max(outside.excess, after - inBase);
        if (after > inBase + 0.01) {
          outside.worse++;
          console.log(`operação ${n + 1}, ${id}, motor ${factor} e ${extra} linha(s) a mais: aberto a ${after.toFixed(1)} px do draw.io, e ${inBase.toFixed(1)} px na base; ${attr(cells.get(id), "style")} ${attr(cells.get(id), "width")}x${attr(cells.get(id), "height")} ${JSON.stringify(unescape(attr(cells.get(id), "value")))}`);
          differences++;
        }
      }
    } else [elements, files] = [[], { ...FILES }];
    if (op !== "desfazer") history.push(before);
    if (history.length > 20) history.shift();
    // Desenho que só cresce deixa o sorteio lento sem provar mais.
    if (elements.length > 150) elements = [];
    kinds.set(op.split(" ")[0], (kinds.get(op.split(" ")[0]) ?? 0) + 1);

    const source = { elements, files, title: "desenho <&>" };
    const [base, pr] = [write.base(source), write.pr(source)];
    // Texto solto novo para o exportador: o que não é nome de outro elemento nem a célula que veio de um arquivo (a
    // cópia de uma delas é nova).
    const alive = elements.filter((e) => !e.isDeleted);
    const ids = new Set(alive.map((e) => e.id));
    const mains = new Map();
    for (const e of alive) if (e.customData?.drawio?.part === "main" && !mains.has(e.customData.drawio.id)) mains.set(e.customData.drawio.id, e);
    const fresh = alive.filter((e) => {
      const meta = e.customData?.drawio;
      if (e.type !== "text" || (e.containerId && ids.has(e.containerId))) return false;
      return meta?.part === "main" ? mains.get(meta.id) !== e : !(meta && mains.has(meta.id));
    });
    // Texto solto de arquivo que mudou de texto ou de tamanho aqui: o PR o escreve como um novo, na caixa do canvas.
    const changedHere = alive.filter((e) => {
      const meta = e.customData?.drawio;
      if (e.type !== "text" || meta?.part !== "main" || mains.get(meta.id) !== e || !meta.cell) return false;
      const near = (a, b) => Math.abs(a - b) < 0.01;
      return meta.text !== e.originalText || !near(meta.snap.width, e.width) || !near(meta.snap.height, e.height);
    });
    // Apagado o original e viva a cópia, as duas árvores podem dar o id dele a um elemento novo: aí a célula de um id
    // não é a do texto que o carrega, e o passo não é medido.
    const gone = new Set(elements.filter((e) => e.isDeleted && e.customData?.drawio).map((e) => e.customData.drawio.id));
    if ([...mains.keys()].some((id) => gone.has(id))) {
      reused++;
      continue;
    }
    const rewritten = new Set(changedHere.map((e) => e.customData.drawio.id));
    const [was, now] = [base.split("\n"), pr.split("\n")];
    const wrong = [];
    const back = fresh.length || changedHere.length ? { base: await reopened("base", base), pr: await reopened("pr", pr) } : {};
    const factor = any([0.6, 0.85, 1.3, 1.6]);
    const other = fresh.length ? { base: await reopened("base", base, factor), pr: await reopened("pr", pr, factor) } : {};
    if (was.length !== now.length) wrong.push("os arquivos têm células a mais ou a menos");
    const changed = was.flatMap((cell, k) => (cell === now[k] ? [] : [[cell, now[k]]]));
    const newOnes = changed.filter(([, b]) => !rewritten.has(attr(b, "id")));
    if (newOnes.length !== fresh.length) wrong.push(`${newOnes.length} células mudaram além dos textos de arquivo mudados aqui, e há ${fresh.length} textos soltos novos`);
    else
      for (const [k, [a, b]] of newOnes.entries()) {
        const el = fresh[k];
        const copy = !!el.customData?.drawio;
        /** A célula sem o que pode mudar: o estilo e o valor e, na cópia, a posição. */
        const plain = (cell) => {
          const rest = cell.replace(/ (value|label|style)="[^"]*"/g, "");
          if (!copy) return rest;
          return rest.replace(/<mxGeometry x="[^"]*" y="[^"]*"/, "<mxGeometry");
        };
        if (attr(a, "style") === attr(b, "style")) wrong.push("célula mudou sem ser texto solto novo nem texto de arquivo mudado aqui");
        if (plain(a) !== plain(b)) wrong.push("o texto solto novo mudou além do estilo e do valor");
        if (copy) {
          const box = boxIn(new Map(now.map((cell) => [attr(cell, "id"), cell])), attr(b, "id"));
          if (["x", "y", "width", "height"].some((key) => Math.abs(box[key] - el[key]) > 0.001)) wrong.push(`a cópia saiu em ${box.x}, ${box.y}, e está em ${el.x}, ${el.y}`);
          copied++;
        }
        const wrapped = el.autoResize === false ? int(1, (el.text ?? "").split("\n").length + 3) : undefined;
        const [inBase, after] = [distance(a, el, wrapped), distance(b, el, wrapped)];
        measured++;
        farthest = { base: Math.max(farthest.base, inBase), pr: Math.max(farthest.pr, after) };
        if (after > inBase + 0.01) wrong.push(`${JSON.stringify(el.text.slice(0, 20))} fonte ${el.fontSize}: ${after.toFixed(1)} px do canvas, e ${inBase.toFixed(1)} px na base`);
        // Texto sem letra não volta como texto, em nenhuma das duas.
        if (!/\S/.test(el.originalText)) continue;
        const again = {};
        for (const who of ["base", "pr"]) again[who] = farReopened(back[who].find((e) => e.type === "text" && e.customData?.drawio?.id === attr(b, "id") && e.customData.drawio.part === "main"), el);
        fresher.count++;
        for (const who of ["base", "pr"]) fresher[who] = Math.max(fresher[who], Number.isFinite(again[who]) ? again[who] : 0);
        if (again.pr > again.base + 0.01 || again.pr > 0.5) wrong.push(`${JSON.stringify(el.text.slice(0, 20))} fonte ${el.fontSize}, entrelinha ${el.lineHeight}: reaberto, a ${again.pr.toFixed(1)} px de onde estava, e ${again.base.toFixed(1)} px na base`);
        // Com o motor medindo outra largura: o lado do alinhamento, no alto, é o que não anda.
        const moved = {};
        for (const who of ["base", "pr"]) {
          const found = other[who].find((e) => e.type === "text" && e.customData?.drawio?.id === attr(b, "id") && e.customData.drawio.part === "main");
          const [there, here] = [found ? placed(found, found.textAlign, found.angle, 0) : [Infinity, Infinity], placed(el, el.textAlign, el.angle, 0)];
          moved[who] = Math.hypot(there[0] - here[0], there[1] - here[1]);
          remeasured[who] = Math.max(remeasured[who], Number.isFinite(moved[who]) ? moved[who] : 0);
        }
        remeasured.count++;
        if (moved.pr > moved.base + 0.01 || moved.pr > 0.5) wrong.push(`${JSON.stringify(el.text.slice(0, 20))} fonte ${el.fontSize}, motor ${factor}: reaberto, a ${moved.pr.toFixed(1)} px de onde estava, e ${moved.base.toFixed(1)} px na base`);
      }
    if (changedHere.length) {
      const cells = { base: new Map(was.map((cell) => [attr(cell, "id"), cell])), pr: new Map(now.map((cell) => [attr(cell, "id"), cell])) };
      for (const el of changedHere) {
        const id = el.customData.drawio.id;
        const about = `${JSON.stringify(el.originalText.slice(0, 20))} (${id})`;
        const wrapped = el.autoResize === false ? int(1, el.originalText.split("\n").length + 3) : undefined;
        const far = { drawio: {}, reopened: {} };
        redone.count++;
        if (el.angle) redone.rotated++;
        for (const who of ["base", "pr"]) {
          const box = boxIn(cells[who], id);
          if (!(box.width > 0 && box.height > 0)) redone.nothing[who]++;
          const found = back[who].find((e) => e.type === "text" && e.customData?.drawio?.part === "main" && e.customData.drawio.id === id);
          far.drawio[who] = farInDrawio(cells[who], id, el, wrapped);
          far.reopened[who] = farReopened(found, el);
          for (const kind of ["drawio", "reopened"]) redone[kind][who] = Math.max(redone[kind][who], Number.isFinite(far[kind][who]) ? far[kind][who] : 0);
          if (who === "base") continue;
          if (!(box.width > 0 && box.height > 0)) wrong.push(`${about}: célula de ${box.width} × ${box.height}`);
          if (!found) wrong.push(`${about}: reaberto, o texto não voltou`);
          else {
            if ((found.autoResize === false) !== (el.autoResize === false)) wrong.push(`${about}: reaberto, a largura fixa virou ${found.autoResize === false}`);
            if (Math.abs(turn(found.angle) - turn(el.angle)) > 0.01) wrong.push(`${about}: reaberto, o giro virou ${turn(found.angle)}`);
            if (found.originalText.split("\n").length !== el.originalText.split("\n").length) wrong.push(`${about}: reaberto, voltou com ${found.originalText.split("\n").length} linha(s)`);
          }
        }
        for (const [kind, where] of [["drawio", "no draw.io"], ["reopened", "reaberto"]]) {
          if (far[kind].pr > far[kind].base + 0.01) redone.worse[kind]++;
          if (far[kind].pr > far[kind].base + 0.01 || far[kind].pr > 0.5) wrong.push(`${about}: ${where}, a ${far[kind].pr.toFixed(1)} px do canvas, e ${far[kind].base.toFixed(1)} px na base`);
        }
      }
    }
    if (wrong.length) {
      differences++;
      console.log(`operação ${n + 1} (${op}): ${wrong.join("; ")}`);
      elements = [];
    }
  }
  console.log(`textos soltos novos medidos: ${measured}, ${copied} deles cópias de texto de arquivo; o mais longe do canvas: ${farthest.base.toFixed(1)} px na base, ${farthest.pr.toFixed(1)} px no PR`);
  console.log(`  reabertos: ${fresher.count}; o mais longe de onde estava: ${fresher.base.toFixed(1)} px na base, ${fresher.pr.toFixed(1)} px no PR`);
  console.log(`  reabertos com o motor medindo outra largura: ${remeasured.count}; o ponto do alinhamento andou até ${remeasured.base.toFixed(1)} px na base, ${remeasured.pr.toFixed(1)} px no PR`);
  console.log(`arquivos de fora abertos: ${opened}; textos soltos deles medidos nas duas árvores: ${outside.count}, ${outside.moved} em outro lugar que na base, ${outside.worse} mais longe que ela (no máximo ${outside.excess.toFixed(1)} px a mais); o mais longe do draw.io: ${outside.base.toFixed(1)} px na base, ${outside.pr.toFixed(1)} px no PR`);
  console.log(`textos de arquivo mudados aqui medidos: ${redone.count}, ${redone.rotated} deles girados`);
  console.log(`passos sem medida, com o original de uma cópia apagado: ${reused}`);
  console.log(`  célula de tamanho zero ou negativo: ${redone.nothing.base} na base, ${redone.nothing.pr} no PR`);
  console.log(`  o mais longe do canvas no draw.io: ${redone.drawio.base.toFixed(1)} px na base, ${redone.drawio.pr.toFixed(1)} px no PR; mais longe que a base: ${redone.worse.drawio}`);
  console.log(`  o mais longe de onde estava, reaberto: ${redone.reopened.base.toFixed(1)} px na base, ${redone.reopened.pr.toFixed(1)} px no PR; mais longe que a base: ${redone.worse.reopened}`);
  console.log(`por tipo: ${[...kinds].map(([kind, times]) => `${kind} ${times}`).join(", ")}`);
  console.log(`oute-compara: ${total} operações, ${differences} diferenças`);
  process.exit(differences ? 1 : 0);
}

const N = 10_000;
const SCENES = [
  ["no mesmo lugar", () => ({ x: 0, y: 0 })],
  ["espalhados", (k) => ({ x: (k % 100) * 300, y: Math.floor(k / 100) * 100 })],
];
const worst = { base: 0, pr: 0 };
for (const [name, at] of SCENES) {
  const elements = [];
  for (let k = 0; k < N; k++) {
    const arrow = element("arrow", { ...at(k), points: [[0, 0], [80, 0]] });
    elements.push(element("text", words({ ...at(k), autoResize: k % 2 === 0 })), arrow, element("text", words({ ...at(k), containerId: arrow.id })));
  }
  const huge = "palavra ".repeat(200_000);
  elements.push(element("text", words({ text: huge, originalText: huge })));
  const took = {};
  for (const [who, writer] of Object.entries(write)) {
    const run = () => {
      const start = performance.now();
      writer({ elements, files: FILES, title: "carga" });
      return (performance.now() - start) / 1000;
    };
    took[who] = Math.min(run(), run(), run());
    worst[who] = Math.max(worst[who], took[who]);
  }
  console.log(`${name}: ${took.base.toFixed(2)} s na base, ${took.pr.toFixed(2)} s no PR`);
}
// A importação, sobre o mesmo arquivo do PR: os textos presos no alto passam pela conta nova.
const { readDrawio, DRAWIO_LIMITS } = await load(here, "drawio-read.ts");
const readers = { base: (await load(baseDir, "drawio-import.ts")).importPage, pr: (await load(here, "drawio-import.ts")).importPage };
const lines = Array.from({ length: DRAWIO_LIMITS.cells - 2 }, (_, k) => element("text", words({ x: (k % 100) * 300, y: Math.floor(k / 100) * 200, text: "a\nb", originalText: "a\nb", height: 40 })));
const [page] = await readDrawio(new TextEncoder().encode(write.pr({ elements: lines, files: FILES, title: "carga" })));
const read = {};
for (const [who, reader] of Object.entries(readers)) {
  const run = () => {
    const start = performance.now();
    reader(page);
    return (performance.now() - start) / 1000;
  };
  read[who] = Math.min(run(), run(), run());
  worst[who] = Math.max(worst[who], read[who]);
}
console.log(`importar ${lines.length} textos presos no alto, o máximo de uma página: ${read.base.toFixed(2)} s na base, ${read.pr.toFixed(2)} s no PR`);
// A passagem pelo motor, com um de mentira: textos centralizados e no meio, os que o PR recoloca.
const { fakeEngine } = await import(pathToFileURL(resolve(here, "web/test/motor.mjs")).href);
const centred = { ...page, cells: page.cells.map((c) => (c.vertex ? { ...c, style: "text;html=1;strokeColor=none;fillColor=none;verticalAlign=middle;" } : c)) };
const passed = {};
for (const [who, dir] of [["base", baseDir], ["pr", here]]) {
  const { settleImported } = (await load(dir, "../engine/open.ts")).createOpeners(fakeEngine(1.3));
  const took = [];
  for (let times = 0; times < 3; times++) {
    const { elements } = readers[who](centred);
    const start = performance.now();
    await settleImported(elements);
    took.push((performance.now() - start) / 1000);
  }
  passed[who] = Math.min(...took);
  worst[who] = Math.max(worst[who], passed[who]);
}
console.log(`passar ${lines.length} textos centralizados pelo motor de mentira: ${passed.base.toFixed(2)} s na base, ${passed.pr.toFixed(2)} s no PR`);
// As linhas em branco que o PR devolve ao texto preso no alto: o maior texto de uma célula, só com elas, em tantas
// células quantas cabem num arquivo.
const empty = `<div style="line-height:1.25">a${"<br>".repeat(Math.floor((DRAWIO_LIMITS.label - 40) / 4))}</div>`.replace(/</g, "&lt;").replace(/"/g, "&quot;");
const many = Math.floor((DRAWIO_LIMITS.bytes * 0.9) / empty.length);
const cell = (k) => `<mxCell id="b${k}" value="${empty}" style="text;html=1;strokeColor=none;fillColor=none;verticalAlign=top;spacingTop=-7;whiteSpace=wrap;" vertex="1" parent="1"><mxGeometry x="${k}" y="${k}" width="60" height="30" as="geometry"/></mxCell>`;
const [blanks] = await readDrawio(new TextEncoder().encode(`<mxfile><diagram id="p" name="p"><mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/>${Array.from({ length: many }, (_, k) => cell(k)).join("")}</root></mxGraphModel></diagram></mxfile>`));
const kept = {};
for (const [who, reader] of Object.entries(readers)) {
  const run = () => {
    const start = performance.now();
    const texts = reader(blanks).elements;
    kept[who] = { seconds: Math.min(kept[who]?.seconds ?? Infinity, (performance.now() - start) / 1000), lines: texts.reduce((sum, el) => sum + el.text.split("\n").length, 0) };
  };
  for (let times = 0; times < 3; times++) run();
  worst[who] = Math.max(worst[who], kept[who].seconds);
}
console.log(`importar ${many} textos de ${empty.length} letras, quase só linhas em branco: ${kept.base.seconds.toFixed(2)} s na base (${kept.base.lines} linhas), ${kept.pr.seconds.toFixed(2)} s no PR (${kept.pr.lines} linhas)`);
console.log(`oute-carga: 30 mil elementos, um texto de 1,6 milhão de letras e ${many} textos só de linhas em branco, ${worst.base.toFixed(2)} s na base, ${worst.pr.toFixed(2)} s no PR`);
process.exit(worst.pr > 10 ? 1 : 0);
