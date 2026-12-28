// Chave de vista (#447): o mesmo diagrama em plano ou isométrico. Linguagem, projeção, ida e volta código ↔ desenho,
// voltar para plano, laterais em dois tons (também na paleta do time), os três casos de mover (seta presa, texto preso e
// grupo), o aviso de muitos blocos e o teto de tempo do layout contra a entrada hostil.
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

import { toSceneElement } from "../engine/draw.ts";
import { ROLE_COLORS, SIDE_SHADE, shade } from "./colors.ts";
import { compileDiagram } from "./compile.ts";
import type { SceneElement } from "./decompile.ts";
import { BLOCK_H, K, MIN_SIDE, blockOf, place, project, unproject } from "./iso.ts";
import { OUTE_STYLE, applyTeamStyle, codeFromScene, decompile, parseCode, printDsl, restyleScene, setTeamStyleSource, withStyle, type TeamStyle } from "./index.ts";
import { layoutDiagram } from "./layout.ts";
import { SEQUENCE_NO_ISOMETRIC } from "./parser.ts";

type El = SceneElement & Record<string, any>;

const read = (source: string) => {
  const r = parseCode(source);
  assert.deepEqual(r.errors, [], source);
  return r.diagram;
};
const compile = async (source: string) => {
  const out = await compileDiagram(read(source), source);
  return { ...out, scene: out.elements.map(toSceneElement) as unknown as El[] };
};
const get = (els: El[], id: string) => els.find((e) => e.id === id)!;
const kind = (el: El) => (el.customData?.dsl as any)?.k as string | undefined;

const ARQ = `grupo "Nuvem" papel: servico {
  gw "Gateway" [icone: servidor, legenda: "HTTP 3000"]
  db "Postgres" [icone: banco, legenda: "SQL", papel: dados]
}
site "Site" [papel: externo]
ok "Ok?" [forma: decisao]
fim "Fim" [forma: terminal]
site > gw
gw > db : SQL
gw > ok
ok > fim : sim
`;
const ISO = `estilo vista: isometrica\n${ARQ}`;

afterEach(() => {
  setTeamStyleSource(undefined);
  applyTeamStyle(OUTE_STYLE);
});

// ---------------------------------------------------------------- linguagem

test("vista: lida em português e em inglês, escrita de volta no idioma do código; plana é a de sempre", () => {
  assert.equal(read("estilo vista: isometrica\na").style.view, "isometric");
  assert.equal(read("estilo vista: Isométrica\na").style.view, "isometric");
  assert.equal(read("style view: isometric\na").style.view, "isometric");
  assert.equal(read("style view: isometric\na").lang, "en");
  // Plana, escrita, vale como não escrita: nem o desenho nem o código canônico a guardam.
  assert.equal(read("estilo vista: plana\na").style.view, undefined);
  assert.ok(!printDsl(read("estilo vista: plana\na")).includes("vista"));
  assert.match(printDsl(read("estilo vista: isometrica, cor: forte\na")), /^estilo vista: isometrica, cor: forte$/m);
  assert.match(printDsl(read("style view: isometric\na")), /^style view: isometric$/m);
  // Junto de `direcao`: as duas são de layout e convivem.
  const both = read("estilo direcao: baixo, vista: isometrica\na");
  assert.deepEqual([both.style.direction, both.style.view], ["down", "isometric"]);
});

test("vista: valor desconhecido diz o que vale, e a sequência recusa a isométrica na linha e na coluna do valor", () => {
  const bad = parseCode("estilo vista: 3d\na");
  assert.match(bad.errors[0].message, /Valor inválido "3d" para "vista"\. Use: plana, isometrica\./);
  const seq = parseCode("estilo vista: isometrica\nsequencia\na\nb\na > b : oi");
  assert.deepEqual(seq.errors.map((e) => [e.line, e.column, e.message]), [[1, 15, SEQUENCE_NO_ISOMETRIC]]);
  // A sequência na vista plana segue como sempre.
  assert.deepEqual(parseCode("estilo vista: plana\nsequencia\na\nb\na > b : oi").errors, []);
});

test("withStyle: troca o valor escrito, acrescenta a chave quando falta e não escreve a plana que já era", () => {
  assert.equal(withStyle("a\nb\na > b", { view: "isometric" }, true), "estilo vista: isometrica\na\nb\na > b");
  assert.equal(withStyle("estilo vista: isometrica\na", { view: "flat" }, true), "estilo vista: plana\na");
  assert.equal(withStyle("a\nb", { view: "flat" }, true), "a\nb");
  assert.equal(withStyle("style direction: down\na", { view: "isometric" }, true), "style view: isometric\nstyle direction: down\na");
});

