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

for (const [pair, down] of [[["api", "banco"], 0], [["pessoa", "api"], 0], [["pessoa", "banco"], 0], [["api", "banco"], 90], [["banco", "api"], 90]] as const) {
  for (const winner of ["mine", "theirs"] as const) {
    for (const order of ["a-primeiro", "b-primeiro"] as const) {
      test(`dois arrastos soltos no mesmo instante (${pair.join(" e ")}${pair.join() === "pessoa,banco" ? ", controle: sem mensagem entre eles" : ""}${down ? `, ${pair[0]} desce ${down}` : ""}, ganha ${winner}, ${order}): toda ponta termina na linha, nas duas páginas, e param de escrever`, async () => {
        const first = await scene();
        const [a, b] = [followLifelines(), followLifelines()];
        a.behind(first);
        b.behind(first);
        // Quem ganha um empate de versão: o de menor `versionNonce`.
        const [biasA, biasB] = winner === "mine" ? [0, 1e6] : [1e6, 0];
        const fromA = stamp(step(a, first, pair[0], 50, down), first, biasA);
        const fromB = stamp(step(b, first, pair[1], -35, 0), first, biasB);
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

test("rastro das linhas de vida com desenho hostil: milhares de linhas e mensagens do mesmo id que andam juntas, e números enormes, dentro do tempo", () => {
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
  for (const [from, far] of [[0, 10], [0, 1e15], [0, 1.7e308], [-1.7e308, 1.7e308]]) {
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
  }
});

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
      if (random() < 0.5) {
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
