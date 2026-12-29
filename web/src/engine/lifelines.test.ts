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
  return elements.map((e, i) => ({ version: 1, versionNonce: 1e7 + i, ...(toSceneElement(e) as El) }));
};
const dsl = (e: El) => e.customData?.dsl ?? {};
const apply = (elements: El[], moves: Map<string, LifelinePatch>) => elements.map((e) => ({ ...e, ...moves.get(e.id), version: e.version + (moves.has(e.id) ? 1 : 0) }));
const drag = (elements: El[], who: (e: El) => boolean, dx: number, dy: number) => elements.map((e) => (who(e) ? { ...e, x: e.x + dx, y: e.y + dy, version: e.version + 1 } : e));
/** Quanto cada pílula e nome está do meio da mensagem dele. */
const offsets = (els: El[]) =>
  els
    .filter((e) => ["epill", "elabel"].includes(dsl(e).k))
    .map((e) => {
      const msg = els.find((x) => x.id === dsl(e).edge)!;
      return Math.round(e.x + e.width / 2 - msg.x - (msg.points[0][0] + msg.points.at(-1)[0]) / 2);
    });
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

/** Arrasta um participante como o navegador faz (o quadrado e o nome), e acerta o resto. */
const step = (follow: ReturnType<typeof followLifelines>, els: El[], id: string, dx: number, dy: number) => {
  const dragged = drag(els, partsOf(id), dx, dy);
  return apply(dragged, follow.behind(dragged));
};
const lines = (els: El[]) => els.filter((e) => dsl(e).k === "life").map((e) => [e.x, e.y, e.height, e.points.at(-1)[1], dsl(e).cut ?? 0]);

for (const [name, code] of [
  ["uma mensagem", 'sequencia\napi "API"\nbanco "Banco"\napi > banco : consulta\n'],
  ["cinco mensagens", CODE],
] as const) {
  test(`${name}: descer além do fim da linha de vida e voltar deixa tudo como era, também depois de reabrir`, async () => {
    const { elements } = await compileDiagram(parseCode(code).diagram, code);
    const first: El[] = elements.map((e) => ({ version: 1, ...(toSceneElement(e) as El) }));
    const down = lifeOf(first, "api").height + 200;
    let follow = followLifelines();
    follow.behind(first);
    const low = step(follow, first, "api", 30, down);
    assert.equal(lifeOf(low, "api").height, 16, "a linha não some");
    // Desfazer (o participante volta) e refazer.
    const undone = step(follow, low, "api", -30, -down);
    assert.deepEqual(lines(undone), lines(first));
    assert.deepEqual(ends(undone), ends(first));
    const redone = step(follow, undone, "api", 30, down);
    assert.deepEqual([lines(redone), ends(redone)], [lines(low), ends(low)]);
    // Solto embaixo, salvo e reaberto: o JSON é o que sobra, e o fim verdadeiro continua lá.
    const reopened = JSON.parse(JSON.stringify(low)) as El[];
    follow = followLifelines();
    follow.behind(reopened);
    // Em dois tempos, e passando pelo meio do caminho.
    const half = step(follow, reopened, "api", -30, -150);
    const back = step(follow, half, "api", 0, -(down - 150));
    assert.deepEqual(lines(back), lines(first));
    assert.deepEqual(ends(back), ends(first));
  });
}

test("linha cortada redimensionada à mão vale o que está desenhado, e um `cut` hostil é ignorado", async () => {
  const first = await scene();
  for (const cut of [1e9, -Infinity, "-50", { toString: null }, 50]) {
    const hostile = first.map((e) => (dsl(e).k === "life" ? { ...e, customData: { dsl: { ...dsl(e), cut } } } : e));
    const follow = followLifelines();
    follow.behind(hostile);
    const out = step(follow, hostile, "api", 10, 20);
    assert.equal(lifeOf(out, "api").height, lifeOf(first, "api").height - 20, JSON.stringify(cut));
  }
});

test("mensagem arrastada para outra altura, com desvio lateral, continua indo com o participante", async () => {
  const first = await scene();
  const follow = followLifelines();
  follow.behind(first);
  const moved = first.map((e) => (dsl(e).k === "msg" && dsl(e).i === 0 ? { ...e, x: e.x + 4, y: e.y + 16, version: 2 } : e));
  assert.equal(follow.behind(moved).size, 0);
  const out = step(follow, moved, "api", 80, 0);
  assert.equal(ends(out)[0].b - ends(moved)[0].b, 80);
  assert.equal(ends(out)[0].a, ends(moved)[0].a);
});

test("duas pessoas arrastando participantes ao mesmo tempo: as mensagens entre eles seguem os dois", async () => {
  const first = await scene();
  const [a, b] = [followLifelines(), followLifelines()];
  a.behind(first);
  b.behind(first);
  // B solta o Banco enquanto A ainda segura a API.
  const fromB = step(b, first, "banco", 60, 0);
  const holding = drag(first, partsOf("api"), 40, 0);
  const touched = fromB.filter((e, i) => e.version !== first[i].version);
  a.accept(touched);
  const byId = new Map(touched.map((e) => [e.id, e]));
  const merged = holding.map((e) => byId.get(e.id) ?? e);
  const out = apply(merged, a.behind(merged));
  ends(out).forEach((m, i) => {
    const old = ends(first)[i];
    const moved = (id: string) => (id === "api" ? 40 : id === "banco" ? 60 : 0);
    assert.deepEqual([m.a - old.a, m.b - old.b], [moved(m.from), moved(m.to)], `mensagem ${i}`);
  });
  // O nome segue onde estava em relação ao meio da mensagem (o da autochamada fica ao lado do laço).
  assert.deepEqual(offsets(out), offsets(first));
});