// ---------------------------------------------------------------- projeção

test("projeção: X = (x − y)·0,866 e Y = (x + y)·0,5 − z, e a volta", () => {
  assert.deepEqual(project(100, 0), [86.6, 50]);
  assert.deepEqual(project(0, 100), [-86.6, 50]);
  assert.deepEqual(project(100, 100, 30), [0, 70]);
  const [x, y] = unproject(...project(70, 30));
  assert.ok(Math.abs(x - 70) < 1e-9 && Math.abs(y - 30) < 1e-9);
  assert.deepEqual(place({ origin: [10, 5] }, 100, 0, 30), [96.6, 25]);
});

test("bloco: topo em losango de 2·K·lado por lado, laterais fechadas de BLOCK_H de altura e silhueta que as contém", () => {
  const b = blockOf({ origin: [0, 0] }, { x: 0, y: 0, side: 100, cylinder: false });
  assert.deepEqual([b.top.width, b.top.height], [173.2, 100]);
  assert.deepEqual(b.left![0], b.left!.at(-1));
  assert.deepEqual(b.right![0], b.right!.at(-1));
  // A lateral esquerda desce do topo ao chão pela altura do bloco.
  assert.equal(b.left![3][1] - b.left![0][1], BLOCK_H);
  assert.equal(b.box.height, 100 + BLOCK_H);
  assert.equal(b.box.width, b.top.width);
  const c = blockOf({ origin: [0, 0] }, { x: 0, y: 0, side: 100, cylinder: true });
  assert.ok(c.body && !c.left && c.top.width < b.top.width);
});

// ---------------------------------------------------------------- layout

test("layout: cada nó reserva uma pegada quadrada, a silhueta é a do bloco e o grupo é o piso que o contém", async () => {
  const d = read(ISO);
  const l = await layoutDiagram(d);
  assert.ok(l.iso);
  for (const n of d.nodes) {
    const foot = l.iso!.feet[n.id];
    assert.ok(foot.side >= MIN_SIDE, n.id);
    const box = blockOf(l.iso!, foot).box;
    assert.ok(Math.abs(l.nodes[n.id].x - box.x) <= 0.2 && Math.abs(l.nodes[n.id].width - box.width) <= 0.2, n.id);
  }
  // O banco é cilindro; o resto, bloco.
  assert.equal(l.iso!.feet.db.cylinder, true);
  assert.equal(l.iso!.feet.gw.cylinder, false);
  // O nome cabe no losango: w/W + h/H ≤ 1 (o texto mais largo e mais alto que o estilo permite).
  for (const n of d.nodes) {
    const side = l.iso!.feet[n.id].side;
    assert.ok(side >= Math.ceil(21 * 1.3) + (n.icon ? 28 : 0), n.id);
  }
  // Os nós do grupo ficam dentro do piso, no plano.
  const floor = l.iso!.floors.g1;
  for (const id of ["gw", "db"]) {
    const f = l.iso!.feet[id];
    assert.ok(f.x >= floor.x && f.y >= floor.y && f.x + f.side <= floor.x + floor.width && f.y + f.side <= floor.y + floor.height, id);
  }
  // Tudo começa em (0, 0) ou depois.
  const all = [...Object.values(l.nodes), ...Object.values(l.groups)];
  assert.ok(all.every((b) => b.x >= -0.2 && b.y >= -0.2));
  // A etiqueta do grupo fica 24 px acima do piso e entra na conta do canto: a caixa mais alta começa abaixo dela.
  // (O canto da esquerda pode ser de uma linha de volta, que não está nesta lista.)
  assert.ok(Math.min(...all.map((b) => b.y)) >= 14 && Math.min(...all.map((b) => b.y)) <= 30);
  // Os pontos das setas ficam todos na altura do topo dos blocos: nenhum é descartado nem some.
  assert.equal(l.edges.length, d.edges.length);
  assert.ok(l.edges.every((e) => e.points.length >= 2));
});

test("layout plano não muda: a vista só entra com a chave", async () => {
  const flat = await layoutDiagram(read(ARQ));
  assert.equal(flat.iso, undefined);
  assert.deepEqual(await layoutDiagram(read(`estilo vista: plana\n${ARQ}`)), flat);
});

