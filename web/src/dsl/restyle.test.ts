// Sistema de estilos (#18): trocar uma chave repinta sem mover nós nem grupos, o código
// acompanha, e os rótulos têm contraste AA nos dois temas e nos três modos de cor.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { hub, loops, random, scattered } from "../../test/diagrams.ts";
import { darkColor } from "../engine/dark.ts";
import { toSceneElement } from "../engine/draw.ts";
import { INK, PAPER, ROLE_COLORS } from "./colors.ts";
import { compileDiagram } from "./compile.ts";
import type { SceneElement } from "./decompile.ts";
import { STYLE_PRESETS, aspectsOf, codeFromScene, parseCode, restyleScene, styleFromScene, withStyle, type StyleChange } from "./index.ts";
import { returnEdges } from "./layout.ts";
import { arc, resolveStyle, roundCorners } from "./restyle.ts";


type El = SceneElement & Record<string, any>;

const fixture = (name: string) => readFileSync(new URL(`../../test/fixtures/${name}`, import.meta.url), "utf8");
const SOURCE = fixture("arquitetura.dsl");

const scene = async (source: string): Promise<El[]> => {
  const { elements } = await compileDiagram(parseCode(source).diagram, source);
  return elements.map(toSceneElement) as unknown as El[];
};
const apply = (elements: El[], change: StyleChange) => {
  const { patches, files } = restyleScene(elements, change);
  return { elements: elements.map((e) => ({ ...e, ...patches.get(e.id) })) as El[], patches, files };
};
const get = (elements: El[], id: string) => elements.find((e) => e.id === id)!;

/** O que não pode sair do lugar: quadrados e caixas de grupo, com as etiquetas e os ícones. */
const anchors = (elements: El[]) =>
  elements
    .filter((e) => ["node", "group", "gpill", "gname", "icon"].includes((e.customData?.dsl as any)?.k))
    .map((e) => [e.id, e.x, e.y, e.width, e.height]);

const KEYS = {
  color: ["strong", "outline", "pastel"],
  finish: ["sketch", "clean"],
  font: ["mono", "handwritten", "inter"],
  connector: ["straight", "arc", "elbow"],
  text: ["m", "l", "s"],
} as const;