/**
 * Duas páginas que se encontram: a regra de conflito da biblioteca (`shouldDiscardRemoteElement`). Fica a versão maior;
 * empatada, a de menor `versionNonce`. As duas páginas escolhem a mesma, qualquer que seja a ordem de chegada.
 */
const meet = (mine: El[], theirs: El[]) => {
  const other = new Map(theirs.map((e) => [e.id, e]));
  return mine.map((e) => {
    const t = other.get(e.id)!;
    return e.version > t.version || (e.version === t.version && e.versionNonce <= t.versionNonce) ? e : t;
  });
};
/** O que a página mudou ganha um `versionNonce` novo, como a biblioteca faz; `bias` diz quem ganha um empate. */
const stamp = (els: El[], was: El[], bias: number) => els.map((e, i) => (e.version !== was[i].version ? { ...e, versionNonce: bias + i } : e));
const touchedBy = (els: El[], base: El[]) => els.filter((e, i) => e.version !== base[i].version);
/** Quanto cada ponta está fora da linha de vida do participante dela. */
const miss = (els: El[]) => {
  const life = (id: string) => lifeOf(els, id).x;
  return ends(els).map((m) => [Math.abs(m.a - life(m.from)), Math.abs(m.b - life(m.to))]);
};

for (const [pair, down, by] of [[["api", "banco"], 0, [50, -35]], [["pessoa", "api"], 0, [50, -35]], [["pessoa", "banco"], 0, [50, -35]], [["api", "banco"], 90, [50, -35]], [["banco", "api"], 90, [50, -35]], [["api", "banco"], 0, [5, -5]], [["banco", "api"], 0, [-5, 5]]] as const) {
  for (const winner of ["mine", "theirs"] as const) {
    for (const order of ["a-primeiro", "b-primeiro"] as const) {
      test(`dois arrastos soltos no mesmo instante (${by[0] === 5 || by[0] === -5 ? "curtos, 5 px, " : ""}${pair.join(" e ")}${pair.join() === "pessoa,banco" ? ", controle: sem mensagem entre eles" : ""}${down ? `, ${pair[0]} desce ${down}` : ""}, ganha ${winner}, ${order}): toda ponta termina na linha, nas duas páginas, e param de escrever`, async () => {
        const first = await scene();
        const [a, b] = [followLifelines(), followLifelines()];
        a.behind(first);
        b.behind(first);
        // Quem ganha um empate de versão: o de menor `versionNonce`.
        const [biasA, biasB] = winner === "mine" ? [0, 1e6] : [1e6, 0];
        const fromA = stamp(step(a, first, pair[0], by[0], down), first, biasA);
        const fromB = stamp(step(b, first, pair[1], by[1], 0), first, biasB);
        const [sentA, sentB] = [touchedBy(fromA, first), touchedBy(fromB, first)];
        // A ordem de chegada: quem recebe primeiro o do outro, antes ou depois de acertar o seu.
        let onA = meet(fromA, fromB);
        let onB = meet(fromB, fromA);
        a.accept(sentB);
        b.accept(sentA);
        const rounds = order === "a-primeiro" ? [a, b] : [b, a];
        const pages = new Map([[a, onA], [b, onB]]);
        for (const follow of rounds) {
          const els = pages.get(follow)!;
          pages.set(follow, stamp(apply(els, follow.behind(els)), els, follow === a ? biasA : biasB));
        }
        [onA, onB] = [pages.get(a)!, pages.get(b)!];
        // O que cada página escreveu no acerto chega à outra, que pode acertar de novo; até parar.
        for (let round = 0; round < 6; round++) {
          const [nextA, nextB] = [meet(onA, onB), meet(onB, onA)];
          // A página recebe o que a outra tem de diferente do que ela tem.
          const differs = (x: El[], y: El[]) => x.filter((e, i) => e.version !== y[i].version || e.versionNonce !== y[i].versionNonce);
          a.accept(differs(onB, onA));
          b.accept(differs(onA, onB));
          [onA, onB] = [stamp(apply(nextA, a.behind(nextA)), nextA, biasA), stamp(apply(nextB, b.behind(nextB)), nextB, biasB)];
        }
        for (const [name, els] of [["A", onA], ["B", onB]] as const) {
          for (const row of miss(els)) assert.ok(row[0] <= 2 && row[1] <= 2, `${name}: ${JSON.stringify(miss(els))}`);
          assert.equal(a.behind(els).size + b.behind(els).size, 0, `${name} ainda escreve`);
        }
      });
    }
  }
}