// ---------------------------------------------------------------- desenho

test("nó vira bloco, banco vira cilindro, grupo vira piso e externo é tracejado", async () => {
  const { scene } = await compile(ISO);
  // Bloco: topo em losango, duas laterais em polígono fechado, tudo no mesmo grupo do canvas.
  assert.equal(get(scene, "dsl-n-gw").type, "diamond");
  for (const part of ["left", "right"]) {
    const side = get(scene, `dsl-n-gw-${part}`);
    assert.equal(side.type, "line");
    assert.deepEqual(side.points[0], side.points.at(-1));
    assert.deepEqual(side.groupIds, get(scene, "dsl-n-gw").groupIds);
  }
  // Cilindro: elipse no topo e o corpo de uma vez; o ícone `database` é o cilindro, sem a figura.
  assert.equal(get(scene, "dsl-n-db").type, "ellipse");
  assert.equal(get(scene, "dsl-n-db-body").type, "line");
  assert.ok(!scene.some((e) => e.id === "dsl-n-db-icon"));
  assert.ok(scene.some((e) => e.id === "dsl-n-gw-icon"));
  // Piso: polígono de quatro cantos, fechado.
  const floor = get(scene, "dsl-g-g1");
  assert.equal(floor.type, "line");
  assert.equal(floor.points.length, 5);
  assert.deepEqual(floor.points[0], floor.points[4]);
  // Externo: tracejado em todas as peças do bloco; os outros, contínuo.
  for (const id of ["dsl-n-site", "dsl-n-site-left", "dsl-n-site-right"]) assert.equal(get(scene, id).strokeStyle, "dashed", id);
  for (const id of ["dsl-n-gw", "dsl-n-gw-left", "dsl-n-db", "dsl-n-db-body"]) assert.equal(get(scene, id).strokeStyle, "solid", id);
  // Decisão e terminal viram bloco (a figura da forma não existe na projeção), e a forma segue no metadado.
  assert.equal(get(scene, "dsl-n-ok").type, "diamond");
  assert.equal(get(scene, "dsl-n-fim").type, "diamond");
  assert.equal(get(scene, "dsl-n-ok").customData.dsl.shape, "decision");
  assert.ok(scene.some((e) => e.id === "dsl-n-ok-left"));
});

test("laterais em dois tons derivados da cor do papel: esquerda mais escura que a direita, que é mais escura que o topo", async () => {
  const { scene } = await compile(ISO);
  const top = get(scene, "dsl-n-gw").backgroundColor as string;
  assert.equal(top, ROLE_COLORS.servico.soft);
  const [left, right] = ["left", "right"].map((p) => get(scene, `dsl-n-gw-${p}`).backgroundColor as string);
  assert.equal(left, shade(top, SIDE_SHADE.left));
  assert.equal(right, shade(top, SIDE_SHADE.right));
  const luma = (hex: string) => [1, 3, 5].reduce((n, i) => n + parseInt(hex.slice(i, i + 2), 16), 0);
  assert.ok(luma(left) < luma(right) && luma(right) < luma(top));
  assert.equal(get(scene, "dsl-n-db-body").backgroundColor, shade(ROLE_COLORS.dados.soft, SIDE_SHADE.body));
  // Os mesmos traços do topo; a trama de preenchimento é cheia.
  assert.equal(get(scene, "dsl-n-gw-left").strokeColor, get(scene, "dsl-n-gw").strokeColor);
  assert.equal(get(scene, "dsl-n-gw-left").fillStyle, "solid");
});