test("trocar qualquer chave repinta sem mover nós nem grupos, e o código acompanha", async () => {
  const before = await scene(SOURCE);
  let now = before;
  for (const [key, values] of Object.entries(KEYS)) {
    for (const value of values) {
      const out = apply(now, { style: { [key]: value } as never });
      assert.ok(out.patches.size > 0, `${key}: ${value} não mudou nada`);
      now = out.elements;
      assert.deepEqual(anchors(now), anchors(before), `${key}: ${value} moveu`);
      assert.equal(styleFromScene(now)![key as keyof typeof KEYS], value);
      const code = codeFromScene(now)!;
      assert.equal(parseCode(code).diagram.style[key as keyof typeof KEYS], value, code);
      // Os comentários do texto escrito continuam.
      assert.match(code, /^\/\//m);
      // Repetir o valor em vigor não mexe em nada.
      assert.equal(restyleScene(now, { style: { [key]: value } as never }).patches.size, 0, `${key}: ${value} repetido`);
    }
  }
});

test("aplicar o código com o estilo dá o mesmo desenho que escolher no painel", async () => {
  const chosen = { color: "strong", finish: "sketch", font: "handwritten", connector: "arc", text: "l" } as const;
  const panel = apply(await scene(SOURCE), { style: chosen }).elements;
  const code = await scene(withStyle(SOURCE, chosen));
  const paint = (list: El[]) =>
    list.map((e) => [e.id, e.x, e.y, e.width, e.height, e.strokeColor, e.backgroundColor, e.fontFamily, e.fontSize, e.roughness, e.fileId, e.points]);
  assert.deepEqual(paint(panel), paint(code));
});

test("cada modo de cor pinta quadrado, ícone e grupo", async () => {
  const base = await scene(SOURCE);
  const strong = apply(base, { style: { color: "strong" } });
  assert.equal(get(strong.elements, "dsl-n-db").backgroundColor, ROLE_COLORS.dados.stroke);
  assert.equal(get(strong.elements, "dsl-n-db-icon").fileId, `dsl-icon-database-${PAPER.slice(1)}`);
  assert.ok(strong.files.some((f) => f.id === `dsl-icon-database-${PAPER.slice(1)}`));
  assert.equal(get(strong.elements, "dsl-g-g2").strokeWidth, 1.5);
  const outline = apply(base, { style: { color: "outline" } }).elements;
  assert.equal(get(outline, "dsl-n-db").backgroundColor, PAPER);
  assert.equal(get(outline, "dsl-g-g2").backgroundColor, "transparent");
  assert.equal(get(outline, "dsl-g-g2").strokeStyle, "dashed");
});

test("conectores: reto liga por uma linha, arco curva, e voltar a cotovelo devolve a rota", async () => {
  const base = await scene(SOURCE);
  const arrows = (list: El[]) => list.filter((e) => e.type === "arrow").map((e) => [e.id, e.x, e.y, e.points]);
  const straight = apply(base, { style: { connector: "straight" } }).elements;
  for (const id of ["dsl-e-0", "dsl-e-1", "dsl-e-2", "dsl-e-3"]) assert.equal((get(straight, id).points as unknown[]).length, 2, id);
  // Tracejado continua tracejado.
  assert.equal(get(straight, "dsl-e-4").strokeStyle, "dashed");
  const curved = apply(straight, { style: { connector: "arc" } }).elements;
  assert.ok((get(curved, "dsl-e-4").points as unknown[]).length > 10);
  assert.deepEqual(arrows(apply(curved, { style: { connector: "elbow" } }).elements), arrows(base));
});

test("reto com um nó no caminho continua dando a volta", async () => {
  const base = await scene("a [icone: cubo]\nb [icone: cubo]\nc [icone: cubo]\na > b\nb > c\nc > a : volta");
  const out = apply(base, { style: { connector: "straight" } }).elements;
  assert.equal((get(out, "dsl-e-0").points as unknown[]).length, 2);
  assert.deepEqual(get(out, "dsl-e-2").points, get(base, "dsl-e-2").points);
  assert.equal(get(out, "dsl-e-2-label").y, get(base, "dsl-e-2-label").y);
});

test("conectores depois de mover um nó: a linha parte de onde o nó está", async () => {
  const base = await scene("a [icone: cubo]\nb [icone: cubo]\na > b : x");
  const moved = base.map((e) => (e.id.startsWith("dsl-n-b") ? { ...e, y: (e.y as number) + 200 } : e));
  const out = apply(moved, { style: { connector: "straight" } }).elements;
  const arrow = get(out, "dsl-e-0");
  const [, end] = arrow.points as [number, number][];
  const b = get(out, "dsl-n-b");
  assert.ok((arrow.y as number) + end[1] > (b.y as number) - 3, "chega no quadrado movido");
  // De volta ao cotovelo, a rota antiga não vale: sai uma nova entre os dois.
  const elbow = get(apply(out, { style: { connector: "elbow" } }).elements, "dsl-e-0");
  assert.ok((elbow.points as unknown[]).length > 2);
  // Ida e volta na mesma ligação fica em duas linhas separadas.
  const both = apply(await scene("a\nb\na > b\nb > a"), { style: { connector: "straight" } }).elements;
  assert.notEqual(get(both, "dsl-e-0").y, get(both, "dsl-e-1").y);
});

test("laço sem rota guardada (desenho antigo): a linha fica como está", async () => {
  const base = await scene("a\nb\na > b\na > a");
  const old = base.map((e) => (e.id === "dsl-e-1" ? { ...e, customData: { dsl: { k: "edge", i: 1, from: "a", to: "a" } } } : e));
  assert.equal(restyleScene(old, { style: { connector: "arc" } }).patches.get("dsl-e-1")?.points, undefined);
});

test("trocar o papel repinta quadrado e ícone no modo de cor do quadro, num passo só", async () => {
  const strong = apply(await scene(SOURCE), { style: { color: "strong" } }).elements;
  const out = apply(strong, { role: { ids: ["dsl-n-db", "dsl-n-db-icon", "dsl-n-db-label"], role: "seguranca" } });
  assert.equal(get(out.elements, "dsl-n-db").backgroundColor, ROLE_COLORS.seguranca.stroke);
  assert.equal(get(out.elements, "dsl-n-db").customData!.role, "seguranca");
  assert.match(codeFromScene(out.elements)!, /db "Postgres" \[icone: banco, papel: seguranca\]/);
  const pastel = apply(await scene(SOURCE), { role: { ids: ["dsl-n-db"], role: "destaque" } });
  assert.equal(get(pastel.elements, "dsl-n-db-icon").fileId, `dsl-icon-database-${ROLE_COLORS.destaque.stroke.slice(1)}`);
});

test("elemento feito à mão com papel acompanha o modo de cor; sem papel, fica", async () => {
  const hand: El[] = [
    { id: "box", type: "rectangle", strokeColor: INK, backgroundColor: "transparent", customData: { role: "dados" } },
    { id: "boxt", type: "text", containerId: "box", strokeColor: INK },
    { id: "free", type: "text", strokeColor: INK, customData: { role: "mensageria" } },
    { id: "line", type: "line", strokeColor: INK, customData: { role: "servico" } },
    { id: "plain", type: "rectangle", strokeColor: INK, backgroundColor: "transparent" },
  ];
  const all = [...(await scene("a")), ...hand];
  const out = apply(all, { style: { color: "strong" } }).elements;
  assert.equal(get(out, "box").backgroundColor, ROLE_COLORS.dados.ink);
  assert.equal(get(out, "boxt").strokeColor, PAPER);
  assert.equal(get(out, "free").strokeColor, ROLE_COLORS.mensageria.ink);
  assert.equal(get(out, "line").strokeColor, ROLE_COLORS.servico.stroke);
  assert.deepEqual(get(out, "plain"), hand[4]);
});

test("trocar o papel repinta só o escolhido e as partes dele", async () => {
  const hand: El[] = [
    { id: "solto", type: "rectangle", strokeColor: INK, backgroundColor: "transparent" },
    { id: "outro", type: "rectangle", strokeColor: "#123456", backgroundColor: "#654321", customData: { role: "dados" } },
  ];
  // Cores postas à mão num nó e num grupo do diagrama.
  const all = [...(await scene(SOURCE)), ...hand].map((e) =>
    ["dsl-n-db", "dsl-g-g2"].includes(e.id) ? { ...e, strokeColor: "#ff0000", backgroundColor: "#00ff00", strokeWidth: 4 } : e,
  );
  assert.deepEqual([...restyleScene(all, { role: { ids: ["solto"], role: "servico" } }).patches.keys()], ["solto"]);
  // Escolher uma parte do nó vale para o nó inteiro, e só para ele.
  const out = restyleScene(all, { role: { ids: ["dsl-n-app-label"], role: "destaque" } });
  assert.ok([...out.patches.keys()].every((id) => id.startsWith("dsl-n-app")), [...out.patches.keys()].join());
  assert.equal(out.patches.get("dsl-n-app")!.backgroundColor, ROLE_COLORS.destaque.soft);
});

test("trocar o papel de um conector do código pinta a linha, e a cor segue no modo de cor", async () => {
  const base = await scene(SOURCE);
  const out = apply(base, { role: { ids: ["dsl-e-0", "dsl-e-0-pill", "dsl-e-0-label"], role: "seguranca" } });
  assert.equal(get(out.elements, "dsl-e-0").strokeColor, ROLE_COLORS.seguranca.stroke);
  assert.equal(get(out.elements, "dsl-e-0-label").strokeColor, get(base, "dsl-e-0-label").strokeColor);
  assert.deepEqual([...out.patches.keys()].filter((id) => !id.startsWith("dsl-e-0")), []);
  assert.equal(get(apply(out.elements, { style: { color: "strong" } }).elements, "dsl-e-0").strokeColor, ROLE_COLORS.seguranca.stroke);
});

const boxOf = (e: El) => ({ x: e.x as number, y: e.y as number, width: e.width as number, height: e.height as number });
const overlaps = (a: ReturnType<typeof boxOf>, b: ReturnType<typeof boxOf>) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
/** Nome de cada nó que a reta de algum trecho de `arrow` atravessa. */
const struck = (arrow: El, names: El[]) => {
  const points = (arrow.points as [number, number][]).map(([x, y]) => [x + (arrow.x as number), y + (arrow.y as number)]);
  return names.filter((name) => {
    const b = boxOf(name);
    return points.slice(1).some(([x2, y2], i) => {
      const [x1, y1] = points[i];
      return Array.from({ length: 201 }, (_, k) => k / 200).some((t) => {
        const x = x1 + (x2 - x1) * t;
        const y = y1 + (y2 - y1) * t;
        return x > b.x + 0.5 && x < b.x + b.width - 0.5 && y > b.y + 0.5 && y < b.y + b.height - 0.5;
      });
    });
  });
};

const CROWDED = (direction: string) => `estilo direcao: ${direction}
grupo "Auth" {
  a "Servico de Autenticacao" [icone: cubo]
  f "Fila de Mensagens Morta" [icone: fila]
  c "Caixa de um nome bem comprido mesmo"
  d "Outra caixa de nome comprido"
}
p "Proxy" [icone: escudo]
p > a : um
p > f
p > c
p > d
a > p : volta`;

test("em qualquer tipo e tamanho de texto, o nome não alcança o vizinho nem passa da caixa", async () => {
  for (const direction of ["direita", "baixo"]) {
    const base = await scene(CROWDED(direction));
    for (const font of KEYS.font) {
      for (const text of KEYS.text) {
        const list = apply(base, { style: { font, text } }).elements;
        const names = list.filter((e) => (e.customData?.dsl as any)?.k === "nlabel");
        const tiles = list.filter((e) => (e.customData?.dsl as any)?.k === "node");
        const where = `${direction} ${font} ${text}`;
        for (const name of names) {
          const id = (name.customData!.dsl as any).id;
          const own = get(list, `dsl-n-${id}`);
          for (const other of [...names, ...tiles]) {
            if (other === name || (other.customData!.dsl as any).id === id) continue;
            assert.ok(!overlaps(boxOf(name), boxOf(other)), `${where}: ${id} × ${other.id}`);
          }
          if (!(own.customData!.dsl as any).icon) {
            assert.ok(name.x! >= own.x! && (name.x as number) + (name.width as number) <= (own.x as number) + (own.width as number), `${where}: ${id} passa da caixa`);
          }
        }
      }
    }
  }
});

test("o conector reto não risca nome que o cotovelo não risca, com o texto em qualquer tamanho", async () => {
  const sources = [
    ...["direita", "baixo", "esquerda", "cima"].map(CROWDED),
    'estilo direcao: baixo\np "Proxy" [icone: escudo]\nx "Banco de dados principal" [icone: banco]\ny "Fila" [icone: fila]\nz "Cache distribuído" [icone: disco]\np > x\np > y\np > z',
  ];
  for (const source of sources) {
    const base = await scene(source);
    // Na ordem de quem clica: o conector primeiro, o texto depois.
    let straightList = apply(base, { style: { connector: "straight" } }).elements;
    let elbowList = base;
    for (const change of [{}, { text: "l" }, { font: "handwritten" }, { font: "mono" }] as const) {
      straightList = apply(straightList, { style: change }).elements;
      elbowList = apply(elbowList, { style: change }).elements;
      const names = (list: El[]) => list.filter((e) => (e.customData?.dsl as any)?.k === "nlabel");
      for (const arrow of straightList.filter((e) => e.type === "arrow")) {
        const byElbow = new Set(struck(get(elbowList, arrow.id), names(elbowList)).map((n) => n.id));
        const hit = struck(arrow, names(straightList)).map((n) => n.id).filter((id) => !byElbow.has(id));
        assert.deepEqual(hit, [], `${source.split("\n")[0]} ${JSON.stringify(change)} ${arrow.id}`);
      }
    }
  }
  // Para baixo, a reta sai de baixo do nome da origem (o quadrado vai até y + 44).
  const down = apply(await scene("estilo direcao: baixo\np \"Proxy\" [icone: escudo]\nx [icone: banco]\np > x"), { style: { connector: "straight" } }).elements;
  const name = get(down, "dsl-n-p-label");
  assert.equal((get(down, "dsl-e-0").points as unknown[]).length, 2);
  assert.ok((get(down, "dsl-e-0").y as number) >= (name.y as number) + (name.height as number));
});

test("ir a G e voltar devolve os nomes exatamente onde o compilador os pôs", async () => {
  // Como no canvas, que leva o diagrama para o meio da tela: coordenadas com mais de uma casa.
  const base = (await scene(SOURCE)).map((e) => ({ ...e, x: (e.x as number) + 188.25, y: (e.y as number) + 41.375 }));
  const back = apply(apply(base, { style: { text: "l", font: "mono" } }).elements, { style: { text: "s", font: "inter" } }).elements;
  const names = (list: El[]) => list.filter((e) => (e.customData?.dsl as any)?.k === "nlabel").map((e) => [e.id, e.x, e.y, e.width, e.height]);
  names(back).forEach((row, i) => row.forEach((v, k) => (k ? assert.ok(Math.abs((v as number) - (names(base)[i][k] as number)) < 1e-6, `${row[0]} ${v} ${names(base)[i][k]}`) : null)));
});

test("seta feita à mão entre dois nós mantém o traçado", async () => {
  const hand: El = { id: "mao", type: "arrow", x: 0, y: 0, points: [[0, 0], [30, 40], [90, 10]], startBinding: { elementId: "dsl-n-a" }, endBinding: { elementId: "dsl-n-b" } };
  const all = [...(await scene("a\nb")), hand];
  for (const connector of ["arc", "straight", "elbow"] as const) assert.equal(restyleScene(all, { style: { connector } }).patches.get("mao"), undefined);
});

test("estilo desconhecido no arquivo vale o padrão; sem diagrama não há painel", () => {
  assert.deepEqual(resolveStyle({ color: "neon", text: 3 } as never), resolveStyle(undefined));
  assert.equal(styleFromScene([{ id: "x", type: "rectangle" }]), null);
  assert.equal(restyleScene([{ id: "x", type: "rectangle" }], { style: { color: "strong" } }).patches.size, 0);
});

test("parte de um diagrama sem o documento passa a guardar o estilo escolhido", async () => {
  const pasted = (await scene("a\nb")).filter((e) => e.id.startsWith("dsl-n-b"));
  const out = apply(pasted, { style: { color: "strong" } }).elements;
  assert.equal(styleFromScene(out)!.color, "strong");
  assert.equal(codeFromScene(out), "estilo cor: forte\n\nb\n");
});

test("código com as chaves novas: troca o valor escrito ou completa o bloco; com erro, volta igual", () => {
  assert.equal(withStyle("estilo { cor: pastel }\na", { color: "strong", text: "l" }), "estilo { cor: forte, texto: g }\na");
  assert.equal(withStyle("a // fica", { color: "outline" }), "estilo cor: contorno\na // fica");
  assert.equal(withStyle("style color: pastel\nnode", { color: "strong" }), "style color: strong\nnode");
  assert.equal(withStyle("a >", { color: "strong" }), "a >");
  // Mermaid sai convertido, com a chave.
  assert.match(withStyle("flowchart LR\n a --> b", { color: "strong" }), /^estilo .*cor: forte/);
});

test("cotovelo tem cantos de 6 px e o arco não muda as pontas", () => {
  const route: [number, number][] = [[0, 0], [100, 0], [100, 100]];
  const rounded = roundCorners(route);
  assert.deepEqual(rounded[1], [94, 0]);
  assert.deepEqual(rounded.at(-2), [100, 6]);
  for (const points of [rounded, arc(route), arc([[0, 0], [0, -30], [100, -30], [100, 0]])]) {
    assert.deepEqual(points[0], [0, 0]);
    assert.equal(points.at(-1)![0], 100);
  }
});

// ---------------------------------------------------------------- contraste

type Rgb = [number, number, number];
const rgb = (hex: string): [Rgb, number] => [
  [0, 2, 4].map((i) => parseInt(hex.slice(1 + i, 3 + i), 16) / 255) as Rgb,
  hex.length === 9 ? parseInt(hex.slice(7), 16) / 255 : 1,
];
const over = (under: Rgb, hex: string): Rgb => {
  if (hex === "transparent") return under;
  const [color, alpha] = rgb(hex);
  return under.map((c, i) => color[i] * alpha + c * (1 - alpha)) as Rgb;
};
const luminance = (c: Rgb) => {
  const [r, g, b] = c.map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: Rgb, b: Rgb) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

test("contraste AA dos rótulos nos dois temas e nos três modos de cor", async () => {
  const roles = Object.keys(ROLE_COLORS) as (keyof typeof ROLE_COLORS)[];
  const word = { externo: "externo", servico: "servico", seguranca: "seguranca", dados: "dados", mensageria: "mensageria", destaque: "destaque" };
  // Para cada papel: grupo, grupo dentro, nó com ícone e caixa sem ícone, os dois com legenda, e
  // conexões com rótulo.
  const source = roles
    .map((r, i) => `grupo "F${i}" papel: ${word[r]} {\n grupo "D${i}" {\n  n${i} [icone: cubo, legenda: primeira]\n  c${i} "Caixa" [legenda: segunda]\n }\n}\nn${i} > c${i} : rótulo`)
    .join("\n");
  const base = await scene(source);
  const worst: string[] = [];
  let checked = 0;
  let captions = 0;
  for (const color of KEYS.color) {
    const list = color === "pastel" ? base : apply(base, { style: { color } }).elements;
    // O que está por baixo de cada texto, na ordem em que o canvas pinta.
    const under = (text: El, paint: (color: string) => string): Rgb => {
      const k = (text.customData!.dsl as any).k;
      let at = rgb(paint(PAPER))[0];
      const inside = (e: El) =>
        text.x! >= e.x! && text.y! >= e.y! && (text.x as number) + (text.width as number) <= (e.x as number) + (e.width as number) + 0.5 && (text.y as number) < (e.y as number) + (e.height as number);
      if (k === "nlabel" || k === "ncaption") {
        for (const e of list) if (["group", "node"].includes((e.customData!.dsl as any).k) && inside(e)) at = over(at, paint(e.backgroundColor as string));
      } else at = over(at, paint(get(list, text.id.replace(/-(name|label)$/, "-pill")).backgroundColor as string));
      return at;
    };
    for (const text of list.filter((e) => e.type === "text")) {
      // No escuro, cada cor é a que o canvas pinta (`engine/dark.ts`), composta na mesma ordem.
      for (const [theme, paint] of [["claro", (c: string) => c], ["escuro", darkColor]] as const) {
        const back = under(text, paint);
        const front = over(back, paint(text.strokeColor as string));
        const ratio = contrast(front, back);
        checked++;
        if ((text.customData!.dsl as any).k === "ncaption") captions++;
        if (ratio < 4.5) worst.push(`${color} ${theme} ${text.id} ${text.strokeColor} ${ratio.toFixed(2)}`);
      }
    }
  }
  assert.ok(checked > 100);
  assert.equal(captions, roles.length * 2 * KEYS.color.length * 2);
  assert.deepEqual(worst, []);
});

type Rect = { x: number; y: number; width: number; height: number };
type XY = [number, number];

/** O trecho, inclinado ou não, passa por dentro do retângulo (1 px de tolerância na borda). */
const through = ([x1, y1]: XY, [x2, y2]: XY, r: Rect) => {
  let from = 0;
  let to = 1;
  for (const [p, q] of [[x1 - x2, x1 - r.x - 1], [x2 - x1, r.x + r.width - 1 - x1], [y1 - y2, y1 - r.y - 1], [y2 - y1, r.y + r.height - 1 - y1]]) {
    if (p === 0) {
      if (q < 0) return false;
    } else if (p < 0) from = Math.max(from, q / p);
    else to = Math.min(to, q / p);
  }
  return from < to;
};

/** O que cada linha de volta do desenho cruza e não devia: nós (quadrado e nome) e nomes alheios. */
const crossings = (elements: El[]) => {
  const dsl = (e: El) => (e.customData?.dsl ?? {}) as Record<string, any>;
  const arrows = elements.filter((e) => dsl(e).k === "edge").sort((a, b) => dsl(a).i - dsl(b).i);
  const back = returnEdges({ edges: arrows.map(dsl) } as never);
  const nodes = elements.filter((e) => ["node", "nlabel", "ncaption"].includes(dsl(e).k));
  const names = elements.filter((e) => ["gpill", "epill"].includes(dsl(e).k));
  const found: string[] = [];
  arrows.forEach((arrow, i) => {
    if (!back[i]) return;
    const { from, to } = dsl(arrow);
    const others = [...nodes.filter((n) => dsl(n).id !== from && dsl(n).id !== to), ...names.filter((n) => dsl(n).edge !== arrow.id)];
    const points = (arrow.points as XY[]).map(([x, y]): XY => [(arrow.x as number) + x, (arrow.y as number) + y]);
    for (let k = 1; k < points.length; k++) {
      for (const other of others) if (through(points[k - 1], points[k], other as unknown as Rect)) found.push(`${from} > ${to} cruza ${other.id}`);
    }
  });
  return [...new Set(found)];
};

const GROUP_NAME = `p "Proxy"
grupo "Um grupo de nome bem comprido mesmo, de ponta a ponta" {
  c "C"
}
a "Auth" [icone: cubo]
p > c
c > a
a > p : volta`;

const BENT: Record<string, string> = {
  "issue #67": 'p "Proxy" [icone: escudo]\ngrupo "G" {\n  a "Auth" [icone: cubo]\n  c "Caixa C"\n  d "Caixa D"\n}\np > a\np > c\np > d\na > p : volta',
  "nome de grupo no caminho": GROUP_NAME,
  "30 laços num nó": loops(30),
  "hub com 100 voltas": hub(100),
  "sorteio de 300 nós e 600 ligações": scattered(300, 600),
  ...Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`sorteado ${i + 1}`, random(i + 1)])),
};

