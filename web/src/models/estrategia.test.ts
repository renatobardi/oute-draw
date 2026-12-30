// Os dez modelos de estratégia, arquitetura e decisão (#421). As regras gerais (código válido, sem cor escrita,
// 9 nós e 12 ligações por quadro, miniatura, ida e volta) estão em `catalog.test.ts`, `dsl/paste.test.ts` e
// `dsl/iso-modelos.test.ts`, que percorrem o catálogo inteiro. Aqui ficam as que só valem para estes.
import assert from "node:assert/strict";
import { before, test } from "node:test";

import { compileDiagram } from "../dsl/compile.ts";
import { parseCode, withStyle } from "../dsl/index.ts";
import { groupPill, layoutDiagram, type Box } from "../dsl/layout.ts";
import { layoutSwimlane } from "../dsl/swimlane.ts";
import { loadBrands, loadClouds } from "../dsl/packs.ts";
import { crosses, overlapping, segments, type Point } from "../dsl/route.ts";
import { ICON_WORDS } from "../dsl/vocab.ts";
import { toSceneElement } from "../engine/draw.ts";
import { filterModels } from "../gallery/search.ts";
import { CODE_STYLES } from "../gallery/style.ts";
import { MODELS } from "./index.ts";

const DEZ: Record<string, string> = {
  "arvore-oportunidades": "descobrir",
  "mapa-impacto": "planejar",
  "c4-componentes": "desenhar",
  "c4-implantacao": "entregar",
  "mapa-contextos": "desenhar",
  "arquitetura-eventos": "desenhar",
  "antes-depois": "decidir-proteger",
  "passo-a-passo": "construir",
  "dependencias-modulos": "construir",
  "branches-release": "entregar",
};
const IDS = Object.keys(DEZ);

before(async () => {
  await loadBrands();
  await loadClouds().catch(() => undefined);
});

const modelOf = (id: string) => {
  const m = MODELS.find((x) => x.id === id);
  assert.ok(m?.code, `${id}: sem modelo por código`);
  return m as typeof m & { code: string };
};
const diagramOf = (code: string) => {
  const r = parseCode(code);
  assert.deepEqual(r.errors, [], code);
  return r.diagram;
};
const layoutOf = (d: ReturnType<typeof diagramOf>) => (d.kind === "swimlane" ? layoutSwimlane(d) : layoutDiagram(d));
const withDirection = (code: string, direction: string) => code.replace(/^estilo direcao: .*$/m, `estilo direcao: ${direction}`);

test("os dez estão no catálogo, por código, cada um na etapa certa", () => {
  for (const [id, stage] of Object.entries(DEZ)) assert.equal(modelOf(id).stage, stage, id);
});

/** O que está errado nas setas do layout: sobre um nó, sobre um nome, ou numa volta grande. */
const arrowProblems = async (code: string, color: "pastel" | "strong" | "outline") => {
  const d = diagramOf(code);
  d.style.color = color;
  const l = await layoutOf(d);
  const out: string[] = [];
  d.edges.forEach((e, i) => {
    const { points, label } = l.edges[i];
    const others: [string, Box][] = [
      ...d.nodes.filter((n) => n.id !== e.from && n.id !== e.to).map((n) => [n.id, l.nodes[n.id]] as [string, Box]),
      // Na raia o nome da faixa fica fora do caminho por construção (`layoutSwimlane`), e não há pílula de grupo.
      ...(d.kind ? [] : d.groups.map((g) => [`grupo ${g.name}`, groupPill(l.groups[g.key], g.name)] as [string, Box])),
      ...l.edges.flatMap((o, j) => (j !== i && o.label ? [[`nome da ligação ${j}`, o.label] as [string, Box]] : [])),
    ];
    const where = `${e.from} > ${e.to}`;
    const segs = segments(points);
    for (const [name, box] of others) if (segs.some((s) => crosses(s, box))) out.push(`${where} cruza ${name}`);
    if (label) for (const [name, box] of [...others, ...[e.from, e.to].map((n) => [n, l.nodes[n]] as [string, Box])]) if (overlapping(label, box)) out.push(`${where}: nome em cima de ${name}`);
    const len = segs.reduce((n, [p, q]) => n + Math.abs(p[0] - q[0]) + Math.abs(p[1] - q[1]), 0);
    const [a, b] = [l.nodes[e.from], l.nodes[e.to]];
    const shortest = Math.abs(a.x + a.width / 2 - (b.x + b.width / 2)) + Math.abs(a.y + a.height / 2 - (b.y + b.height / 2));
    if (len - shortest > 300) out.push(`${where} dá uma volta de ${Math.round(len - shortest)} px`);
  });
  return out;
};

for (const color of ["pastel", "strong", "outline"] as const) {
  test(`cor ${color}: nos dez, nenhuma seta passa sobre nó ou nome, nem dá volta grande`, async () => {
    for (const id of IDS) assert.deepEqual(await arrowProblems(modelOf(id).code, color), [], id);
  });
}