test("laterais seguem a paleta do time e o modo de cor", async () => {
  const azul = { name: "Azul A", stroke: "#0a5cad", soft: "#e0efff" };
  const team: TeamStyle = { ...OUTE_STYLE, name: "Cliente A", palette: { ...OUTE_STYLE.palette, servico: azul }, color: "pastel" };
  applyTeamStyle(team);
  setTeamStyleSource(async () => team);
  const { scene } = await compile(ISO);
  assert.equal(get(scene, "dsl-n-gw").backgroundColor, azul.soft);
  assert.equal(get(scene, "dsl-n-gw-left").backgroundColor, shade(azul.soft, SIDE_SHADE.left));
  assert.equal(get(scene, "dsl-n-gw-right").backgroundColor, shade(azul.soft, SIDE_SHADE.right));
  // `cor: forte` pinta o bloco cheio; as laterais saem do tom cheio, e a legenda (numa lateral) vira papel.
  const strong = await compile(ISO.replace("isometrica", "isometrica, cor: forte"));
  const fill = get(strong.scene, "dsl-n-gw").backgroundColor as string;
  assert.equal(get(strong.scene, "dsl-n-gw-left").backgroundColor, shade(fill, SIDE_SHADE.left));
  assert.equal(get(strong.scene, "dsl-n-gw-label").strokeColor, "#fbfaf8");
  assert.equal(get(strong.scene, "dsl-n-gw-caption").strokeColor, "#fbfaf8");
  // O Alto contraste tem a paleta própria e as laterais também saem dela.
  const high = await compile(`estilo vista: isometrica\n${ARQ}`);
  const contrast = restyleScene(high.scene, { style: { palette: "contraste" } });
  const painted = high.scene.map((e) => ({ ...e, ...contrast.patches.get(e.id) })) as El[];
  assert.equal(get(painted, "dsl-n-gw-left").backgroundColor, shade(get(painted, "dsl-n-gw").backgroundColor as string, SIDE_SHADE.left));
});

test("legenda na lateral esquerda, inclinada como a aresta; nome no topo, com o ícone em cima dele", async () => {
  const { scene } = await compile(ISO);
  const caption = get(scene, "dsl-n-gw-caption");
  assert.ok(Math.abs(caption.angle - Math.atan2(0.5, K)) < 0.002);
  const tile = get(scene, "dsl-n-gw");
  const label = get(scene, "dsl-n-gw-label");
  const icon = get(scene, "dsl-n-gw-icon");
  const mid = (e: El) => e.x + e.width / 2;
  assert.ok(Math.abs(mid(label) - mid(tile)) < 1 && Math.abs(mid(icon) - mid(tile)) < 1);
  assert.ok(icon.y + icon.height <= label.y + 1 && icon.y >= tile.y && label.y + label.height <= tile.y + tile.height);
  // O nome cabe no losango: w/W + h/H ≤ 1.
  assert.ok(label.width / tile.width + (label.height + icon.height + 4) / tile.height <= 1);
});

test("pintura: de trás para frente, pisos primeiro e setas por cima", async () => {
  const { scene } = await compile(ISO);
  const at = (id: string) => scene.findIndex((e) => e.id === id);
  assert.ok(at("dsl-g-g1") < at("dsl-n-gw-left"));
  const tiles = scene.filter((e) => kind(e) === "node");
  const keys = tiles.map((e) => e.y + e.height / 2);
  assert.deepEqual(keys, [...keys].sort((a, b) => a - b));
  for (const t of tiles) assert.ok(at(`${t.id}-left`) < at(t.id) || at(`${t.id}-body`) < at(t.id));
  assert.ok(scene.filter((e) => e.type === "arrow").every((a) => at(a.id) > Math.max(...tiles.map((t) => at(t.id)))));
});

test("aviso: acima de 15 blocos, em `warnings`; com 15 ou menos, nenhum; no plano, nenhum", async () => {
  const many = (n: number) => `estilo vista: isometrica\n${Array.from({ length: n }, (_, i) => `n${i} "No ${i}"`).join("\n")}\n`;
  const sixteen = await compile(many(16));
  assert.equal(sixteen.warnings?.length, 1);
  assert.match(sixteen.warnings![0].message, /16 blocos: acima de 15/);
  assert.equal((await compile(many(15))).warnings, undefined);
  assert.equal((await compile(many(16).replace("estilo vista: isometrica\n", ""))).warnings, undefined);
  // Com anotações o aviso não se perde.
  const noted = await compile(`${many(16)}nota: revisar\n`);
  assert.ok(noted.warnings!.some((w) => /16 blocos/.test(w.message)));
});

// ---------------------------------------------------------------- ida e volta

const FORMS = [
  ARQ,
  'a "A" [icone: banco, legenda: "x"]\nb "B" [icone: servidor, forma: caixa]\nc [forma: decisao, legenda: "ramo"]\nd "D" [forma: terminal]\na > b : um\nb > c\nc > d : sim\nd > a',
  'group "G" role: data {\n  group "H" {\n    x "X" [icon: database]\n    y "Y" [icon: bug]\n  }\n}\nz\nx > y\ny --> z : async\nz > z : loop',
];