for (const connector of ["arc", "straight"] as const) {
  test(`conector ${connector}: a ligação de volta não cruza nó nem nome alheio`, async () => {
    for (const direction of ["right", "left", "down", "up"] as const) {
      for (const [name, source] of Object.entries(BENT)) {
        const d = parseCode(source).diagram;
        d.style = { direction, connector };
        const { elements } = await compileDiagram(d, source);
        assert.deepEqual(crossings(elements.map(toSceneElement) as unknown as El[]), [], `${name} ${direction}`);
      }
    }
  });
}

test("conector arco: a volta livre continua curva, e a que cruzaria fica no desvio arredondado", async () => {
  const free = apply(await scene("a\nb\na > b\nb > a"), { style: { connector: "arc" } }).elements;
  assert.equal((get(free, "dsl-e-1").points as unknown[]).length, 25);
  const blocked = await scene(`estilo {\n  direcao: cima\n}\n${BENT["issue #67"]}`);
  const out = apply(blocked, { style: { connector: "arc" } }).elements;
  const points = get(out, "dsl-e-3").points as unknown[];
  assert.ok(points.length > 4 && points.length !== 25, "cantos arredondados, não uma curva só");
  assert.deepEqual(crossings(out), []);
});

test("arco ou reto num desenho com nó movido: nenhuma ligação some, e voltar ao cotovelo vale", async () => {
  const base = await scene("p\na\nb\nc\np > a\np > b\np > c\nb > p : volta");
  // O nó `c` vai para cima da rota de volta: nenhuma linha livre, vale o cotovelo arredondado.
  const moved = base.map((e) => (e.id.startsWith("dsl-n-c") ? { ...e, x: (get(base, "dsl-n-b").x as number) - 20, y: (get(base, "dsl-n-b").y as number) - 30 } : e));
  for (const connector of ["arc", "straight"] as const) {
    const out = apply(moved, { style: { connector } }).elements;
    assert.ok((get(out, "dsl-e-3").points as unknown[]).length >= 2);
    assert.ok(Number.isFinite(get(out, "dsl-e-3-label").x));
  }
});

