// Sequência (#415): o participante leva a linha de vida e as mensagens, com o diagrama como o compilador o faz.
import assert from "node:assert/strict";
import { before, test } from "node:test";

import { compileDiagram } from "../dsl/compile.ts";
import { parseCode } from "../dsl/index.ts";
import { loadBrands } from "../dsl/packs.ts";
import { toSceneElement } from "./draw.ts";
import { followLifelines, type LifelinePatch } from "./lifelines.ts";

type El = Record<string, any>;

before(async () => {
  await loadBrands();
});

const CODE = `sequencia
pessoa "Pessoa" [icone: usuario]
api "API"
banco "Banco"
pessoa > api : pedido
api > api : valida
api > banco : consulta
banco --> api : dados
api --> pessoa : resposta
`;

const scene = async (): Promise<El[]> => {
  const { elements } = await compileDiagram(parseCode(CODE).diagram, CODE);
  return elements.map((e) => ({ version: 1, ...(toSceneElement(e) as El) }));
};
const dsl = (e: El) => e.customData?.dsl ?? {};
const apply = (elements: El[], moves: Map<string, LifelinePatch>) => elements.map((e) => ({ ...e, ...moves.get(e.id), version: e.version + (moves.has(e.id) ? 1 : 0) }));
const drag = (elements: El[], who: (e: El) => boolean, dx: number, dy: number) => elements.map((e) => (who(e) ? { ...e, x: e.x + dx, y: e.y + dy, version: e.version + 1 } : e));
/** O participante no canvas: o quadrado, o ícone e o nome. */
const partsOf = (id: string) => (e: El) => e.groupIds?.includes(`dsl-ng-${id}`);
const lifeOf = (els: El[], id: string) => els.find((e) => dsl(e).k === "life" && dsl(e).id === id)!;
const ends = (els: El[]) =>
  els
    .filter((e) => dsl(e).k === "msg")
    .map((e) => ({ from: dsl(e).from, to: dsl(e).to, a: e.x + e.points[0][0], b: e.x + e.points.at(-1)[0], y: e.y }));

test("arrastar o participante leva a linha de vida e as pontas das mensagens dele, sem mudar a ordem", async () => {
  const first = await scene();
  const follow = followLifelines();
  assert.equal(follow.behind(first).size, 0, "abrir não muda nada");
  // Para baixo além da primeira mensagem, como no arrasto do roteiro de navegador: ela continua sendo dele.
  const dragged = drag(first, partsOf("api"), 60, 90);
  const out = apply(dragged, follow.behind(dragged));
  const [was, life] = [lifeOf(first, "api"), lifeOf(out, "api")];
  assert.deepEqual([life.x - was.x, life.y - was.y, life.y + life.height], [60, 90, was.y + was.height]);
  ends(out).forEach((m, i) => {
    const old = ends(first)[i];
    assert.equal(m.a - old.a, m.from === "api" ? 60 : 0, `saída da mensagem ${i}`);
    // A autochamada volta à mesma linha.
    assert.equal(m.b - old.b, m.to === "api" ? 60 : 0, `chegada da mensagem ${i}`);
    assert.equal(m.y, old.y);
  });
  // A pílula e o nome vão com o meio da mensagem.
  const offsets = (els: El[]) => els.filter((e) => ["epill", "elabel"].includes(dsl(e).k)).map((e) => {
    const msg = els.find((x) => x.id === dsl(e).edge)!;
    return Math.round(e.x + e.width / 2 - msg.x - (msg.points[0][0] + msg.points.at(-1)[0]) / 2);
  });
  assert.deepEqual(offsets(out), offsets(first));
  assert.equal(follow.behind(out).size, 0, "o que já andou não anda de novo");
  // Desfazer devolve os participantes e o resto junto (um passo só), ou só eles: nos dois casos tudo volta.
  const undone = drag(out, partsOf("api"), -60, -90);
  const back = apply(undone, follow.behind(undone));
  assert.deepEqual(ends(back), ends(first));
});

test("dois participantes juntos, e a seleção inteira: nada anda em dobro", async () => {
  const first = await scene();
  const follow = followLifelines();
  follow.behind(first);
  const two = drag(first, (e) => partsOf("pessoa")(e) || partsOf("api")(e), 40, 0);
  const out = apply(two, follow.behind(two));
  ends(out).forEach((m, i) => {
    const old = ends(first)[i];
    assert.deepEqual([m.a - old.a, m.b - old.b], [m.from === "banco" ? 0 : 40, m.to === "banco" ? 0 : 40], `mensagem ${i}`);
  });
  const all = drag(out, () => true, 100, 50);
  assert.equal(follow.behind(all).size, 0);
});

test("mover só a linha de vida, ou o que um colaborador moveu, não é refeito", async () => {
  const first = await scene();
  const follow = followLifelines();
  follow.behind(first);
  const line = drag(first, (e) => dsl(e).k === "life" && dsl(e).id === "api", 30, 0);
  assert.equal(follow.behind(line).size, 0);
  const remote = drag(line, partsOf("banco"), 25, 0);
  follow.accept(remote.filter(partsOf("banco")));
  assert.equal(follow.behind(remote).size, 0);
});

test("cópia do diagrama (mesmos ids do código): só a cópia arrastada anda", async () => {
  const first = await scene();
  const copy = first.map((e) => ({ ...e, id: `${e.id}-copia`, y: e.y + 600 }));
  const both = [...first, ...copy];
  const follow = followLifelines();
  follow.behind(both);
  const dragged = drag(both, (e) => e.id.endsWith("-copia") && partsOf("api")(e), 45, 0);
  const moves = follow.behind(dragged);
  assert.ok(moves.size > 0);
  for (const id of moves.keys()) assert.ok(id.endsWith("-copia"), id);
});

test("desenho hostil: número que não é finito e milhares de peças empilhadas com o mesmo id, dentro do tempo", () => {
  // O desenho vem de quem escreve nele, inclusive convidado sem login.
  const n = 20_000;
  const make = (i: number, k: string, extra: El = {}): El => ({
    id: `${k}${i}`,
    type: k === "node" ? "rectangle" : k === "life" ? "line" : "arrow",
    x: 0,
    y: 0,
    width: 0,
    height: k === "node" ? 40 : 400,
    version: 1,
    points: k === "node" ? undefined : [[0, 0], [0, 400]],
    customData: { dsl: { k, id: "a", from: "a", to: "a" } },
    ...extra,
  });
  const els = [
    ...Array.from({ length: n }, (_, i) => make(i, "node")),
    ...Array.from({ length: n }, (_, i) => make(i, "life", { x: 0, y: 40 })),
    ...Array.from({ length: n }, (_, i) => make(i, "msg", { y: 100 })),
    make(n, "node", { x: Number.NaN }),
    make(n, "life", { points: [[0, 0], [Number.POSITIVE_INFINITY, 1]] }),
    make(n, "msg", { customData: { dsl: { k: "msg", from: JSON.parse('{"toString": null, "valueOf": null}'), to: "__proto__" } } }),
    make(n + 1, "node", { customData: { dsl: { k: "node", id: JSON.parse('{"toString": null, "valueOf": null}') } } }),
  ];
  const follow = followLifelines();
  const start = performance.now();
  follow.behind(els);
  const moves = follow.behind(els.map((e) => (e.type === "rectangle" ? { ...e, x: e.x + 10, version: 2 } : e)));
  assert.ok(performance.now() - start < 3000, `${Math.round(performance.now() - start)} ms`);
  for (const patch of moves.values()) assert.ok(Number.isFinite(patch.x));
});