test("código → desenho isométrico → código é o mesmo, e de novo desenha o mesmo", async () => {
  for (const body of FORMS) {
    const source = `estilo vista: isometrica\n${body}`.replace("estilo vista: isometrica\ngroup", "style view: isometric\ngroup");
    const first = await compile(source);
    const back = codeFromScene(first.scene);
    assert.equal(back, source, "o código que o desenho devolve é o escrito");
    // O desenho sem o código guardado (o canônico) devolve o mesmo código canônico.
    const stripped = first.scene.map((e) => {
      const dsl = e.customData?.dsl as any;
      if (!dsl?.doc) return e;
      return { ...e, customData: { ...e.customData, dsl: { ...dsl, doc: { ...dsl.doc, source: "" } } } };
    });
    assert.equal(codeFromScene(stripped), printDsl(read(source)));
    const again = await compile(back!);
    assert.deepEqual(again.elements, first.elements, "desenhar o código de volta dá o mesmo desenho");
    assert.equal(printDsl(decompile(first.scene)!.diagram), printDsl(read(source)));
  }
});

test("ida e volta guarda forma, ícone (inclusive o cilindro), legenda, papel e grupo; apagar uma peça não muda o código", async () => {
  const { scene } = await compile(ISO);
  const d = decompile(scene)!.diagram;
  const node = (id: string) => d.nodes.find((n) => n.id === id)!;
  assert.deepEqual([node("db").icon, node("db").caption, node("db").role, node("db").group], ["database", "SQL", "dados", "g1"]);
  assert.deepEqual([node("ok").shape, node("ok").icon, node("fim").shape], ["decision", undefined, "terminal"]);
  assert.equal(node("gw").icon, "server");
  assert.equal(d.style.view, "isometric");
  // Uma lateral apagada à mão é refeita no "Aplicar" e não muda o código.
  const hurt = scene.filter((e) => e.id !== "dsl-n-gw-left");
  assert.equal(printDsl(decompile(hurt)!.diagram), printDsl(d));
  assert.ok(decompile(scene)!.owned.includes("dsl-n-gw-left") && decompile(scene)!.owned.includes("dsl-n-db-body"));
  // Renomear o texto do topo muda o código; trocar o papel repinta as três peças.
  const renamed = scene.map((e) => (e.id === "dsl-n-gw-label" ? { ...e, text: "Porta", originalText: "Porta" } : e));
  assert.match(codeFromScene(renamed)!, /gw "Porta"/);
});

test("voltar para plano devolve o desenho de antes: o que o código gera em plano, peça por peça", async () => {
  const before = await compile(ARQ);
  const toIso = withStyle(ARQ, { view: "isometric" }, true);
  const iso = await compile(toIso);
  assert.notDeepEqual(iso.elements.map((e) => e.id), before.elements.map((e) => e.id));
  const flat = await compile(withStyle(toIso, { view: "flat" }, true));
  // Só o código guardado difere (ele ganhou a linha `vista: plana`); tudo o que se vê é igual.
  const noSource = (els: any[]) => JSON.parse(JSON.stringify(els, (k, v) => (k === "source" ? undefined : v)));
  assert.deepEqual(noSource(flat.elements), noSource(before.elements));
  assert.equal(flat.elements.length, before.elements.length);
  // Sem peças de bloco e sem nenhum polígono de piso: tudo voltou a ser retângulo, losango e elipse.
  assert.ok(!flat.scene.some((e) => kind(e) === "nside" || (kind(e) === "group" && e.type === "line")));
  assert.deepEqual(flat.scene.find((e) => e.id === "dsl-n-ok")!.type, "diamond");
  assert.equal(flat.scene.find((e) => e.id === "dsl-n-gw")!.type, "rectangle");
});

// ---------------------------------------------------------------- mexer no desenho