test("com arco, o nome que muda de fonte volta a conferir o caminho", async () => {
  const arced = apply(await scene(SOURCE), { style: { connector: "arc" } }).elements;
  const bigger = apply(arced, { style: { text: "l", font: "handwritten" } }).elements;
  assert.deepEqual(crossings(bigger), []);
});

test("estilos prontos (#423): trocar de estilo não move nó nem grupo, grava as cinco chaves e reabre marcado", async () => {
  const before = await scene(SOURCE);
  let now = before;
  for (const preset of [...STYLE_PRESETS, STYLE_PRESETS[0]]) {
    // Como o painel: a paleta do Alto contraste entra com o estilo dele e sai com qualquer outro.
    const palette = preset.palette ? { palette: preset.palette } : styleFromScene(now)?.palette === "contraste" ? { palette: undefined } : {};
    const out = apply(now, { style: { ...preset.style, ...palette } });
    now = out.elements;
    assert.deepEqual(anchors(now), anchors(before), `${preset.name} moveu`);
    // Reabrir o desenho lê o estilo da cena: as cinco chaves são as do estilo escolhido.
    assert.deepEqual(aspectsOf(styleFromScene(now)!), preset.style, preset.name);
    assert.deepEqual(aspectsOf(parseCode(codeFromScene(now)!).diagram.style as never), preset.style, preset.name);
  }
  // Os seis são combinações distintas, e só o Alto contraste (#425) pede a paleta.
  assert.equal(new Set(STYLE_PRESETS.map((p) => JSON.stringify(p.style))).size, 6);
  assert.deepEqual(STYLE_PRESETS.filter((p) => p.palette).map((p) => p.id), ["alto-contraste"]);
  assert.equal(styleFromScene(now)!.palette, undefined);
});