/** O trecho passa por dentro da caixa (vale para trecho inclinado, dos conectores reto e arco). */
const cuts = ([x1, y1]: Point, [x2, y2]: Point, b: Box) => {
  let [t0, t1] = [0, 1];
  for (const [p, q] of [[x1 - x2, x1 - b.x], [x2 - x1, b.x + b.width - x1], [y1 - y2, y1 - b.y], [y2 - y1, b.y + b.height - y1]]) {
    if (p === 0) {
      if (q <= 0) return false;
    } else if (p < 0) t0 = Math.max(t0, q / p);
    else t1 = Math.min(t1, q / p);
  }
  return t0 < t1;
};
/** A folga para a ponta que encosta na borda de uma caixa. */
const inner = (b: Box): Box => ({ x: b.x + 1, y: b.y + 1, width: b.width - 2, height: b.height - 2 });

/** Os cinco estilos prontos e, fora deles, todo conector com todo tamanho de texto e letra do editor. A cor não entra: o teste seguinte mostra que ela não move nada. */
const STYLES = [
  ...CODE_STYLES.map((p) => p.style),
  ...(["elbow", "straight", "arc"] as const).flatMap((connector) =>
    (["s", "m", "l"] as const).flatMap((text) =>
      (["inter", "mono", "handwritten"] as const).map((font) => ({ connector, text, font, color: "pastel" as const, finish: "clean" as const })),
    ),
  ),
];

type Drawn = Box & { id: string; type: string; points?: Point[]; customData?: { dsl?: { k: string; id?: string; from?: string; to?: string; edge?: string } } };

test("nos dez, com cada estilo, nenhuma seta do desenho final passa sobre nó (quadrado, ícone, nome e legenda), nome de grupo ou nome de outra seta", async () => {
  const found = new Set<string>();
  for (const id of IDS) {
    for (const style of STYLES) {
      const code = withStyle(modelOf(id).code, style);
      const d = diagramOf(code);
      const scene = (await compileDiagram(d, code)).elements.map(toSceneElement) as unknown as Drawn[];
      const of = (kinds: string[]) => scene.filter((e) => kinds.includes(e.customData?.dsl?.k ?? ""));
      const arrows = of(["edge"]).filter((e) => e.type === "arrow");
      assert.equal(arrows.length, d.edges.length, `${id}: setas não achadas no desenho`);
      const nodes = of(["node", "icon", "nlabel", "ncaption"]);
      assert.ok(d.nodes.every((n) => nodes.some((b) => b.customData!.dsl!.id === n.id)), `${id}: nós não achados no desenho`);
      for (const a of arrows) {
        const { from, to } = a.customData!.dsl!;
        const line = segments(a.points!.map(([x, y]) => [a.x + x, a.y + y] as Point));
        const others = [
          ...nodes.filter((b) => b.customData!.dsl!.id !== from && b.customData!.dsl!.id !== to),
          ...of(["gpill"]),
          ...of(["epill", "elabel"]).filter((b) => b.customData!.dsl!.edge !== a.id),
        ];
        for (const b of others) if (line.some(([p, q]) => cuts(p, q, inner(b)))) found.add(`${id} (${style.connector}): ${from} > ${to} passa sobre ${b.id}`);
      }
    }
  }
  assert.deepEqual([...found], []);
});

test("nos dez, trocar a cor não move nenhum elemento nem ponto de seta, em nenhum conector", async () => {
  for (const id of IDS) {
    for (const connector of ["elbow", "straight", "arc"] as const) {
      const [pastel, ...rest] = await Promise.all(
        (["pastel", "strong", "outline"] as const).map(async (color) => {
          const code = withStyle(modelOf(id).code, { connector, color });
          const scene = (await compileDiagram(diagramOf(code), code)).elements.map(toSceneElement) as unknown as Drawn[];
          return scene.map((e) => [e.id, e.x, e.y, e.width, e.height, e.points]);
        }),
      );
      assert.ok(pastel.length > 0, id);
      for (const other of rest) assert.deepEqual(other, pastel, `${id} (${connector})`);
    }
  }
});

test("nos dez, do estilo só a direção vem escrita, e todo ícone é genérico", () => {
  const generic = new Set(ICON_WORDS.map(([id]) => id));
  for (const id of IDS) {
    const d = diagramOf(modelOf(id).code);
    assert.deepEqual(Object.keys(d.style).filter((k) => k !== "direction"), [], `${id}: estilo escrito valeria sobre o do time`);
    // `meta`, por exemplo, é lido como a marca Meta: só o nome genérico entra.
    for (const n of d.nodes) if (n.icon) assert.ok(generic.has(n.icon), `${id}: ${n.id} com o ícone ${n.icon}`);
  }
});

test("antes e depois: dois grupos, o de antes acima ou à esquerda do de depois, nas duas direções", async () => {
  for (const direction of ["direita", "baixo"]) {
    const d = diagramOf(withDirection(modelOf("antes-depois").code, direction));
    assert.deepEqual(d.groups.map((g) => g.name), ["Antes", "Depois"]);
    const l = await layoutDiagram(d);
    const [a, b] = d.groups.map((g) => l.groups[g.key]);
    assert.ok(!overlapping(a, b), `${direction}: os grupos se cobrem`);
    assert.ok(a.y + a.height <= b.y || a.x + a.width <= b.x, `${direction}: "Antes" não vem primeiro`);
  }
});