test("repintar (cor, acabamento, tipo, texto) pinta as peças e não move nenhuma; o conector não refaz as linhas", async () => {
  const { scene } = await compile(ISO);
  const geometry = (els: El[]) => els.map((e) => [e.id, e.x, e.y, e.width, e.height, JSON.stringify(e.points)]);
  for (const style of [{ color: "strong" }, { color: "outline" }, { finish: "sketch" }, { connector: "arc" }, { connector: "straight" }, { text: "l" }, { font: "mono" }] as const) {
    const { patches } = restyleScene(scene, { style });
    const next = scene.map((e) => ({ ...e, ...patches.get(e.id) })) as El[];
    if ("connector" in style || "finish" in style || "color" in style) assert.deepEqual(geometry(next), geometry(scene), JSON.stringify(style));
    if ("color" in style && style.color === "strong") {
      const fill = get(next, "dsl-n-gw").backgroundColor as string;
      assert.equal(get(next, "dsl-n-gw-right").backgroundColor, shade(fill, SIDE_SHADE.right));
    }
    // Externo continua tracejado em qualquer modo de cor.
    assert.equal(get(next, "dsl-n-site-left").strokeStyle, "dashed");
    // O desenho continua dizendo o mesmo: nós, grupos, ligações e a vista.
    const [then, now] = [decompile(scene)!.diagram, decompile(next)!.diagram];
    assert.deepEqual([now.nodes, now.groups, now.edges, now.style.view], [then.nodes, then.groups, then.edges, "isometric"]);
  }
  // Mudar a letra do nome refaz as medidas do nome, ainda centradas no topo.
  const { patches } = restyleScene(scene, { style: { text: "l" } });
  const label = { ...get(scene, "dsl-n-gw-label"), ...patches.get("dsl-n-gw-label") } as El;
  const tile = get(scene, "dsl-n-gw");
  assert.ok(Math.abs(label.x + label.width / 2 - (tile.x + tile.width / 2)) < 0.2);
  assert.ok(label.fontSize > 13);
});

test("os três casos de mover: seta presa ao topo, texto no losango e peças do bloco no mesmo grupo", async () => {
  const { scene } = await compile(ISO);
  const tile = get(scene, "dsl-n-gw");
  // Seta presa: toda seta do código tem as duas pontas presas ao topo do bloco, e o topo conhece a seta.
  for (const arrow of scene.filter((e) => e.type === "arrow")) {
    const from = get(scene, arrow.startBinding.elementId);
    const to = get(scene, arrow.endBinding.elementId);
    assert.equal(kind(from), "node");
    assert.equal(kind(to), "node");
    assert.ok(from.boundElements.some((b: any) => b.id === arrow.id) && to.boundElements.some((b: any) => b.id === arrow.id));
  }
  assert.ok(tile.boundElements.length >= 2);
  // Texto preso: o nome é um texto do mesmo grupo do topo, centrado nele (o canvas o leva com o bloco).
  const label = get(scene, "dsl-n-gw-label");
  assert.deepEqual(label.groupIds, tile.groupIds);
  // Grupo: as peças de cada bloco (laterais, topo, ícone, nome e legenda) andam juntas, e as de blocos diferentes não.
  const groupOf = (id: string) => scene.filter((e) => e.groupIds?.[0] === `dsl-ng-${id}`).map((e) => kind(e));
  assert.deepEqual(groupOf("gw").sort(), ["icon", "ncaption", "nlabel", "node", "nside", "nside"]);
  assert.deepEqual(groupOf("db").sort(), ["ncaption", "nlabel", "node", "nside"]);
  assert.deepEqual(groupOf("ok").sort(), ["nlabel", "node", "nside", "nside"]);
  // As setas não entram no grupo do bloco (o canvas as leva pela ligação, não pelo grupo).
  assert.ok(scene.filter((e) => e.type === "arrow").every((a) => !a.groupIds.some((g: string) => g.startsWith("dsl-ng-"))));
  // Mover tudo: o piso e os blocos juntos mantêm as distâncias (nada depende de posição absoluta).
  const dx = 37;
  const moved = scene.map((e) => ({ ...e, x: e.x + dx })) as El[];
  assert.equal(printDsl(decompile(moved)!.diagram), printDsl(decompile(scene)!.diagram));
});

// ---------------------------------------------------------------- tempo contra a entrada hostil

/** O maior diagrama que o servidor aceita: 300 nós, 600 ligações e 8 níveis de grupo, dentro dos 20.000 caracteres. */
const hostile = (view: string) => {
  const lines = view ? [view] : [];
  for (let depth = 0; depth < 8; depth++) lines.push(`grupo "G${depth}" {`);
  for (let i = 0; i < 300; i++) lines.push(`n${i} [icone: ${i % 2 ? "banco" : "servidor"}]`);
  for (let depth = 0; depth < 8; depth++) lines.push("}");
  // Um passo adiante, o salto de cinco e o de dezessete: 600 ligações, sem ciclo.
  for (let i = 0; i < 299; i++) lines.push(`n${i} > n${i + 1}`);
  for (let i = 0; i < 295; i++) lines.push(`n${i} > n${i + 5}`);
  for (let i = 0; i < 6; i++) lines.push(`n${i} > n${i + 17}`);
  return lines.join("\n");
};