test("`cut` negativo enorme numa linha já cortada é ignorado, como os outros valores inválidos", async () => {
  const first = await scene();
  const down = lifeOf(first, "api").height + 200;
  const follow = followLifelines();
  follow.behind(first);
  const low = step(follow, first, "api", 0, down);
  assert.equal(lifeOf(low, "api").height, 16);
  for (const cut of [-1e9, -Number.MAX_VALUE]) {
    const hostile = low.map((e) => (dsl(e).k === "life" ? { ...e, customData: { dsl: { ...dsl(e), cut } } } : e));
    const other = followLifelines();
    other.behind(hostile);
    const out = step(other, hostile, "api", 0, -down);
    assert.ok(lifeOf(out, "api").height < 1e6, String(cut));
    assert.equal(lifeOf(out, "api").height, 16 + down, String(cut));
  }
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

// Milhares de linhas e mensagens do mesmo id que andam juntas, e números enormes: cada entrada é um teste, para medir uma a uma.
{
  const n = 20_000;
  const piece = (i: number, k: string, x: number, extra: El = {}): El => ({
    id: `${k}${i}`,
    type: k === "node" ? "rectangle" : k === "life" ? "line" : "arrow",
    x,
    y: k === "life" ? 40 : k === "msg" ? 100 : 0,
    width: k === "node" ? 80 : 0,
    height: k === "node" ? 40 : 400,
    version: 1,
    points: k === "node" ? undefined : [[0, 0], [0, 400]],
    customData: { dsl: { k, id: "a", from: "a", to: "a" } },
    ...extra,
  });
  const at = (x: number): El[] => [
    ...Array.from({ length: n }, (_, i) => piece(i, "node", x - 40)),
    ...Array.from({ length: n }, (_, i) => piece(i, "life", x)),
    ...Array.from({ length: n }, (_, i) => piece(i, "msg", x)),
  ];
  // Também o salto de um extremo finito ao oposto: a diferença não cabe num número.
  for (const [from, far] of [[0, 10], [0, 1e15], [0, 1.7e308], [-1.7e308, 1.7e308]]) test(`acerto das pontas com entrada hostil, de ${from} a ${far}, dentro do tempo`, () => {
    const follow = followLifelines();
    const label = (id: string, k: string): El => ({ id, type: "text", x: from, y: 120, width: 10, height: 10, version: 1, customData: { dsl: { k, edge: "msg0" } } });
    // Com o nome e a pílula de uma autochamada (as duas pontas andam o mesmo): a soma dos dois saltos não cabe num número.
    const messages = [...at(from).slice(2 * n), label("nome", "elabel"), label("pilula", "epill")];
    follow.behind([...at(from).slice(0, 2 * n), ...messages]);
    const start = performance.now();
    const finiteAll = (patches: Map<string, LifelinePatch>, what: string) => {
      for (const patch of patches.values()) {
        assert.ok(Number.isFinite(patch.x), `${what} ${from} a ${far}: x ${patch.x}`);
        for (const point of patch.points ?? []) assert.ok(point.every(Number.isFinite), `${what} ${from} a ${far}: pontos ${JSON.stringify(point)}`);
        assert.ok(patch.width === undefined || Number.isFinite(patch.width), `${what} ${from} a ${far}: largura ${patch.width}`);
      }
    };
    // Esta página leva a linha e o quadrado (e escreve as pontas)...
    const moved = [...at(far).slice(0, 2 * n), ...messages];
    const wrote = follow.behind(moved);
    finiteAll(wrote, "ao seguir");
    // ... e uma versão de fora traz as pontas de volta ao lugar antigo: a que esta página escreveu volta ao de depois.
    const back = [...at(far).slice(0, 2 * n), ...at(from).slice(2 * n).map((e) => ({ ...e, version: 7 })), label("nome", "elabel"), label("pilula", "epill")];
    follow.accept(back);
    for (let round = 0; round < 3; round++) finiteAll(follow.behind(back), "ao repor");
    assert.ok(performance.now() - start < 3000, `${far}: ${Math.round(performance.now() - start)} ms`);
  });
}

/** Põe a ponta `end` da mensagem de `from` a `to` à distância `by` da linha de vida dela, como quem a arrasta à mão. */
const nudge = (els: El[], from: string, to: string, end: 0 | 1, by: number) => {
  const msg = els.find((e) => dsl(e).k === "msg" && dsl(e).from === from && dsl(e).to === to)!;
  const abs = msg.points.map(([px]: number[]) => msg.x + px);
  abs[end ? abs.length - 1 : 0] = lifeOf(els, end ? to : from).x + by;
  const points = abs.map((v: number, i: number) => [v - abs[0], msg.points[i][1]]);
  const xs = points.map(([px]: number[]) => px);
  return els.map((e) => (e.id === msg.id ? { ...e, x: abs[0], width: Math.max(...xs) - Math.min(...xs), points, version: e.version + 1 } : e));
};

test("a ponta que a pessoa põe à mão perto do lugar antigo da linha fica onde ela a deixou", async () => {
  const first = await scene();
  const oldX = lifeOf(first, "api").x;
  // Um colaborador leva a API 60 px, com a linha e as pontas das mensagens.
  const peer = followLifelines();
  peer.behind(first);
  const fromPeer = step(peer, first, "api", 60, 0);
  const sent = fromPeer.filter((e, i) => e.version !== first[i].version);
  const follow = followLifelines();
  follow.behind(first);
  follow.accept(sent);
  const page = fromPeer;
  assert.equal(follow.behind(page).size, 0, "o que o colaborador levou não se refaz");
  // Depois, a pessoa põe à mão a ponta de `pedido` perto de onde a linha estava, e a de `consulta` também.
  for (const by of [-7, 2]) {
    // `nudge` mede da linha de agora; o alvo é `by` px do lugar antigo.
    const moved = nudge(page, "pessoa", "api", 1, oldX + by - lifeOf(page, "api").x);
    const msg = moved.find((e) => dsl(e).k === "msg" && dsl(e).from === "pessoa" && dsl(e).to === "api")!;
    const patch = follow.behind(moved);
    assert.equal(patch.has(msg.id), false, `ponta a ${by} px do lugar antigo da linha: ${JSON.stringify(patch.get(msg.id))}`);
  }
});

test("a seleção inteira movida alguns pixels leva cada ponta o mesmo tanto, também a que está um pouco fora da linha", async () => {
  const first = await scene();
  const off = nudge(first, "pessoa", "api", 1, 3);
  for (const by of [5, -5, 9]) {
    const follow = followLifelines();
    follow.behind(off);
    const all = drag(off, () => true, by, 0);
    assert.equal(follow.behind(all).size, 0, `movida ${by} px`);
  }
});

/** Duas páginas: o que uma escreve chega à outra, que o recebe como de fora e pode acertar de novo. */
const send = (to: ReturnType<typeof followLifelines>, page: El[], from: El[], was: El[]) => {
  const changed = from.filter((e, i) => e.version !== was[i].version);
  to.accept(changed);
  const byId = new Map(changed.map((e) => [e.id, e]));
  return page.map((e) => byId.get(e.id) ?? e);
};

test("duas páginas: a ponta que a pessoa põe à mão depois do arrasto fica onde ela a deixou também na página do colaborador", async () => {
  const first = await scene();
  const oldX = lifeOf(first, "api").x;
  const [a, b] = [followLifelines(), followLifelines()];
  a.behind(first);
  b.behind(first);
  const dragged = step(a, first, "api", 60, 0);
  let onB = send(b, first, dragged, first);
  assert.equal(b.behind(onB).size, 0, "o que A levou não se refaz em B");
  for (const by of [2, -7]) {
    const placed = nudge(dragged, "pessoa", "api", 1, oldX + by - lifeOf(dragged, "api").x);
    assert.equal(a.behind(placed).size, 0, "A deixa a ponta onde a pôs");
    onB = send(b, onB, placed, dragged);
    assert.equal(b.behind(onB).size, 0, `B não escreve: ponta a ${by} px do lugar antigo`);
  }
  // Edição de B depois da troca (daqui, não de fora): também fica onde B a pôs.
  const mine = nudge(onB, "pessoa", "api", 1, oldX + 2 - lifeOf(onB, "api").x);
  assert.equal(b.behind(mine).size, 0, "a ponta que B põe à mão fica");
  // E a de A, mais uma vez, depois de B ter editado: chega como outra versão e não é refeita.
  const again = nudge(dragged, "pessoa", "api", 1, oldX - 5 - lifeOf(dragged, "api").x);
  assert.equal(b.behind(send(b, mine, again, dragged)).size, 0, "nova edição de A");
});

test("duas páginas: a seleção inteira movida alguns pixels, com a ponta um pouco fora da linha, não faz a outra página escrever", async () => {
  const first = await scene();
  const off = nudge(first, "pessoa", "api", 1, 3);
  for (const by of [5, -5, 9]) {
    const [a, b] = [followLifelines(), followLifelines()];
    a.behind(off);
    b.behind(off);
    const all = drag(off, () => true, by, 0);
    assert.equal(a.behind(all).size, 0);
    const onB = send(b, off, all, off);
    assert.equal(b.behind(onB).size, 0, `movida ${by} px`);
  }
});

test("duas páginas: outra linha que anda depois não rearma as mensagens da primeira; a ponta posta à mão por A não é movida em B", async () => {
  const first = await scene();
  const oldX = lifeOf(first, "api").x;
  const [a, b] = [followLifelines(), followLifelines()];
  a.behind(first);
  b.behind(first);
  // 1. A leva a API; B recebe.
  const dragged = step(a, first, "api", 60, 0);
  let onB = send(b, first, dragged, first);
  assert.equal(b.behind(onB).size, 0);
  // 2. B leva a Pessoa, e A recebe e acerta.
  const afterPerson = step(b, onB, "pessoa", -40, 0);
  let onA = send(a, dragged, afterPerson, onB);
  onA = apply(onA, a.behind(onA));
  // 3. B leva o Banco (outra linha que anda), e A recebe e acerta.
  const afterBank = step(b, afterPerson, "banco", 30, 0);
  onA = send(a, onA, afterBank, afterPerson);
  onA = apply(onA, a.behind(onA));
  // 4. A põe à mão a ponta de `pedido` a 2 px de onde a API estava: B não a move.
  const placed = nudge(onA, "pessoa", "api", 1, oldX + 2 - lifeOf(onA, "api").x);
  assert.equal(a.behind(placed).size, 0, "A deixa a ponta onde a pôs");
  onB = send(b, afterBank, placed, onA);
  const patch = b.behind(onB);
  assert.equal(patch.size, 0, `B não escreve: ${JSON.stringify([...patch])}`);
});

/** Um gerador de números com semente fixa, para o teste repetir igual. */
const seeded = (seed: number) => () => (seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296;

for (const seed of Array.from({ length: 16 }, (_, i) => i + 1)) {
  test(`duas páginas, semente ${seed}: arrastos e pontas postas à mão, uma edição por vez, e quem recebe nunca escreve`, async () => {
    const first = await scene();
    const random = seeded(seed);
    const pick = <T>(list: readonly T[]) => list[Math.floor(random() * list.length)];
    const pages = [{ follow: followLifelines(), els: first }, { follow: followLifelines(), els: first }];
    for (const page of pages) page.follow.behind(first);
    const people = ["pessoa", "api", "banco"];
    const messages = [["pessoa", "api"], ["api", "banco"], ["banco", "api"], ["api", "pessoa"]] as const;
    // Os x por onde cada linha já passou: a ponta posta à mão volta, às vezes, exatamente a um deles.
    const been = new Map(people.map((id) => [id, [lifeOf(first, id).x]]));
    const log: string[] = [];
    for (let step_ = 0; step_ < 20; step_++) {
      const [me, other] = random() < 0.5 ? [pages[0], pages[1]] : [pages[1], pages[0]];
      let after: El[];
      const kind = random();
      if (kind < 0.25) {
        // Move a mensagem inteira à mão: fica onde foi solta, e a outra página não escreve.
        const [from, to] = pick(messages);
        const [dx, dy] = [pick([-30, 30, 12]), pick([0, 40])];
        const id = messageId(me.els, from, to);
        log.push(`${me === pages[0] ? "A" : "B"} move ${from}>${to} inteira ${dx},${dy}`);
        after = drag(me.els, (e) => e.id === id, dx, dy);
      } else if (kind < 0.6) {
        const [id, dx, dy] = [pick(people), Math.round(random() * 120 - 60), random() < 0.3 ? 90 : 0];
        log.push(`${me === pages[0] ? "A" : "B"} arrasta ${id} ${dx},${dy}`);
        after = step(me.follow, me.els, id, dx, dy);
      } else {
        const [from, to] = pick(messages);
        const end = random() < 0.5 ? 0 : 1;
        const owner = end ? to : from;
        const target = random() < 0.5 ? pick(been.get(owner)!) + pick([0, 2, -2]) : lifeOf(me.els, owner).x + Math.round(random() * 16 - 8);
        log.push(`${me === pages[0] ? "A" : "B"} põe à mão ${from}>${to} ponta ${end} em ${target}`);
        after = nudge(me.els, from, to, end, target - lifeOf(me.els, owner).x);
        after = apply(after, me.follow.behind(after));
      }
      for (const id of people) been.get(id)!.push(lifeOf(after, id).x);
      assert.equal(me.follow.behind(after).size, 0, `quem escreveu para de escrever: ${log.join("; ")}`);
      const received = send(other.follow, other.els, after, me.els);
      const patch = other.follow.behind(received);
      assert.equal(patch.size, 0, `quem recebe não escreve: ${log.join("; ")} => ${JSON.stringify([...patch.keys()])}`);
      me.els = after;
      other.els = received;
    }
  });
}

for (const dy of [0, 40]) {
  test(`duas páginas: B move a mensagem inteira (dy ${dy}) ou põe a ponta no x antigo em outra altura, depois de A levar o participante: A não escreve`, async () => {
    const first = await scene();
    const oldBank = lifeOf(first, "banco").x;
    const msgId = first.find((e) => dsl(e).k === "msg" && dsl(e).from === "api" && dsl(e).to === "banco")!.id;
    for (const how of ["inteira", "ponta", "inteira depois de outras edições de A"]) {
      const [a, b] = [followLifelines(), followLifelines()];
      a.behind(first);
      b.behind(first);
      // A leva o Banco sozinho, sem conflito: a página de A escreve `consulta`, e B recebe sem escrever.
      let onA = step(a, first, "banco", 30, 0);
      let onB = send(b, first, onA, first);
      assert.equal(b.behind(onB).size, 0, "B recebe sem escrever");
      if (how.includes("outras")) {
        const more = step(a, onA, "pessoa", 20, 0);
        onB = send(b, onB, more, onA);
        assert.equal(b.behind(onB).size, 0);
        onA = more;
      }
      // B mexe na mensagem: o que chega a A é uma edição posterior.
      let edited: El[];
      if (how === "ponta") {
        const msg = onB.find((e) => e.id === msgId)!;
        const points = msg.points.map((q: number[], i: number) => (i === msg.points.length - 1 ? [oldBank - msg.x, dy] : q));
        edited = onB.map((e) => (e.id === msgId ? { ...e, points, width: Math.max(...points.map((q: number[]) => q[0])), version: e.version + 1 } : e));
      } else {
        edited = drag(onB, (e) => e.id === msgId, -30, dy);
      }
      assert.equal(b.behind(edited).size, 0, "B deixa o que pôs");
      const received = send(a, onA, edited, onB);
      const patch = a.behind(received);
      assert.equal(patch.size, 0, `${how}, dy ${dy}: A não escreve: ${JSON.stringify([...patch])}`);
    }
  });
}

test("`turns` de uma mensagem passa pelo filtro do navegador como veio, e o resto de `dsl` também", async () => {
  const { safeElement } = await import("./safe.ts");
  const msg = { id: "m", type: "arrow", customData: { dsl: { k: "msg", from: "a", to: "b", turns: [3, 1] }, hostil: 1 } };
  assert.deepEqual(safeElement(msg), { id: "m", type: "arrow", customData: { dsl: { k: "msg", from: "a", to: "b", turns: [3, 1] } } });
});

// ── Várias páginas e a rede entre elas ────────────────────────────────────────────────────────────────────────────
// Cada edição de uma página vira um lote que as outras recebem, em qualquer ordem. Quem recebe junta pela regra de
// conflito da biblioteca (versão maior; empatada, o menor `versionNonce`), avisa o acerto (`accept`) e acerta o que lhe cabe.

type Page = { follow: ReturnType<typeof followLifelines>; els: El[]; inbox: El[][] };
const world = async (count: number, seed: number, start?: El[]) => {
  const first = start ?? (await scene());
  const pages: Page[] = Array.from({ length: count }, () => ({ follow: followLifelines(), els: first, inbox: [] }));
  for (const page of pages) page.follow.behind(first);
  return { first, random: seeded(seed), pages };
};
type World = Awaited<ReturnType<typeof world>>;
/** A biblioteca sorteia um `versionNonce` novo a cada mudança. */
const renonce = (w: World, els: El[], was: El[]) => els.map((e, i) => (e.version !== was[i].version ? { ...e, versionNonce: 1 + Math.floor(w.random() * 1e9) } : e));
/** Acerta o que o código acerta, até parar; devolve os elementos e quantos patches escreveu. */
const settle = (w: World, page: Page, els: El[]) => {
  let written = 0;
  for (let round = 0; ; round++) {
    assert.ok(round < 10, "a página não para de escrever");
    const patch = page.follow.behind(els);
    if (!patch.size) return { els, written };
    written += patch.size;
    els = renonce(w, apply(els, patch), els);
  }
};
const changedFrom = (els: El[], was: El[]) => els.filter((e, k) => e.version !== was[k].version || e.versionNonce !== was[k].versionNonce);
/** A pessoa da página `i` faz `after`; a página acerta e manda o que mudou às outras. Devolve quantos patches escreveu. */
const publish = (w: World, i: number, after: El[]) => {
  const page = w.pages[i];
  const mine = renonce(w, after, page.els);
  const { els, written } = settle(w, page, mine);
  const batch = changedFrom(els, page.els);
  page.els = els;
  for (const [k, other] of w.pages.entries()) if (k !== i && batch.length) other.inbox.push(batch);
  return written;
};
/** A página `i` recebe o lote `index` da sua caixa de entrada. Devolve quantos patches escreveu ao acertar. */
const deliver = (w: World, i: number, index: number) => {
  const page = w.pages[i];
  const [batch] = page.inbox.splice(index, 1);
  page.follow.accept(batch);
  const byId = new Map(batch.map((e) => [e.id, e]));
  const merged = page.els.map((e) => {
    const r = byId.get(e.id);
    if (!r) return e;
    return e.version > r.version || (e.version === r.version && e.versionNonce <= r.versionNonce) ? e : r;
  });
  const { els, written } = settle(w, page, merged);
  const sent = changedFrom(els, merged);
  page.els = els;
  for (const [k, other] of w.pages.entries()) if (k !== i && sent.length) other.inbox.push(sent);
  return written;
};
/** Entrega tudo, em ordem sorteada, até a rede esvaziar. Devolve quantos patches as páginas escreveram ao receber. */
const drain = (w: World) => {
  let written = 0;
  for (let turn = 0; w.pages.some((p) => p.inbox.length); turn++) {
    assert.ok(turn < 3000, "a rede não esvazia");
    const waiting = w.pages.flatMap((p, i) => (p.inbox.length ? [i] : []));
    const i = waiting[Math.floor(w.random() * waiting.length)];
    written += deliver(w, i, Math.floor(w.random() * w.pages[i].inbox.length));
  }
  return written;
};
const same2 = (w: World, what: string) => {
  const view = (els: El[]) => JSON.stringify(els.map((e) => [e.id, e.version, e.versionNonce, e.x, e.y, e.width, e.height, e.points, e.customData]));
  for (const page of w.pages.slice(1)) assert.equal(view(page.els), view(w.pages[0].els), `${what}: as telas são diferentes`);
};
const onLines = (w: World, what: string) => {
  for (const [i, page] of w.pages.entries()) for (const row of miss(page.els)) assert.ok(row[0] <= 2 && row[1] <= 2, `${what}: página ${i}: ${JSON.stringify(miss(page.els))}`);
};
const pick = <T>(w: World, list: readonly T[]) => list[Math.floor(w.random() * list.length)];
const PEOPLE = ["pessoa", "api", "banco"];
const messageId = (els: El[], from: string, to: string) => els.find((e) => dsl(e).k === "msg" && dsl(e).from === from && dsl(e).to === to)!.id;
/** Cada página arrasta só os participantes que são dela, em vários passos; as páginas andam intercaladas, sem entregar nada. */
const dragsInSteps = (w: World, owner: Record<string, number>, steps: number) => {
  const todo = w.pages.flatMap((_, i) => Array.from({ length: steps }, () => i));
  // As edições de cada página seguem em ordem; entre páginas, a ordem é sorteada.
  for (let n = todo.length; n > 1; n--) {
    const j = Math.floor(w.random() * n);
    [todo[n - 1], todo[j]] = [todo[j], todo[n - 1]];
  }
  for (const i of todo) {
    const id = pick(w, PEOPLE.filter((p) => owner[p] === i));
    const [dx, dy] = [Math.round(w.random() * 120 - 60), w.random() < 0.3 ? 60 : 0];
    publish(w, i, drag(w.pages[i].els, partsOf(id), dx, dy));
  }
};

for (const seed of Array.from({ length: 12 }, (_, i) => i + 1)) {
  test(`duas pessoas arrastando participantes ao mesmo tempo, em vários passos, mensagens entregues em qualquer ordem (semente ${seed}): as pontas acabam nas linhas e as duas telas ficam iguais`, async () => {
    const w = await world(2, seed);
    const owner = { pessoa: 0, banco: 1, api: Math.floor(w.random() * 2) };
    dragsInSteps(w, owner, 2 + Math.floor(w.random() * 4));
    drain(w);
    same2(w, `semente ${seed}`);
    onLines(w, `semente ${seed}`);
    for (const page of w.pages) assert.equal(page.follow.behind(page.els).size, 0, "param de escrever");
  });

  test(`três páginas ao mesmo tempo e depois edições à mão (semente ${seed}): as pontas acabam nas linhas, e nenhuma página escreve o que não devia`, async () => {
    const w = await world(3, seed);
    dragsInSteps(w, { pessoa: 0, api: 1, banco: 2 }, 2 + Math.floor(w.random() * 3));
    drain(w);
    same2(w, `semente ${seed}, arrastos`);
    onLines(w, `semente ${seed}, arrastos`);
    // Depois, uma edição à mão por vez, entregue a todas: ninguém escreve, nem quem editou, nem quem recebeu.
    const been = new Map(PEOPLE.map((id) => [id, [lifeOf(w.first, id).x, lifeOf(w.pages[0].els, id).x]]));
    const pairs = [["pessoa", "api"], ["api", "banco"], ["banco", "api"], ["api", "pessoa"]] as const;
    const log: string[] = [];
    for (let n = 0; n < 8; n++) {
      const i = Math.floor(w.random() * 3);
      const els = w.pages[i].els;
      const [from, to] = pick(w, pairs);
      let after: El[];
      if (w.random() < 0.5) {
        const end = w.random() < 0.5 ? 0 : 1;
        const owner = end ? to : from;
        const target = w.random() < 0.5 ? pick(w, been.get(owner)!) + pick(w, [0, 2, -2]) : lifeOf(els, owner).x + Math.round(w.random() * 16 - 8);
        log.push(`${i} põe ${from}>${to} ponta ${end} em ${target}`);
        after = nudge(els, from, to, end, target - lifeOf(els, owner).x);
      } else {
        const [dx, dy] = [pick(w, [-30, 30, 12]), pick(w, [0, 40])];
        log.push(`${i} move ${from}>${to} inteira ${dx},${dy}`);
        after = drag(els, (e) => e.id === messageId(els, from, to), dx, dy);
      }
      const written = publish(w, i, after) + drain(w);
      assert.equal(written, 0, `escrita indevida: ${log.join("; ")}`);
      same2(w, log.join("; "));
    }
  });
}

for (const seed of Array.from({ length: 16 }, (_, i) => i + 1)) {
  for (const [dx, dy] of [[30, 0], [-30, 0], [30, 40], [-24, 36]] as const) {
    test(`depois do conflito, mover a mensagem inteira à mão (${dx},${dy}, semente ${seed}): ela fica onde foi solta, em todas as páginas`, async () => {
      const w = await world(2, seed);
      // Dois arrastos soltos no mesmo instante, em qualquer ordem de chegada.
      publish(w, 0, drag(w.pages[0].els, partsOf("api"), 50, 0));
      publish(w, 1, drag(w.pages[1].els, partsOf("banco"), -35, 0));
      drain(w);
      onLines(w, "depois do conflito");
      // Um arrasto sozinho, sem conflito, que quem recebe não precisa acertar.
      const j = Math.floor(w.random() * 2);
      publish(w, j, drag(w.pages[j].els, partsOf("banco"), 30, 0));
      assert.equal(drain(w), 0, "o arrasto sozinho não escreve na outra página");
      onLines(w, "depois do arrasto sozinho");
      const id = messageId(w.pages[0].els, "api", "banco");
      const was = w.pages[0].els.find((e) => e.id === id)!;
      const i = Math.floor(w.random() * 2);
      const written = publish(w, i, drag(w.pages[i].els, (e) => e.id === id, dx, dy)) + drain(w);
      assert.equal(written, 0, "ninguém escreve");
      same2(w, "depois de mover");
      for (const page of w.pages) {
        const now = page.els.find((e) => e.id === id)!;
        assert.deepEqual([now.x, now.y, now.width, JSON.stringify(now.points)], [was.x + dx, was.y + dy, was.width, JSON.stringify(was.points)]);
      }
    });
  }
}

test("versão antiga restaurada por outra pessoa, com as linhas em outro x, não é desfeita", async () => {
  const w = await world(2, 1);
  publish(w, 0, drag(w.pages[0].els, partsOf("banco"), 30, 0));
  drain(w);
  onLines(w, "antes de restaurar");
  // A outra pessoa restaura o desenho de antes: o conteúdo antigo, todo com versão maior.
  const restored = w.first.map((e) => ({ ...e, version: e.version + 10 }));
  assert.equal(publish(w, 1, restored) + drain(w), 0, "ninguém escreve por cima do que foi restaurado");
  same2(w, "depois de restaurar");
  for (const page of w.pages) assert.deepEqual(page.els.map((e) => [e.id, e.x, e.y, e.width, JSON.stringify(e.points)]), w.first.map((e) => [e.id, e.x, e.y, e.width, JSON.stringify(e.points)]));
});

for (const [by, seed] of [[10, 3], [-12, 4], [20, 5], [7, 11], [-30, 12], [15, 13], [-5, 14], [23, 15]]) {
  test(`restaurar uma versão em que a ponta estava ${by} px fora da linha (semente ${seed}), com a linha no mesmo x: ninguém escreve e a ponta fica onde a versão a tinha`, async () => {
    const w = await world(2, seed);
    const lineX = lifeOf(w.first, "banco").x;
    const endOf = (els: El[]) => ends(els).find((m) => m.from === "api" && m.to === "banco")!.b;
    // A põe a ponta de chegada de `consulta` fora da linha do Banco: é a versão V1.
    publish(w, 0, nudge(w.pages[0].els, "api", "banco", 1, by));
    drain(w);
    const v1 = w.pages[0].els;
    assert.equal(Math.round(endOf(v1)), Math.round(lineX + by));
    // Depois volta a ponta à linha, arrasta o Banco e desfaz: a linha fica no mesmo x de V1, e os turnos subiram.
    publish(w, 0, nudge(w.pages[0].els, "api", "banco", 1, 0));
    drain(w);
    publish(w, 0, drag(w.pages[0].els, partsOf("banco"), 30, 0));
    drain(w);
    publish(w, 0, drag(w.pages[0].els, partsOf("banco"), -30, 0));
    drain(w);
    assert.equal(lifeOf(w.pages[0].els, "banco").x, lineX);
    const now = w.pages[1].els;
    const message = now.find((e) => dsl(e).k === "msg" && dsl(e).from === "api" && dsl(e).to === "banco")!;
    assert.ok(dsl(message).turns[1] >= 2, `os turnos subiram: ${JSON.stringify(dsl(message).turns)}`);
    // B restaura V1 como o servidor (`RestoreTo`): versão acima da atual, e cada ponta com o maior dos turnos.
    const restored = v1.map((e) => {
      const cur = now.find((x) => x.id === e.id)!;
      const turns = dsl(e).k === "msg" ? [0, 1].map((n) => Math.max(dsl(e).turns?.[n] ?? 0, dsl(cur).turns?.[n] ?? 0)) : undefined;
      return { ...e, version: cur.version + 1, versionNonce: 1 + Math.floor(w.random() * 1e9), ...(turns ? { customData: { dsl: { ...dsl(e), turns } } } : {}) };
    });
    // A página que restaura também recebe o resultado (a restauração passa por `applyRemote`).
    for (const page of w.pages) page.inbox.push(restored);
    assert.equal(drain(w), 0, "ninguém escreve ao receber a versão restaurada");
    same2(w, "depois de restaurar");
    for (const page of w.pages) assert.equal(Math.round(endOf(page.els)), Math.round(lineX + by));
  });
}

// Sem a cópia a 45 px de altura: com ela sobreposta ao original, a `main` também erra, no emparelhamento do participante com a
// linha (nada a ver com o acerto por turno; o acerto por turno desligado falha igual).
for (const [dx, dy, copyFirst] of [[45, 0, false], [45, 0, true], [58, 0, false], [58, 0, true], [58, 300, false], [58, 300, true], [58, 2000, false], [58, 2000, true], [58, -2000, false], [58, -2000, true]] as const) test(`Aplicar com uma cópia do diagrama ${dx} px ao lado e ${dy} px de altura, ${copyFirst ? "antes" : "depois"} do original na lista: a ponta do original fica na linha dele na outra página, como na main`, async () => {
  for (const seed of [1, 2, 3, 4, 5, 6]) {
    const code = await scene();
    const copy = code.map((e) => ({ ...e, id: `${e.id}-copia`, x: e.x + dx, y: e.y + dy }));
    const w = await world(2, seed, copyFirst ? [...copy, ...code] : [...code, ...copy]);
    const original = (e: El) => !e.id.endsWith("-copia");
    // `miss` procura a linha pelo código: só as peças do original, e as da cópia à parte, cada uma na linha dela.
    const onOriginal = (what: string) => {
      for (const [i, page] of w.pages.entries()) for (const part of [original, (e: El) => !original(e)]) for (const row of miss(page.els.filter(part))) assert.ok(row[0] <= 2 && row[1] <= 2, `${what}: página ${i}: ${JSON.stringify(row)}`);
    };
    // A arrasta a API 58 px; as duas páginas recebem tudo.
    publish(w, 0, drag(w.pages[0].els, (e) => original(e) && !!partsOf("api")(e), 58, 0));
    drain(w);
    onOriginal(`depois do arrasto (semente ${seed})`);
    // Aplicar: as peças do original voltam ao lugar do código, sem `turns`, com versão acima da atual.
    const applied = w.pages[0].els.map((e) => {
      const was = code.find((c) => c.id === e.id);
      return was ? { ...was, version: e.version + 1 } : e;
    });
    publish(w, 0, applied);
    drain(w);
    onOriginal(`depois de Aplicar (semente ${seed})`);
    same2(w, `depois de Aplicar (semente ${seed})`);
  }
});

// Muitas cópias do diagrama no mesmo lugar ou quase: a procura lê só as primeiras linhas de cada gaveta (`PER_SPOT`), e a linha
// certa podia ficar de fora. Cada cópia fica deslocada da anterior; o original entra antes, no meio ou depois delas.
test("Aplicar com 1 a 30 cópias empilhadas: nenhuma ponta do original fica fora da linha dele", async () => {
  let run = 0;
  for (const count of [1, 4, 7, 8, 9, 12, 30]) {
    for (const place of ["antes", "no meio", "depois"] as const) {
      for (const [dx, dy] of [[0, 2000], [0, -2000], [3, 2000], [58, 0], [20, 300], [2, -300]] as const) {
        for (const by of [58, -40, 30]) {
          const code = await scene();
          const copies = Array.from({ length: count }, (_, k) => code.map((e) => ({ ...e, id: `${e.id}-c${k}`, x: e.x + dx * (k + 1), y: e.y + dy * (k + 1) })));
          const at = place === "antes" ? 0 : place === "depois" ? count : Math.floor(count / 2);
          const first = [...copies.slice(0, at).flat(), ...code, ...copies.slice(at).flat()];
          const w = await world(2, 100 + run++, first);
          const mine = (e: El) => code.some((c) => c.id === e.id);
          const what = `${count} cópias, original ${place}, (${dx},${dy}), arrasto ${by}`;
          const onOriginal = (when: string) => {
            for (const [i, page] of w.pages.entries()) for (const row of miss(page.els.filter(mine))) assert.ok(row[0] <= 2 && row[1] <= 2, `${what}, ${when}: página ${i}: ${JSON.stringify(row)}`);
          };
          publish(w, 0, drag(w.pages[0].els, (e) => mine(e) && !!partsOf("api")(e), by, 0));
          drain(w);
          onOriginal("depois do arrasto");
          publish(w, 0, w.pages[0].els.map((e) => {
            const was = code.find((c) => c.id === e.id);
            return was ? { ...was, version: e.version + 1 } : e;
          }));
          drain(w);
          onOriginal("depois de Aplicar");
        }
      }
    }
  }
});

test("`turns` ausente, negativo, texto, enorme ou de outro tipo vale 0, e o que se escreve é inteiro de 0 a 1e9", async () => {
  const first = await scene();
  // [o que a mensagem trazia, os turnos de `pessoa > api` depois de a API andar]: a ponta da API (a segunda) sobe um.
  const cases: [unknown, number[]][] = [
    [undefined, [0, 1]], [null, [0, 1]], ["[3,1]", [0, 1]], [[-5, 3], [0, 4]], [["7", 2], [0, 3]], [[1e12, 2e9], [0, 1]], [[1.5, Number.NaN], [0, 1]],
    [[null, {}], [0, 1]], [[], [0, 1]], [[1], [1, 1]], [{ 0: 4 }, [0, 1]], [[Number.MAX_SAFE_INTEGER, -1], [0, 1]], [[4, 2], [4, 3]], [[1e9, 1e9], [1e9, 1e9]],
  ];
  for (const [turns, want] of cases) {
    const els = first.map((e) => (dsl(e).k === "msg" ? { ...e, customData: { dsl: { ...dsl(e), ...(turns === undefined ? {} : { turns }) } } } : e));
    const follow = followLifelines();
    follow.behind(els);
    const out = step(follow, els, "api", 60, 0);
    for (const e of out.filter((x) => dsl(x).k === "msg")) {
      const got = dsl(e).turns;
      if (got === undefined) continue;
      assert.ok(Array.isArray(got) && got.length === 2 && got.every((n: unknown) => Number.isInteger(n) && (n as number) >= 0 && (n as number) <= 1e9), `${JSON.stringify(turns)} => ${JSON.stringify(got)}`);
    }
    const moved = out.find((e) => dsl(e).k === "msg" && dsl(e).from === "pessoa" && dsl(e).to === "api")!;
    assert.deepEqual(dsl(moved).turns, want, JSON.stringify(turns));
  }
});
