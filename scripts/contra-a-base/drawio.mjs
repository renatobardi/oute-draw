// "Contra a base" da exportação `.drawio` (#554): o exportador da base (OUTE_BASE) e o desta árvore lado a lado, sobre
// o mesmo desenho, sem servidor. Na raiz do repositório, com `npm ci` feito em `web/` nas duas árvores:
//   OUTE_BASE=<checkout da base> [OUTE_SEMENTE=<n>] node scripts/contra-a-base/drawio.mjs compara|carga
//
// compara: sorteia (OUTE_SEMENTE) OUTE_OPERACOES operações (3.000, se não disser) num desenho: criar forma, texto
// solto, texto preso, seta, linha, traço livre, quadro e imagem; mover, redimensionar, apagar, desfazer, duplicar,
// agrupar, escrever, pintar, girar e reabrir o `.drawio` exportado. Os textos têm Enter no começo e no fim, muitas
// linhas, entrelinhas diferentes e largura fixa. Depois de cada uma, compara o arquivo que as duas escrevem. Só duas
// células podem diferir, porque a #554 manda mudar:
//   - o texto solto novo (estilo e valor), uma por texto. Nele se mede onde o draw.io desenha cada linha, na base e no
//     PR, contra o canvas (na largura fixa, a primeira, com o draw.io quebrando em um número de linhas sorteado). O PR
//     nunca pode ficar mais longe que a base;
//   - o texto solto que veio de um arquivo e mudou: só a altura, que agora acompanha o canvas.
// carga: desenhos de 30 mil elementos (textos soltos, setas com nome, no mesmo lugar ou espalhados, texto enorme): o
// tempo de exportar, e o de cada árvore importar o mesmo arquivo do PR.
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

const blank = (line) => !/[^ \t\r\f]/.test(line);
const attr = (line, name) => new RegExp(` ${name}="([^"]*)"`).exec(line)?.[1];
const unescape = (text) => text.replace(/&#10;/g, "\n").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");

/**
 * Onde o draw.io desenha o meio de cada linha de uma célula, a contar do alto dela (`mxText.getSpacing`, draw.io 33.0.9,
 * com o `baseSpacingTop` 5 do `Graph.js`). O `<br>` do fim não faz linha; `wrapped` é a quebra dele, na largura fixa.
 */
const drawn = (cell, wrapped) => {
  const style = new Map(attr(cell, "style").split(";").map((part) => part.split("=")));
  const value = unescape(attr(cell, "value") ?? attr(cell, "label") ?? "");
  const wrapper = /^<div style="line-height:([0-9.]+)">([\s\S]*)<\/div>$/.exec(value);
  const lines = (wrapper ? wrapper[2] : value).split("<br>");
  const count = wrapped ?? (lines.length > 1 && blank(lines.at(-1)) ? lines.length - 1 : lines.length);
  const line = Number(wrapper?.[1] ?? 1.2) * Number(style.get("fontSize") ?? 12);
  const extra = Number(style.get("spacingTop") ?? 0);
  const start = style.get("verticalAlign") === "top" ? 2 + extra + 5 : Number(attr(cell, "height")) / 2 + extra / 2 - (count * line) / 2;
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

if (mode === "compara") {
  const { readDrawio } = await load(here, "drawio-read.ts");
  const { importPage } = await load(here, "drawio-import.ts");
  const total = Number(process.env.OUTE_OPERACOES ?? 3000);
  let elements = [];
  let files = { ...FILES };
  const history = [];
  const kinds = new Map();
  let differences = 0;
  let [measured, retyped] = [0, 0];
  let farthest = { base: 0, pr: 0 };
  for (let n = 0; n < total; n++) {
    const live = elements.filter((e) => !e.isDeleted);
    const roll = random();
    const op = !live.length || roll < 0.35 ? `criar ${any(Object.keys(CREATE))}` : any(["mover", "redimensionar", "apagar", "desfazer", "duplicar", "agrupar", "escrever", "pintar", "girar", "reabrir", "recomeçar"]);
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
    } else if (op === "escrever") change((e) => (e.type === "text" ? { ...words(), ...(e.containerId ? { containerId: e.containerId } : {}) } : {}));
    else if (op === "pintar") change(() => ({ strokeColor: any(COLORS), backgroundColor: any(COLORS) }));
    else if (op === "girar") change(() => ({ angle: any([0, 0.5, Math.PI / 2]) }));
    else if (op === "reabrir") {
      // Um desenho enorme não passa do limite de entrada: aí começa outro.
      try {
        const [page] = await readDrawio(new TextEncoder().encode(write.pr({ elements, files, title: "t" })));
        const back = importPage(page);
        elements = back.elements;
        files = { ...FILES, ...Object.fromEntries(back.files.map((f) => [f.id, f])) };
      } catch (error) {
        console.log(`operação ${n + 1}: reabrir falhou: ${error.message}`);
        differences++;
        elements = [];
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
    const [was, now] = [base.split("\n"), pr.split("\n")];
    const wrong = [];
    if (was.length !== now.length) wrong.push("os arquivos têm células a mais ou a menos");
    const changed = was.flatMap((cell, k) => (cell === now[k] ? [] : [[cell, now[k]]]));
    // O texto solto novo muda o estilo; o que veio de um arquivo, não.
    const newOnes = changed.filter(([a, b]) => attr(a, "style") !== attr(b, "style"));
    if (newOnes.length !== fresh.length) wrong.push(`${newOnes.length} textos soltos mudaram de estilo, e há ${fresh.length} novos`);
    else
      for (const [k, [a, b]] of newOnes.entries()) {
        const el = fresh[k];
        const plain = (cell) => cell.replace(/ (value|label|style)="[^"]*"/g, "");
        if (plain(a) !== plain(b)) wrong.push("o texto solto novo mudou além do estilo e do valor");
        const wrapped = el.autoResize === false ? int(1, (el.text ?? "").split("\n").length + 3) : undefined;
        const [inBase, after] = [distance(a, el, wrapped), distance(b, el, wrapped)];
        measured++;
        farthest = { base: Math.max(farthest.base, inBase), pr: Math.max(farthest.pr, after) };
        if (after > inBase + 0.01) wrong.push(`${JSON.stringify(el.text.slice(0, 20))} fonte ${el.fontSize}: ${after.toFixed(1)} px do canvas, e ${inBase.toFixed(1)} px na base`);
      }
    for (const [a, b] of changed.filter(([a, b]) => attr(a, "style") === attr(b, "style"))) {
      retyped++;
      const el = alive.find((e) => e.customData?.drawio?.id === attr(b, "id") && e.customData.drawio.part === "main");
      const flat = (cell) => cell.replace(/ height="[^"]*"/, "");
      if (flat(a) !== flat(b) || el?.type !== "text" || el.customData.drawio.text === el.originalText) wrong.push("célula de arquivo mudou sem o texto mudar, ou mudou além da altura");
    }
    if (wrong.length) {
      differences++;
      console.log(`operação ${n + 1} (${op}): ${wrong.join("; ")}`);
      elements = [];
    }
  }
  console.log(`textos soltos novos medidos: ${measured}; o mais longe do canvas: ${farthest.base.toFixed(1)} px na base, ${farthest.pr.toFixed(1)} px no PR`);
  console.log(`textos de arquivo com a altura acompanhando o texto mudado: ${retyped}`);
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
console.log(`oute-carga: 30 mil elementos e um texto de 1,6 milhão de letras, ${worst.base.toFixed(2)} s na base, ${worst.pr.toFixed(2)} s no PR`);
process.exit(worst.pr > 10 ? 1 : 0);