test("teto: o maior diagrama que o servidor aceita projeta dentro do prazo, perto do tempo da vista plana", async (t) => {
  const timed = async (source: string) => {
    const parsed = parseCode(source);
    assert.deepEqual(parsed.errors, []);
    assert.equal(parsed.diagram.nodes.length, 300);
    assert.equal(parsed.diagram.edges.length, 600);
    const start = performance.now();
    const out = await compileDiagram(parsed.diagram, source);
    return { ms: performance.now() - start, out };
  };
  const flat = await timed(hostile(""));
  const iso = await timed(hostile("estilo vista: isometrica"));
  t.diagnostic(`300 nós, 600 ligações, 8 níveis: plana ${Math.round(flat.ms)} ms, isométrica ${Math.round(iso.ms)} ms`);
  // O servidor dá 20 s ao desenho (`internal/server`). O teto deixa folga para a máquina do CI e não fica no limite;
  // a projeção é linear, então a isométrica não pode custar muito mais que a plana.
  assert.ok(iso.ms < 15_000, `isométrica em ${Math.round(iso.ms)} ms`);
  assert.ok(iso.ms < flat.ms * 3 + 2_000, `isométrica ${Math.round(iso.ms)} ms contra ${Math.round(flat.ms)} ms na plana`);
  assert.ok(iso.out.elements.length > flat.out.elements.length);
  assert.ok(iso.out.warnings!.some((w) => /300 blocos/.test(w.message)));
});

// ---------------------------------------------------------------- arquivo de fora

test("entrada hostil na leitura do cliente: metadado de bloco torto não quebra nem inventa cor, forma ou ícone", async () => {
  const { scene } = await compile(ISO);
  const hostile = scene.map((e) => {
    const dsl = e.customData?.dsl as any;
    if (dsl?.k === "nside" && dsl.id === "gw" && dsl.part === "left") return { ...e, customData: { ...e.customData, dsl: { ...dsl, part: "<img src=x onerror=alert(1)>" } } };
    if (dsl?.k === "nside" && dsl.id === "gw" && dsl.part === "right") return { ...e, customData: { ...e.customData, dsl: { ...dsl, part: undefined } } };
    if (dsl?.k === "node" && dsl.id === "ok") return { ...e, customData: { ...e.customData, dsl: { ...dsl, shape: { toString: "x" }, icon: "../../etc/passwd", iso: "sim" } } };
    if (dsl?.k === "node" && dsl.id === "fim") return { ...e, customData: { ...e.customData, dsl: { ...dsl, shape: "<b>", iso: 1 } } };
    return e;
  }) as El[];
  // A leitura: só `decisao` e `terminal` valem como forma, e o ícone tem de ser um id conhecido.
  const d = decompile(hostile)!.diagram;
  const node = (id: string) => d.nodes.find((n) => n.id === id)!;
  assert.deepEqual([node("ok").shape, node("ok").icon, node("fim").shape, node("fim").icon], [undefined, undefined, undefined, undefined]);
  // Uma lateral com `part` torta não é lateral conhecida: o desenho a trata como peça feita à mão e não a toca no "Aplicar".
  const owned = decompile(hostile)!.owned;
  assert.ok(!owned.includes("dsl-n-gw-left") && !owned.includes("dsl-n-gw-right") && owned.includes("dsl-n-gw"));
  assert.equal(printDsl(d).split("\n")[0], "estilo vista: isometrica");
  // O repintar: nenhuma cor sai torta (`NaN`, `undefined`).
  const { patches } = restyleScene(hostile, { style: { color: "strong" } });
  for (const patch of patches.values()) for (const v of [patch.backgroundColor, patch.strokeColor]) assert.ok(v === undefined || /^(#[0-9a-f]{6,8}|transparent)$/i.test(String(v)), String(v));
  // `shade` com valor que não é número volta a cor como veio.
  assert.equal(shade("#112233", Number.NaN), "#112233");
  assert.equal(shade("vermelho", 0.2), "vermelho");
  assert.equal(shade("#11223344", 0), "#11223344");
});