test("passo a passo: os passos são numerados de 1 ao último, descem na ordem das setas e cabem em 390 px", async () => {
  const d = diagramOf(modelOf("passo-a-passo").code);
  const next = new Map(d.edges.map((e) => [e.from, e.to]));
  let at: string | undefined = d.nodes.find((n) => !d.edges.some((e) => e.to === n.id))!.id;
  const chain: string[] = [];
  for (; at; at = next.get(at)) chain.push(at);
  assert.equal(chain.length, d.nodes.length);
  assert.ok(chain.length >= 4);
  const l = await layoutDiagram(d);
  chain.forEach((id, i) => {
    assert.ok(d.nodes.find((n) => n.id === id)!.label.startsWith(`${i + 1}. `), `o passo ${i + 1} não traz o número`);
    if (i) assert.ok(l.nodes[id].y > l.nodes[chain[i - 1]].y, `o passo ${i + 1} não desce do anterior`);
  });
  // Em fila, a 390 px o desenho ficava a 20% e ilegível.
  const boxes = Object.values(l.nodes);
  assert.ok(Math.max(...boxes.map((b) => b.x + b.width)) - Math.min(...boxes.map((b) => b.x)) <= 390, "o desenho é mais largo que o celular");
});

test("C4 implantação: grupos aninhados, e nenhuma seta sobre nome nas duas direções", async () => {
  const code = modelOf("c4-implantacao").code;
  assert.ok(diagramOf(code).groups.some((g) => g.parent !== null), "sem grupo dentro de grupo");
  for (const direction of ["direita", "baixo"]) assert.deepEqual(await arrowProblems(withDirection(code, direction), "pastel"), [], direction);
});

test("a busca acha cada um pelo nome e pelas palavras, sem acento nem caixa, e o que já era achado continua", () => {
  const find = (q: string) => filterModels(MODELS, q).map((m) => m.id);
  for (const [query, id] of [
    ["ARVORE DE OPORTUNIDADES", "arvore-oportunidades"],
    ["impacto", "mapa-impacto"],
    ["componentes", "c4-componentes"],
    ["IMPLANTACAO", "c4-implantacao"],
    ["ddd", "mapa-contextos"],
    ["eventos", "arquitetura-eventos"],
    ["antes e depois", "antes-depois"],
    ["passo a passo", "passo-a-passo"],
    ["modulos", "dependencias-modulos"],
    ["branch", "branches-release"],
  ]) assert.ok(find(query).includes(id), `"${query}" não acha ${id}`);
  assert.deepEqual(find("c4").sort(), ["c4-componentes", "c4-containers", "c4-context", "c4-implantacao"]);
  assert.ok(find("decisao").includes("decision-tree"));
  assert.ok(find("eventos").includes("event-storming"));
  assert.ok(find("dependencias").includes("team-dependencies"));
  // Enter na busca escolhe o primeiro.
  assert.equal(find("arquitetura")[0], "architecture");
});

test("digitar o nome de um dos dez e apertar Enter escolhe o próprio", () => {
  for (const id of IDS) assert.equal(filterModels(MODELS, modelOf(id).name)[0].id, id, modelOf(id).name);
  // O nome da issue continua a achar o modelo.
  assert.equal(filterModels(MODELS, "arquitetura por eventos")[0].id, "arquitetura-eventos");
});

/** Os dois trechos correm na mesma linha e se encostam: na tela viram uma linha só. Cruzar em ângulo reto não conta. */
const merged = ([a, b]: [Point, Point], [c, d]: [Point, Point]) =>
  [0, 1].some((axis) => {
    const [flat, along] = [axis, 1 - axis];
    if (Math.abs(a[flat] - b[flat]) > 1 || Math.abs(c[flat] - d[flat]) > 1 || Math.abs(a[flat] - c[flat]) > 1) return false;
    return Math.min(Math.max(a[along], b[along]), Math.max(c[along], d[along])) >= Math.max(Math.min(a[along], b[along]), Math.min(c[along], d[along])) - 1;
  });

test("nos dez, nas três cores, duas setas sem ponta em comum não se juntam numa linha só", async () => {
  const found: string[] = [];
  for (const id of IDS) {
    for (const color of ["pastel", "strong", "outline"] as const) {
      const d = diagramOf(modelOf(id).code);
      d.style.color = color;
      const l = await layoutOf(d);
      d.edges.forEach((e, i) => {
        d.edges.slice(i + 1).forEach((o, j) => {
          if ([o.from, o.to].some((n) => n === e.from || n === e.to)) return;
          const hit = segments(l.edges[i].points).some((s) => segments(l.edges[i + 1 + j].points).some((t) => merged(s, t)));
          if (hit) found.push(`${id} (${color}): ${e.from} > ${e.to} e ${o.from} > ${o.to}`);
        });
      });
    }
  }
  assert.deepEqual(found, []);
});
