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
  // `-50` é um corte de verdade numa linha que não está no tamanho mínimo: não vale.
  for (const cut of [1e9, -Infinity, "-50", { toString: null }, 50, -50]) {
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
  // O corte é o que falta ao comprimento, nunca o que sobra: positivo, também é lixo.
  for (const cut of [-1e9, -Number.MAX_VALUE, 50]) {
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

test("a amarra (`tie`) de uma mensagem passa pelo filtro do navegador como veio, e o resto de `dsl` também", async () => {
  const { safeElement } = await import("./safe.ts");
  const msg = { id: "m", type: "arrow", customData: { dsl: { k: "msg", from: "a", to: "b", tie: ["m", 4, ["n", 3, 40.5], null] }, hostil: 1 } };
  assert.deepEqual(safeElement(msg), { id: "m", type: "arrow", customData: { dsl: { k: "msg", from: "a", to: "b", tie: ["m", 4, ["n", 3, 40.5], null] } } });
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
    // Depois volta a ponta à linha, arrasta o Banco e desfaz: a linha fica no mesmo x de V1.
    publish(w, 0, nudge(w.pages[0].els, "api", "banco", 1, 0));
    drain(w);
    publish(w, 0, drag(w.pages[0].els, partsOf("banco"), 30, 0));
    drain(w);
    publish(w, 0, drag(w.pages[0].els, partsOf("banco"), -30, 0));
    drain(w);
    assert.equal(lifeOf(w.pages[0].els, "banco").x, lineX);
    const now = w.pages[1].els;
    // B restaura V1 como o servidor (`RestoreTo`): a versão como ela era, com versão acima da atual.
    const restored = v1.map((e, k) => ({ ...e, version: now[k].version + 1, versionNonce: 1 + Math.floor(w.random() * 1e9) }));
    // A página que restaura também recebe o resultado (a restauração passa por `applyRemote`).
    for (const page of w.pages) page.inbox.push(restored);
    assert.equal(drain(w), 0, "ninguém escreve ao receber a versão restaurada");
    same2(w, "depois de restaurar");
    for (const page of w.pages) assert.equal(Math.round(endOf(page.els)), Math.round(lineX + by));
  });
}

// Também com a cópia a 45 px de altura, sobreposta ao original: a página já viu cada ponta na linha dela.
for (const [dx, dy, copyFirst] of [[45, 0, false], [45, 0, true], [58, 0, false], [58, 0, true], [58, 45, false], [58, 45, true], [58, 300, false], [58, 300, true], [58, 2000, false], [58, 2000, true], [58, -2000, false], [58, -2000, true]] as const) test(`Aplicar com uma cópia do diagrama ${dx} px ao lado e ${dy} px de altura, ${copyFirst ? "antes" : "depois"} do original na lista: a ponta do original fica na linha dele na outra página, como na main`, async () => {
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
    // Aplicar: as peças do original voltam ao lugar do código, sem amarra, com versão acima da atual.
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

// Muitas cópias do diagrama no mesmo lugar ou quase: na base a procura lia só as primeiras oito linhas de cada lugar, e a
// linha certa podia ficar de fora. Cada cópia fica deslocada da anterior; o original entra antes, no meio ou depois delas.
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

// ── A amarra (#577) ───────────────────────────────────────────────────────────────────────────────────────────────
// Quem leva uma ponta escreve na mensagem `customData.dsl.tie = [id da mensagem, versão da mensagem, saída, chegada]`.
// A amarra de cada ponta é `[peça do participante, versão dele, meio dele]`: com que participante a ponta está em dia,
// e onde ele estava. `null` é a ponta que não está em linha nenhuma. A linha de vida não guarda nada.
const messageOf = (els: El[], from: string, to: string) => els.find((e) => dsl(e).k === "msg" && dsl(e).from === from && dsl(e).to === to)!;
const tileOf = (els: El[], code: string) => els.find((e) => dsl(e).k === "node" && dsl(e).id === code)!;
const centreOf = (e: El) => e.x + e.width / 2;
/** A amarra em dia com o participante como ele está. */
const tiedTo = (tile: El) => [tile.id, tile.version, centreOf(tile)];
/** As amarras das duas pontas, se valem: são da mensagem e da versão em que foram escritas. */
const tiesOf = (e: El) => (Array.isArray(dsl(e).tie) && dsl(e).tie[0] === e.id && dsl(e).tie[1] === e.version ? dsl(e).tie.slice(2) : undefined);
const endsOf = (e: El) => [e.x, e.x + e.points.at(-1)[0]];

test("a amarra: quem leva a ponta escreve, na mensagem, com que participante cada ponta está em dia; a linha de vida não guarda nada", async () => {
  const first = await scene();
  const follow = followLifelines();
  follow.behind(first);
  const out = step(follow, first, "api", 60, 0);
  const [pessoa, api, banco] = PEOPLE.map((p) => tileOf(out, p));
  // A ponta que foi fica em dia com o participante onde ele está; a que ficou, com o dela, que não saiu do lugar.
  assert.deepEqual(tiesOf(messageOf(out, "pessoa", "api")), [tiedTo(pessoa), tiedTo(api)]);
  assert.deepEqual(tiesOf(messageOf(out, "api", "api")), [tiedTo(api), tiedTo(api)], "a autochamada");
  assert.deepEqual(tiesOf(messageOf(out, "banco", "api")), [tiedTo(banco), tiedTo(api)]);
  for (const p of PEOPLE) assert.deepEqual(Object.keys(dsl(lifeOf(out, p))).sort(), Object.keys(dsl(lifeOf(first, p))).sort(), "a linha de vida não guarda nada");
  // De volta: a amarra acompanha.
  const back = step(follow, out, "api", -60, 0);
  assert.deepEqual(tiesOf(messageOf(back, "api", "banco")), [tiedTo(tileOf(back, "api")), tiedTo(banco)]);
  assert.deepEqual(endsOf(messageOf(back, "api", "banco")), endsOf(messageOf(first, "api", "banco")));
  // Só para baixo: o participante não andou para o lado, e a mensagem não é escrita.
  const down = step(follow, back, "api", 0, 30);
  assert.equal(messageOf(down, "api", "banco").version, messageOf(back, "api", "banco").version);
  assert.equal(follow.behind(down).size, 0);
});

test("amarra que não vale (de outra mensagem, de outra versão, com lixo, de peça que não é o participante da ponta) é como não ter amarra: abrir não escreve, e o arrasto vai pela posição", async () => {
  const first = await scene();
  const id = messageId(first, "pessoa", "api");
  const [api, banco, line] = [tileOf(first, "api"), tileOf(first, "banco"), lifeOf(first, "api")];
  // Se valesse, esta amarra diria que a ponta de chegada está 500 px atrás da API.
  const far = [api.id, 1, centreOf(api) - 500];
  const tied = (tie: unknown) => first.map((e) => (e.id === id ? { ...e, customData: { dsl: { ...dsl(e), tie } } } : e));
  // A que vale: ao abrir, a ponta anda os 500 px. É o que cada caso abaixo deixa de fazer.
  const good = tied([id, 1, null, far]);
  const opened = apply(good, followLifelines().behind(good));
  assert.equal(endsOf(opened.find((e) => e.id === id)!)[1], endsOf(messageOf(first, "pessoa", "api"))[1] + 500);
  const cases: [string, unknown][] = [
    ["de outra mensagem (a cópia colada leva a amarra do original)", ["dsl-e-9", 1, null, far]],
    ["de outra versão (alguém mexeu na mensagem depois)", [id, 0, null, far]],
    ["versão da mensagem em texto", [id, "1", null, far]],
    ["um objeto no lugar da lista", { 0: id, 1: 1, 2: null, 3: far }],
    ["a lista em texto", JSON.stringify([id, 1, null, far])],
    ["a ponta é um objeto", [id, 1, null, { 0: api.id, 1: 1, 2: far[2] }]],
    ["a peça não é texto", [id, 1, null, [7, 1, far[2]]]],
    ["a versão do participante não é número", [id, 1, null, [api.id, "1", far[2]]]],
    ["o meio não é número", [id, 1, null, [api.id, 1, Number.NaN]]],
    ["o meio é infinito", [id, 1, null, [api.id, 1, -Infinity]]],
    ["a peça não existe", [id, 1, null, ["dsl-n-nenhum", 1, far[2]]]],
    ["a peça é o participante de outra ponta", [id, 1, null, [banco.id, 1, centreOf(banco) - 500]]],
    ["a peça é a linha de vida, não o participante", [id, 1, null, [line.id, 1, line.x - 500]]],
    ["a amarra está à frente do participante (ele ainda vai chegar)", [id, 1, null, [api.id, 2, far[2]]]],
  ];
  for (const [name, tie] of cases) {
    const els = tied(tie);
    const follow = followLifelines();
    assert.equal(follow.behind(els).size, 0, `abrir não escreve: ${name}`);
    if (name.startsWith("a amarra está à frente")) continue;
    const out = step(follow, els, "api", 60, 0);
    assert.deepEqual(endsOf(out.find((e) => e.id === id)!), [endsOf(els.find((e) => e.id === id)!)[0], endsOf(els.find((e) => e.id === id)!)[1] + 60], `a ponta anda o que o participante andou: ${name}`);
    assert.deepEqual(tiesOf(out.find((e) => e.id === id)!), [tiedTo(tileOf(out, "pessoa")), tiedTo(tileOf(out, "api"))], `e o que se escreve é a amarra em dia: ${name}`);
  }
});

test("amarra com o meio num extremo (±1.7e308): nenhum patch sai com número que não é finito", async () => {
  const first = await scene();
  const id = messageId(first, "pessoa", "api");
  const api = tileOf(first, "api");
  for (const c of [1.7e308, -1.7e308]) {
    for (const end of [2, 3]) {
      const tie = [id, 1, null, null];
      tie[end] = [end === 2 ? tileOf(first, "pessoa").id : api.id, 1, c];
      const els = first.map((e) => (e.id === id ? { ...e, x: -c / 2, customData: { dsl: { ...dsl(e), tie } } } : e));
      const follow = followLifelines();
      for (const patch of [...follow.behind(els).values(), ...follow.behind(drag(els, partsOf("api"), 60, 0)).values()]) for (const v of [patch.x, patch.y ?? 0, patch.width ?? 0, patch.height ?? 0, ...(patch.points ?? []).flat()]) assert.ok(Number.isFinite(v), `${c}, ponta ${end}: ${JSON.stringify(patch)}`);
    }
  }
});

/** O desenho depois de P e Q arrastarem no mesmo instante, cada um sem ver o outro; das peças que os dois escreveram fica a de `winner`. */
const collide = (first: El[], byP: El[], byQ: El[], winner: "P" | "Q") => first.map((e, k) => (byP[k].version === e.version ? byQ[k] : byQ[k].version === e.version || winner === "P" ? byP[k] : byQ[k]));

test("quem abre o desenho com uma ponta que ficou para trás (as duas páginas fecharam antes de acertar) leva a ponta à linha, e para", async () => {
  for (const winner of ["P", "Q"] as const) {
    const first = await scene();
    const [p, q] = [followLifelines(), followLifelines()];
    p.behind(first);
    q.behind(first);
    // P leva a API e Q leva o Banco, no mesmo instante. De `consulta` e de `dados` fica a versão de um só.
    const saved = JSON.parse(JSON.stringify(collide(first, step(p, first, "api", 50, 0), step(q, first, "banco", -30, 0), winner))) as El[];
    assert.deepEqual(miss(saved).filter((row) => row[0] || row[1]).length, 2, "duas mensagens com uma ponta fora da linha");
    const follow = followLifelines();
    const out = apply(saved, follow.behind(saved));
    assert.deepEqual(miss(out).flat().filter(Boolean), [], `${winner}: ${JSON.stringify(miss(out))}`);
    assert.deepEqual(out.filter((e, k) => dsl(e).k === "msg" && e.version !== saved[k].version).map((e) => e.id).sort(), [messageId(first, "api", "banco"), messageId(first, "banco", "api")].sort(), "só as duas mensagens são escritas");
    assert.equal(follow.behind(out).size, 0, "para de escrever");
  }
});

test("a mensagem que chega antes do participante dela (a amarra está à frente dele) fica como chegou, e ninguém escreve", async () => {
  const first = await scene();
  const peer = followLifelines();
  peer.behind(first);
  const moved = step(peer, first, "api", 50, 0);
  const follow = followLifelines();
  follow.behind(first);
  // Só as mensagens chegam: a linha e o participante ainda não.
  const early = moved.filter((e) => dsl(e).k === "msg");
  follow.accept(early);
  const byId = new Map(early.map((e) => [e.id, e]));
  const page = first.map((e) => byId.get(e.id) ?? e);
  assert.equal(follow.behind(page).size, 0, "não leva a ponta de volta");
  // Depois chega o resto: tudo certo, sem escrever.
  const rest = moved.filter((e, i) => e.version !== first[i].version && dsl(e).k !== "msg");
  follow.accept(rest);
  assert.equal(follow.behind(moved).size, 0);
});

test("a ponta que ficou para trás de propósito e volta, à mão, para onde a linha estava, fica onde a pessoa a pôs, nesta página e na de quem recebe", async () => {
  for (const [away, by] of [[-50, 50], [-100, 60], [40, -40], [-30, 30]]) {
    const w = await world(2, 1);
    const id = messageId(w.first, "api", "banco");
    const x0 = lifeOf(w.first, "api").x;
    // A ponta de saída de `consulta` sai da linha da API, à mão; depois a API anda, e a ponta não vai junto.
    publish(w, 0, setEnd(w.pages[0].els, id, 0, x0 + away));
    assert.equal(drain(w), 0);
    publish(w, 0, drag(w.pages[0].els, partsOf("api"), by, 0));
    drain(w);
    same2(w, "depois do arrasto");
    // De volta, à mão, a 0, 2 e 20 px de onde a linha estava: nada a leva para a linha, e ninguém escreve.
    for (const near of [0, 2, -20]) {
      const what = `saiu ${away}, linha andou ${by}, voltou a ${near} px do lugar antigo`;
      assert.equal(publish(w, 1, setEnd(w.pages[1].els, id, 0, x0 + near)), 0, `quem pôs não escreve (${what})`);
      assert.equal(drain(w), 0, `quem recebe não escreve (${what})`);
      for (const page of w.pages) assert.equal(page.els.find((e) => e.id === id)!.x, x0 + near);
      for (const page of w.pages) assert.equal(page.follow.behind(page.els).size, 0);
    }
  }
});

test("o participante e uma mensagem dele arrastados juntos (os dois na seleção): a ponta anda uma vez só, e a outra página não escreve", async () => {
  for (const by of [10, -20, 5]) {
    const w = await world(2, 1);
    const id = messageId(w.first, "api", "banco");
    const was = w.first.find((e) => e.id === id)!;
    publish(w, 0, drag(w.pages[0].els, (e) => !!partsOf("api")(e) || e.id === id, by, 0));
    assert.equal(drain(w), 0, `quem recebe não escreve (${by} px)`);
    same2(w, `${by} px`);
    for (const page of w.pages) {
      const now = page.els.find((e) => e.id === id)!;
      assert.deepEqual([now.x, now.width, lifeOf(page.els, "api").x], [was.x + by, was.width, lifeOf(w.first, "api").x + by], `${by} px`);
      assert.equal(page.follow.behind(page.els).size, 0);
    }
    // E os dois arrastos juntos depois disso acabam certos: a ponta que andou na seleção conhece a linha.
    publish(w, 0, drag(w.pages[0].els, partsOf("api"), 40, 0));
    publish(w, 1, drag(w.pages[1].els, partsOf("banco"), -25, 0));
    drain(w);
    same2(w, "depois dos dois arrastos");
    for (const page of w.pages) {
      const now = page.els.find((e) => e.id === id)!;
      assert.deepEqual([now.x, now.x + now.points.at(-1)[0]], [lifeOf(page.els, "api").x, lifeOf(page.els, "banco").x + by], `${by} px`);
    }
  }
});

test("a amarra diz onde o participante estava: a ponta que chega atrasada anda a diferença até a linha, e não o último passo", async () => {
  const first = await scene();
  const [p, q] = [followLifelines(), followLifelines()];
  p.behind(first);
  q.behind(first);
  const id = messageId(first, "pessoa", "api");
  // P leva a API 40 px; Q recebe, e leva a Pessoa sem ver que P já levou a API mais 20 px.
  const one = step(p, first, "api", 40, 0);
  q.accept(one.filter((e, k) => e.version !== first[k].version));
  assert.equal(q.behind(one).size, 0);
  const byQ = step(q, one, "pessoa", -30, 0);
  const two = step(p, one, "api", 20, 0);
  // De `pedido` fica a versão de Q: a ponta de chegada está em dia com a API de 40 px atrás, não a de 60.
  const mine = two.map((e, k) => (e.id === id ? byQ[k] : e));
  assert.deepEqual(tiesOf(mine.find((e) => e.id === id)!)![1], tiedTo(tileOf(one, "api")));
  p.accept([mine.find((e) => e.id === id)!]);
  const out = apply(mine, p.behind(mine));
  const msg = out.find((e) => e.id === id)!;
  assert.deepEqual([endsOf(msg)[1], tiesOf(msg)![1]], [lifeOf(first, "api").x + 60, tiedTo(tileOf(out, "api"))], "anda os 20 px que faltam");
  assert.equal(endsOf(msg)[0], endsOf(byQ.find((e) => e.id === id)!)[0], "a ponta que Q levou fica");
  assert.equal(p.behind(out).size, 0);
});

test("o participante foi e voltou ao lugar que a amarra diz: a mensagem que chega não está atrasada, e ninguém escreve", async () => {
  const first = await scene();
  const [p, q] = [followLifelines(), followLifelines()];
  p.behind(first);
  q.behind(first);
  const id = messageId(first, "pessoa", "api");
  // P leva a API 40 px e a traz de volta; Q, sem ver nada disso, leva a Pessoa. De `pedido` fica a versão de Q.
  const there = step(p, step(p, first, "api", 40, 0), "api", -40, 0);
  const byQ = step(q, first, "pessoa", -30, 0);
  const mine = there.map((e, k) => (e.id === id ? { ...byQ[k], version: e.version + 1 } : e)).map((e) => (e.id === id ? { ...e, customData: { dsl: { ...dsl(e), tie: [e.id, e.version, ...dsl(e).tie.slice(2)] } } } : e));
  assert.ok(tileOf(mine, "api").version > tiesOf(mine.find((e) => e.id === id)!)![1][1], "o participante é mais novo que a amarra");
  p.accept([mine.find((e) => e.id === id)!]);
  assert.equal(p.behind(mine).size, 0);
});

test("quem só vê o arrasto de outra pessoa não escreve: o participante chega no meio do arrasto, com ou sem a linha na seleção, e as amarras continuam como estavam", async () => {
  for (const withLine of [false, true]) {
    const first = await scene();
    const [p, q] = [followLifelines(), followLifelines()];
    p.behind(first);
    q.behind(first);
    // Um arrasto antes, para as mensagens da API terem amarra.
    const one = step(p, first, "api", 40, 0);
    q.accept(one.filter((e, k) => e.version !== first[k].version));
    assert.equal(q.behind(one).size, 0);
    // P arrasta de novo, e a posição chega a Q a cada instante, com o botão de P ainda apertado.
    let seen = one;
    for (const by of [1, 2, 20, 30]) {
      const mid = drag(seen, (e) => !!partsOf("api")(e) || (withLine && dsl(e).k === "life" && dsl(e).id === "api"), by, 0);
      q.accept(mid.filter((e, k) => e.version !== seen[k].version));
      assert.equal(q.behind(mid).size, 0, `${withLine ? "com" : "sem"} a linha, mais ${by} px`);
      seen = mid;
    }
    // P solta: quem arrastou leva as pontas.
    const done = apply(seen, p.behind(seen));
    assert.deepEqual(miss(done).flat().filter(Boolean), [], JSON.stringify(miss(done)));
    q.accept(done.filter((e, k) => e.version !== seen[k].version));
    assert.equal(q.behind(done).size, 0, "e quem recebe o acerto não escreve");
  }
});

test("linha de vida encurtada à mão, participante levado e linha esticada de volta: a ponta que ficou para trás fica, também para quem abre o desenho depois, como na main", async () => {
  const first = await scene();
  const msg = messageOf(first, "api", "banco");
  const line = lifeOf(first, "api");
  const follow = followLifelines();
  follow.behind(first);
  // Um arrasto antes, para `consulta` ter amarra.
  const one = step(follow, first, "api", 40, 0);
  const short = (els: El[], height: number) => els.map((e) => (e.id === line.id ? { ...e, height, points: [[0, 0], [0, height]], version: e.version + 1 } : e));
  // A linha passa a acabar 10 px acima de `consulta`; a API anda 30 px, e a ponta não vai.
  const cut = short(one, msg.y - 10 - line.y);
  assert.equal(follow.behind(cut).size, 0);
  const two = step(follow, cut, "api", 30, 0);
  assert.equal(endsOf(two.find((e) => e.id === msg.id)!)[0], line.x + 40, "a ponta fica");
  assert.deepEqual(tiesOf(two.find((e) => e.id === msg.id)!)![0], null, "e a amarra dela sai");
  assert.equal(follow.behind(two).size, 0);
  // A linha volta ao tamanho: ninguém leva a ponta, nesta página nem na de quem abre o desenho.
  const long = short(two, line.height);
  assert.equal(follow.behind(long).size, 0, "nesta página");
  assert.equal(followLifelines().behind(JSON.parse(JSON.stringify(long))).size, 0, "ao abrir");
  // E outro arrasto leva a ponta como a posição manda: ela está a 30 px da linha, fora do alcance, e fica.
  const three = step(follow, long, "api", 5, 0);
  assert.equal(endsOf(three.find((e) => e.id === msg.id)!)[0], line.x + 40);
});

test("B vê o meio do arrasto de A, que leva a API com a linha de vida na seleção, e solta o Banco: a amarra que B escreve para a ponta da API é a de antes do arrasto, e A acerta a ponta ao soltar", async () => {
  for (const by of [20, 60]) {
    const first = await scene();
    const [a, b] = [followLifelines(), followLifelines()];
    a.behind(first);
    b.behind(first);
    const id = messageId(first, "api", "banco");
    // O meio do arrasto de A chega a B, que está parado.
    const mid = drag(first, (e) => !!partsOf("api")(e) || (dsl(e).k === "life" && dsl(e).id === "api"), by, 0);
    b.accept(mid.filter((e, k) => e.version !== first[k].version));
    assert.equal(b.behind(mid).size, 0);
    // B leva o Banco e solta: escreve `consulta`, com a ponta da API em dia com a API de antes do arrasto de A.
    const byB = step(b, mid, "banco", -30, 0);
    assert.deepEqual(tiesOf(byB.find((e) => e.id === id)!), [tiedTo(tileOf(first, "api")), tiedTo(tileOf(byB, "banco"))], `${by} px`);
    // A recebe com o botão apertado e solta: leva a ponta até a linha.
    a.accept(byB.filter((e, k) => e.version !== mid[k].version));
    const out = apply(byB, a.behind(byB));
    assert.deepEqual(miss(out).flat().filter(Boolean), [], `${by} px: ${JSON.stringify(miss(out))}`);
    assert.equal(a.behind(out).size, 0);
  }
});

test("a ponta em dia anda exatamente o que o participante andou, também com passos de fração de pixel e o desenho longe da origem", async () => {
  // Longe da origem, somar o passo ao x e tirar o x de volta não devolve o mesmo passo, pela conta com vírgula.
  let els = drag(await scene(), () => true, 123456.789, 0);
  const follow = followLifelines();
  follow.behind(els);
  const id = messageId(els, "pessoa", "api");
  const tile = (list: El[]) => list.find((e) => e.id === "dsl-n-api")!;
  for (const by of [0.1, 0.2, 0.7, -0.3, 1 / 3, 0.123456789, -0.9, 2.5]) {
    const was = els.find((e) => e.id === id)!.points.at(-1)[0];
    const centre = tile(els).x + tile(els).width / 2;
    const out = step(follow, els, "api", by, 0);
    // O mesmo número que a linha andou: o meio do participante depois, menos o de antes.
    const dx = tile(out).x + tile(out).width / 2 - centre;
    assert.equal(out.find((e) => e.id === id)!.points.at(-1)[0], was + dx, `passo de ${by}`);
    assert.equal(lifeOf(out, "api").x, lifeOf(els, "api").x + dx, `a linha, passo de ${by}`);
    els = out;
  }
});

test("o participante arrastado junto com a linha de vida dele (os dois na seleção): as pontas vão junto, e a linha de vida não guarda nada", async () => {
  for (const by of [10, -20, 60]) {
    const w = await world(2, 1);
    const both = (e: El) => !!partsOf("api")(e) || (dsl(e).k === "life" && dsl(e).id === "api");
    publish(w, 0, drag(w.pages[0].els, both, by, 0));
    assert.equal(drain(w), 0, `quem recebe não escreve (${by} px)`);
    same2(w, `${by} px`);
    onLines(w, `${by} px`);
    for (const page of w.pages) {
      assert.equal(lifeOf(page.els, "api").x, lifeOf(w.first, "api").x + by);
      assert.deepEqual(dsl(lifeOf(page.els, "api")), dsl(lifeOf(w.first, "api")), "a linha andou na seleção, e não guarda nada");
      assert.deepEqual(offsets(page.els), offsets(w.first), "o nome e a pílula continuam no meio");
    }
  }
});

test("a mensagem até 2 px abaixo do fim da linha de vida ainda é dela; a 3 px, não", async () => {
  const first = await scene();
  const msg = messageOf(first, "api", "banco");
  const line = lifeOf(first, "api");
  for (const [below, goes] of [[2, true], [3, false]] as const) {
    const height = msg.y - below - line.y;
    const els = first.map((e) => (e.id === line.id ? { ...e, height, points: [[0, 0], [0, height]] } : e));
    const follow = followLifelines();
    follow.behind(els);
    const out = step(follow, els, "api", 30, 0);
    assert.equal(out.find((e) => e.id === msg.id)!.x, msg.x + (goes ? 30 : 0), `${below} px abaixo do fim`);
  }
});

test("a linha de vida tirada 10 px do meio do participante, à mão, não é mais levada por ele", async () => {
  const first = await scene();
  const follow = followLifelines();
  follow.behind(first);
  const aside = drag(first, (e) => dsl(e).k === "life" && dsl(e).id === "api", 10, 0);
  assert.equal(follow.behind(aside).size, 0, "mover só a linha não escreve");
  assert.equal(follow.behind(drag(aside, partsOf("api"), 30, 0)).size, 0, "o participante anda, e a linha fica");
});

test("a autochamada no fim de uma linha de vida encurtada à mão: a ponta de chegada, abaixo do fim da linha, anda com a de saída", async () => {
  const first = await scene();
  const self = messageOf(first, "api", "api");
  const line = lifeOf(first, "api");
  // A linha acaba 5 px abaixo da saída da autochamada; a chegada fica 24 px abaixo da saída.
  const height = self.y - line.y + 5;
  assert.ok(self.points.at(-1)[1] > 5 + 2, "a chegada fica abaixo do fim da linha");
  const els = first.map((e) => (e.id === line.id ? { ...e, height, points: [[0, 0], [0, height]] } : e));
  const follow = followLifelines();
  follow.behind(els);
  const out = step(follow, els, "api", 30, 0);
  const now = out.find((e) => e.id === self.id)!;
  assert.deepEqual([now.x, now.points, now.width], [self.x + 30, self.points, self.width]);
  assert.deepEqual(tiesOf(now), [tiedTo(tileOf(out, "api")), tiedTo(tileOf(out, "api"))]);
});

test("mensagem com um ponto só (um arquivo de fora) não quebra o acerto: fica como está, e as outras seguem", async () => {
  const first = await scene();
  const model = messageOf(first, "pessoa", "api");
  const els = [...first, { ...model, id: "curta", points: [[0, 0]], width: 0 }, { ...model, id: "vazia", points: [] }];
  const follow = followLifelines();
  assert.equal(follow.behind(els).size, 0);
  const out = step(follow, els, "api", 40, 0);
  assert.deepEqual(out.filter((e) => ["curta", "vazia"].includes(e.id)).map((e) => [e.x, e.version]), [[model.x, model.version], [model.x, model.version]]);
  assert.equal(messageOf(out, "pessoa", "api").width, model.width + 40);
});

// Um salto de um extremo ao outro dos números: a conta não cabe, e o que não cabe não é escrito no desenho.
test("saltos de um extremo ao outro (±1.7e308): nenhum patch sai com número que não é finito, na linha, na mensagem e no nome", () => {
  const BIG = 1.7e308;
  const tiny = (over: Record<string, El>): El[] =>
    [
      { id: "na", type: "rectangle", x: -40, y: 0, width: 80, height: 40, customData: { dsl: { k: "node", id: "a" } } },
      { id: "la", type: "line", x: 0, y: 40, width: 0, height: 400, points: [[0, 0], [0, 400]], customData: { dsl: { k: "life", id: "a" } } },
      { id: "nb", type: "rectangle", x: 200, y: 0, width: 80, height: 40, customData: { dsl: { k: "node", id: "b" } } },
      { id: "lb", type: "line", x: 240, y: 40, width: 0, height: 400, points: [[0, 0], [0, 400]], customData: { dsl: { k: "life", id: "b" } } },
      { id: "m", type: "arrow", x: 0, y: 100, width: 240, height: 0, points: [[0, 0], [240, 0]], customData: { dsl: { k: "msg", from: "a", to: "b" } } },
      { id: "t", type: "text", x: 100, y: 80, width: 40, height: 14, customData: { dsl: { k: "elabel", edge: "m" } } },
    ].map((e) => ({ version: 1, ...e, ...over[e.id] }));
  // [o caso, o desenho, a peça que a pessoa leva e para onde, as peças que podem ser escritas]
  const cases: [string, Record<string, El>, string, El, string[]][] = [
    ["a linha: o x não cabe", { na: { x: -BIG }, la: { x: -BIG }, m: { x: -BIG, points: [[0, 0], [BIG, 0]], width: BIG } }, "na", { x: BIG }, []],
    ["a linha: o y não cabe", { na: { y: -BIG }, la: { y: -BIG } }, "na", { y: BIG }, []],
    ["a linha: a altura não cabe", { la: { height: BIG, points: [[0, 0], [0, BIG]] } }, "na", { y: -BIG }, []],
    ["a mensagem: a largura não cabe, com os pontos finitos", { m: { points: [[0, 0], [BIG, 0], [-BIG, 0], [240, 0]] } }, "nb", { x: 210 }, ["lb"]],
    ["a mensagem: o ponto não cabe", { na: { x: -BIG }, la: { x: -BIG }, m: { x: -BIG, points: [[0, 0], [BIG, 0]], width: BIG } }, "nb", { x: BIG }, ["lb"]],
    ["o nome: o x não cabe", { t: { x: BIG } }, "nb", { x: BIG }, ["lb", "m"]],
  ];
  for (const [name, over, who, to, written] of cases) {
    const els = tiny(over);
    const follow = followLifelines();
    assert.equal(follow.behind(els).size, 0, name);
    const moves = follow.behind(els.map((e) => (e.id === who ? { ...e, ...to, version: 2 } : e)));
    for (const [id, patch] of moves) for (const v of [patch.x, patch.y ?? 0, patch.width ?? 0, patch.height ?? 0, ...(patch.points ?? []).flat()]) assert.ok(Number.isFinite(v), `${name}: ${id} ${JSON.stringify(patch)}`);
    assert.deepEqual([...moves.keys()].sort(), written, name);
  }
});

test("a ponta sem linha que a pessoa põe de volta na linha (à mão, ou junto com outro participante na seleção) passa a ser dela, e dois arrastos juntos a deixam onde um depois do outro deixa", async () => {
  for (const back of ["à mão", "na seleção"] as const) {
    for (let seed = 1; seed <= 12; seed++) {
      const shots = [];
      for (const how of ["juntos", "um depois do outro"] as const) {
        const w = await world(2, seed);
        const id = messageId(w.first, "pessoa", "api");
        const x0 = lifeOf(w.first, "api").x;
        // A ponta de chegada de `pedido` sai da linha da API, à mão; a API anda 5 px, e a ponta fica sem linha.
        publish(w, 0, setEnd(w.pages[0].els, id, 1, x0 - 30));
        drain(w);
        publish(w, 0, drag(w.pages[0].els, partsOf("api"), 5, 0));
        drain(w);
        for (const page of w.pages) assert.equal(endsOf(page.els.find((e) => e.id === id)!)[1], x0 - 30, "a ponta a 30 px não é da linha, e fica");
        // De volta para perto da linha (a 5 px dela): à mão, ou a mensagem inteira levada com a Pessoa, 40 px.
        const written = back === "à mão" ? publish(w, 1, setEnd(w.pages[1].els, id, 1, x0 + 10)) : publish(w, 1, drag(w.pages[1].els, (e) => !!partsOf("pessoa")(e) || e.id === id, 40, 0));
        if (back === "à mão") assert.equal(written, 0, "quem pôs a ponta à mão não escreve");
        assert.equal(drain(w), 0, "quem recebe não escreve");
        same2(w, back);
        for (const page of w.pages) {
          const now = page.els.find((e) => e.id === id)!;
          assert.equal(now.x + now.points.at(-1)[0], x0 + 10, "a ponta fica onde a pessoa a pôs");
        }
        // A Pessoa e a API soltas juntas: as duas páginas escrevem `pedido`, e só uma versão fica.
        publish(w, 0, drag(w.pages[0].els, partsOf("pessoa"), -30, 0));
        if (how !== "juntos") drain(w);
        publish(w, 1, drag(w.pages[1].els, partsOf("api"), 30, 0));
        drain(w);
        same2(w, `${back}, ${how}, semente ${seed}`);
        const now = w.pages[0].els.find((e) => e.id === id)!;
        shots.push([now.x, now.x + now.points.at(-1)[0]]);
        assert.deepEqual(shots.at(-1), [lifeOf(w.pages[0].els, "pessoa").x, lifeOf(w.pages[0].els, "api").x + 5], `${back}, ${how}, semente ${seed}`);
      }
      assert.deepEqual(shots[0], shots[1]);
    }
  }
});

test("com outro diagrama em coluna: a ponta sem linha posta de volta onde a linha dela estava, que é onde está a linha do diagrama de baixo, fica onde a pessoa a pôs", async () => {
  for (const below of [false, true]) {
    const code = await scene();
    const copy = tagged(code, "baixo", 0, 2000);
    const w = await world(2, 5, below ? [...copy, ...code] : [...code, ...copy]);
    const mine = (els: El[]) => els.filter((e) => tagOf(e) === "");
    const id = messageId(mine(w.first), "api", "banco");
    const x0 = lifeOf(mine(w.first), "api").x;
    const api = (e: El) => tagOf(e) === "" && !!partsOf("api")(e);
    // A ponta sai da linha à mão, a API do diagrama de cima anda 60 px, e a ponta fica sem linha.
    publish(w, 0, setEnd(w.pages[0].els, id, 0, x0 - 40));
    publish(w, 0, drag(w.pages[0].els, api, 60, 0));
    drain(w);
    assert.equal(w.pages[1].els.find((e) => e.id === id)!.x, x0 - 40, "a ponta a 100 px da linha fica");
    for (const near of [0, 2, -20]) {
      publish(w, 1, setEnd(w.pages[1].els, id, 0, x0 + near));
      assert.equal(drain(w), 0, "quem recebe não escreve");
      for (const page of w.pages) assert.deepEqual([page.els.find((e) => e.id === id)!.x, page.follow.behind(page.els).size], [x0 + near, 0], `a ${near} px do lugar antigo`);
    }
    // E a API de cima, levada de novo, não a leva: ela não é de linha nenhuma do diagrama dela.
    publish(w, 0, drag(w.pages[0].els, api, -10, 0));
    drain(w);
    same2(w, "depois");
    for (const page of w.pages) assert.equal(page.els.find((e) => e.id === id)!.x, x0 - 20);
  }
});

test("a linha que chega à ponta sem linha (o participante e a linha levados juntos na seleção): a ponta passa a ser dela, e dois arrastos juntos a deixam onde um depois do outro deixa", async () => {
  for (let seed = 1; seed <= 12; seed++) {
    const shots = [];
    for (const how of ["juntos", "um depois do outro"] as const) {
      const w = await world(2, seed);
      const id = messageId(w.first, "banco", "api");
      const x0 = lifeOf(w.first, "banco").x;
      // A ponta de saída de `dados` sai da linha do Banco, à mão; o Banco anda 5 px para o outro lado, e ela fica sem linha.
      publish(w, 0, setEnd(w.pages[0].els, id, 0, x0 + 40));
      drain(w);
      publish(w, 1, drag(w.pages[1].els, partsOf("banco"), -5, 0));
      drain(w);
      for (const page of w.pages) assert.equal(page.els.find((e) => e.id === id)!.x, x0 + 40, "a ponta a 45 px da linha fica");
      // O Banco e a linha dele, os dois na seleção, vão 50 px: a linha para a 5 px da ponta, que não andou.
      publish(w, 0, drag(w.pages[0].els, (e) => !!partsOf("banco")(e) || (dsl(e).k === "life" && dsl(e).id === "banco"), 50, 0));
      assert.equal(drain(w), 0, "quem recebe não escreve");
      same2(w, "a linha chegou");
      for (const page of w.pages) {
        const now = page.els.find((e) => e.id === id)!;
        assert.deepEqual([now.x, lifeOf(page.els, "banco").x], [x0 + 40, x0 + 45], "a ponta não anda");
      }
      // A API e o Banco soltos juntos: as duas páginas escrevem `dados`, e só uma versão fica.
      publish(w, 0, drag(w.pages[0].els, partsOf("api"), 30, 0));
      if (how !== "juntos") drain(w);
      publish(w, 1, drag(w.pages[1].els, partsOf("banco"), 20, 0));
      drain(w);
      same2(w, `${how}, semente ${seed}`);
      const now = w.pages[0].els.find((e) => e.id === id)!;
      shots.push([now.x, now.x + now.points.at(-1)[0]]);
      assert.deepEqual(shots.at(-1), [x0 + 60, lifeOf(w.pages[0].els, "api").x], `${how}, semente ${seed}`);
    }
    assert.deepEqual(shots[0], shots[1]);
  }
});

test("coluna quase alinhada (o diagrama de baixo 3 px ao lado): a ponta do diagrama de cima posta à mão a 10 ou a 27 px da linha dela não passa a ser da linha de baixo", async () => {
  // A 10 px a ponta ainda é da linha dela; a 27 px não é de linha nenhuma (o alcance é 24).
  for (const off of [10, 27]) {
    for (const below of [false, true]) {
      const code = await scene();
      const other = tagged(code, "baixo", 3, 2000);
      const w = await world(2, 7, below ? [...other, ...code] : [...code, ...other]);
      const mine = (els: El[]) => els.filter((e) => tagOf(e) === "");
      const id = messageId(mine(w.first), "pessoa", "api");
      const x0 = lifeOf(mine(w.first), "api").x;
      const endX = (page: Page) => page.els.find((e) => e.id === id)!.x + page.els.find((e) => e.id === id)!.points.at(-1)[0];
      const seen = (page: Page) => [endX(page), page.follow.behind(page.els).size];
      // A API de cima anda uma vez; a de baixo, duas (a linha de baixo fica com mais vezes que a de cima).
      publish(w, 0, drag(w.pages[0].els, pieces([["", "api"]]), -35, 0));
      for (const by of [20, 30]) publish(w, 0, drag(w.pages[0].els, pieces([["baixo", "api"]]), by, 0));
      assert.equal(drain(w), 0);
      // A ponta de chegada de `pedido`, de cima, posta à mão à direita da linha dela. A 10 px ela continua da linha
      // dela; a 27 px fica sem linha. Ninguém escreve.
      assert.equal(publish(w, 1, setEnd(w.pages[1].els, id, 1, x0 - 35 + off)), 0, "quem pôs não escreve");
      assert.equal(drain(w), 0, "quem recebe não escreve");
      for (const page of w.pages) assert.deepEqual(seen(page), [x0 - 35 + off, 0], `${off} px: a ponta fica onde a pessoa a pôs`);
      // A linha dela anda 20 px: a ponta a 10 px vai junto. A de 27 px fica; a linha parou a 7 px dela, e a ponta
      // passa a ser dessa linha.
      publish(w, 0, drag(w.pages[0].els, pieces([["", "api"]]), 20, 0));
      assert.equal(drain(w), 0);
      same2(w, "depois");
      const then = x0 - 35 + off + (off === 10 ? 20 : 0);
      for (const page of w.pages) assert.deepEqual([...seen(page), lifeOf(mine(page.els), "api").x], [then, 0, x0 - 15], `${off} px: a linha dela anda`);
      // A linha de baixo anda 15 px: a ponta de cima não é dela.
      publish(w, 1, drag(w.pages[1].els, pieces([["baixo", "api"]]), 15, 0));
      assert.equal(drain(w), 0);
      same2(w, "a linha de baixo anda");
      for (const page of w.pages) assert.deepEqual(seen(page), [then, 0], `${off} px: a linha de baixo anda`);
    }
  }
});

test("a ponta que a pessoa tira da linha à mão e põe de volta, sem a linha andar: ninguém escreve, e a mensagem continua sem amarra", async () => {
  const w = await world(2, 3);
  const id = messageId(w.first, "api", "banco");
  const x0 = lifeOf(w.first, "api").x;
  for (const off of [10, 30, 300, 3, 0]) {
    assert.equal(publish(w, off % 20 ? 0 : 1, setEnd(w.pages[off % 20 ? 0 : 1].els, id, 0, x0 + off)) + drain(w), 0, `${off} px`);
    same2(w, `${off} px`);
    for (const page of w.pages) assert.deepEqual([page.els.find((e) => e.id === id)!.x, dsl(page.els.find((e) => e.id === id)!).tie], [x0 + off, undefined]);
  }
});

// ── A regra inteira (#577) ────────────────────────────────────────────────────────────────────────────────────────
// Regra 1: arrastos de participantes diferentes, soltos juntos, acabam como um depois do outro: toda ponta no x exato da
// linha do participante dela, em todas as páginas, com as telas iguais e ninguém mais escrevendo.
// Regra 2: sem concorrência, quem recebe uma edição não escreve, e a edição fica como foi feita.
// O que varia: outros diagramas no desenho (de 0 a 20; cópias iguais ou diagramas diferentes com os mesmos
// participantes; em coluna para baixo e para cima, ao lado, quase alinhados e sorteados; nas duas ordens da lista; o
// arrastado é o primeiro, o do meio ou o último), o par arrastado, as distâncias, a seleção que leva também uma peça de
// outro diagrama, a seleção que leva a linha de vida do participante (ou a linha e a autochamada dele), um ou vários
// passos, entrega no meio, eco do que já chegou, o botão ainda apertado quando o do outro chega, o meio do arrasto à
// vista da outra página, a página que recarrega antes de receber, duas ou três páginas, quem ganha o empate, o que vem depois (edição
// à mão, teclado, Aplicar, restaurar, reabrir, desfazer, repetir e colar) e o que vem antes: o código editado de 12
// jeitos e aplicado, o Aplicar desfeito e refeito, a ponta um pouco fora da linha, a página reaberta, a versão
// restaurada e sessões sorteadas de edições comuns.

const OTHER = `sequencia
pessoa "Pessoa" [icone: usuario]
api "API"
banco "Banco"
api > banco : grava
banco --> api : gravado
pessoa > api : envia
api > api : confere
api --> pessoa : feito
`;
const compiled = async (code: string): Promise<El[]> => {
  const { elements } = await compileDiagram(parseCode(code).diagram, code);
  return elements.map((e, i) => ({ version: 1, versionNonce: 1e7 + i, ...(toSceneElement(e) as El) }));
};
/** De que diagrama é a peça: o original não tem marca; os outros levam `~marca` no id (colar troca o id e mantém o `customData`). */
const tagOf = (e: El) => (e.id.includes("~") ? e.id.slice(e.id.indexOf("~") + 1) : "");
const tagged = (els: El[], tag: string, dx: number, dy: number, extra: El = {}): El[] => els.map((e) => ({ ...e, id: `${e.id}~${tag}`, x: e.x + dx, y: e.y + dy, ...extra }));
/** `also`: o que a pessoa leva na seleção junto com o participante (a linha de vida dele, ou a linha e a autochamada dele). */
type Piece = readonly [tag: string, id: string, also?: "linha" | "linha e autochamada"];
const pieces = (list: readonly Piece[]) => (e: El) => list.some(([tag, id]) => tagOf(e) === tag && !!partsOf(id)(e));
/** A seleção inteira de um gesto: os participantes e o que cada um leva junto. A autochamada vai com o nome e a pílula (o grupo dela). */
const taking = (els: El[], list: readonly Piece[]) => {
  // A cópia colada repete os grupos do original: o grupo vale dentro do diagrama dele.
  const groups = new Set(els.filter((e) => dsl(e).k === "msg" && dsl(e).from === dsl(e).to && list.some(([tag, id, also]) => also === "linha e autochamada" && tagOf(e) === tag && dsl(e).from === id)).flatMap((e) => ((e.groupIds ?? []) as string[]).map((id) => `${tagOf(e)}|${id}`)));
  return (e: El) => pieces(list)(e) || list.some(([tag, id, also]) => !!also && tagOf(e) === tag && dsl(e).k === "life" && dsl(e).id === id) || !!e.groupIds?.some((id: string) => groups.has(`${tagOf(e)}|${id}`));
};
/** A ponta mais longe da linha dela, diagrama por diagrama. */
const worst = (els: El[], only?: string) => {
  const live = els.filter((e) => !e.isDeleted);
  let far = 0;
  for (const tag of only === undefined ? new Set(live.map(tagOf)) : [only]) for (const row of miss(live.filter((e) => tagOf(e) === tag))) far = Math.max(far, row[0], row[1]);
  return far;
};
const shapeOf = (e: El) => JSON.stringify([e.x, e.y, e.width, e.height, e.points ?? null, !!e.isDeleted]);
const stampOf = (e: El) => `${e.id}|${e.version}|${e.versionNonce}`;
const mergeIn = (els: El[], batch: El[]) => {
  const byId = new Map(batch.map((e) => [e.id, e]));
  return els.map((e) => {
    const r = byId.get(e.id);
    return !r || e.version > r.version || (e.version === r.version && e.versionNonce <= r.versionNonce) ? e : r;
  });
};
/** O botão apertado: a página já arrastou, mas só acerta e manda quando soltar. */
const hold = (w: World, i: number, after: El[]) => {
  const page = w.pages[i];
  const held = { was: page.els, got: new Set<string>() };
  page.els = renonce(w, after, page.els);
  return held;
};
/** O que chega com o botão apertado entra no desenho sem acerto. */
const receiveHeld = (w: World, i: number, held: ReturnType<typeof hold>) => {
  const page = w.pages[i];
  for (const batch of page.inbox.splice(0)) {
    page.follow.accept(batch);
    for (const e of batch) held.got.add(stampOf(e));
    page.els = mergeIn(page.els, batch);
  }
};
/** O app manda a cada instante a posição do que a página arrasta, ainda com o botão apertado e sem acerto. */
const show = (w: World, i: number, held: ReturnType<typeof hold>, after?: El[]) => {
  const page = w.pages[i];
  if (after) page.els = renonce(w, after, page.els);
  const batch = changedFrom(page.els, held.was).filter((e) => !held.got.has(stampOf(e)));
  for (const [k, other] of w.pages.entries()) if (k !== i && batch.length) other.inbox.push(batch);
};
const release = (w: World, i: number, held: ReturnType<typeof hold>) => {
  const page = w.pages[i];
  const { els } = settle(w, page, page.els);
  // Vai só o que esta página mudou: o que ela recebeu no meio já é dos outros.
  const batch = changedFrom(els, held.was).filter((e) => !held.got.has(stampOf(e)));
  page.els = els;
  for (const [k, other] of w.pages.entries()) if (k !== i && batch.length) other.inbox.push(batch);
};
/** A restauração como o servidor a faz (`RestoreTo`): a versão como ela era, toda com versão acima da atual. */
const restoreTo = (w: World, snapshot: El[]) => {
  const batch = snapshot.map((e, k) => ({ ...e, version: Math.max(...w.pages.map((p) => p.els[k].version)) + 1, versionNonce: 1 + Math.floor(w.random() * 1e9) }));
  for (const page of w.pages) page.inbox.push(batch);
};
/** Põe a ponta `end` da mensagem no x dado, como quem a arrasta à mão. */
const setEnd = (els: El[], id: string, end: 0 | 1, x: number) => {
  const msg = els.find((e) => e.id === id)!;
  const abs = msg.points.map(([px]: number[]) => msg.x + px);
  abs[end ? abs.length - 1 : 0] = x;
  const points = abs.map((v: number, i: number) => [v - abs[0], msg.points[i][1]]);
  const xs = points.map(([px]: number[]) => px);
  return els.map((e) => (e.id === id ? { ...e, x: abs[0], width: Math.max(...xs) - Math.min(...xs), points, version: e.version + 1 } : e));
};
/** "Aplicar": as peças do diagrama do código voltam ao lugar do código, sem amarra, com versão acima da atual. */
const applyCode = (code: El[]) => {
  const byId = new Map(code.map((e) => [e.id, e]));
  return { mine: (e: El) => byId.has(e.id), edit: (els: El[]) => els.map((e) => (byId.has(e.id) ? { ...byId.get(e.id)!, version: e.version + 1 } : e)) };
};

const MODES = ["juntos", "em passos", "segurando", "segurando depois de soltar", "à vista", "um só"] as const;
const PAIRS = [["api", "banco"], ["banco", "api"], ["pessoa", "api"], ["api", "pessoa"]] as const;
const LATER = ["mão: mensagem inteira", "mão: ponta no x antigo", "teclado: tudo 5 px", "Aplicar", "restaurar o início", "restaurar com a ponta fora", "reabrir", "desfazer", "repetir os dois arrastos", "colar e arrastar a cópia"] as const;
/** O que A e B arrastam (a primeira peça de cada um é do original), quanto, e como os dois gestos se encontram. */
type Gesture = { a: readonly Piece[]; b: readonly Piece[]; by: readonly [number, number]; down: number; mode: (typeof MODES)[number] | "recarregando"; pages: 2 | 3 };

/** O que se faz antes dos arrastos, uma pessoa de cada vez: com as ferramentas de `play`. `loose`: deixa pontas fora da linha de propósito. */
type Before = { loose?: boolean; run(tools: { w: World; alone: (when: string, i: number, edit: (els: El[]) => El[], opts?: { quiet?: boolean; keep?: (e: El) => boolean; lines?: boolean }) => void; restore: (snapshot: El[]) => void }): void };

/** Uma combinação inteira: o que vem antes, os arrastos e o que vem depois. `how` diz se os arrastos são juntos ou um depois do outro. */
const play = (code: El[], first: El[], g: Gesture, later: (typeof LATER)[number] | "nada", seed: number, how: "juntos" | "AB" | "BA", before?: Before) => {
  const w: World = { first, random: seeded(seed), pages: Array.from({ length: g.pages }, () => ({ follow: followLifelines(), els: first, inbox: [] })) };
  for (const page of w.pages) page.follow.behind(first);
  const problems: string[] = [];
  let off = "";
  /** `lines: false` depois de uma edição à mão que tira a ponta da linha de propósito. */
  const checkpoint = (when: string, lines = true) => {
    // Na linha quer dizer no x exato dela: 2 px de sobra já são uma ponta que ficou para trás.
    const views = w.pages.map((p) => JSON.stringify(p.els.map((e) => [stampOf(e), shapeOf(e), e.customData])));
    if (views.some((v) => v !== views[0])) problems.push(`${when}: as telas são diferentes`);
    if (w.pages.some((p) => p.follow.behind(p.els).size)) problems.push(`${when}: uma página ainda escreve`);
    if (lines && !off && w.pages.some((p) => worst(p.els) > 0.01)) off = when;
  };
  const act = (i: number, edit: (els: El[]) => El[]) => publish(w, i, edit(w.pages[i].els));
  /** Gestos de páginas diferentes: juntos (ninguém recebe antes de todos soltarem) ou um depois do outro. */
  const together = (moves: [number, (els: El[]) => El[]][]) => {
    for (const [i, edit] of how === "BA" ? [moves[1], moves[0], ...moves.slice(2)] : moves) {
      act(i, edit);
      if (how !== "juntos") drain(w);
    }
    drain(w);
  };
  /** Uma edição só: quem recebe não escreve, e o que foi feito fica (`keep`: as peças que ficam como a edição as deixou). */
  const alone = (when: string, i: number, edit: (els: El[]) => El[], opts: { quiet?: boolean; keep?: (e: El) => boolean; lines?: boolean } = {}) => {
    let made: El[] = [];
    act(i, (els) => (made = edit(els)));
    // Quem editou à mão não mexe no desenho que fez.
    if (opts.quiet && made.some((e, k) => shapeOf(w.pages[i].els[k]) !== shapeOf(e))) problems.push(`${when}: quem editou mexe no que fez`);
    if (drain(w)) problems.push(`${when}: quem recebe escreve`);
    if (opts.keep) for (const page of w.pages) if (made.some((e, k) => opts.keep!(e) && shapeOf(page.els[k]) !== shapeOf(e))) problems.push(`${when}: a edição não ficou como foi feita`);
    checkpoint(when, opts.lines);
  };

  const [pa, pb] = [g.a[0][1], g.b[0][1]];
  const taken = [...g.a, ...g.b].filter(([tag]) => tag === "").map(([, id]) => id);
  const third = PEOPLE.find((p) => !taken.includes(p));
  const moveA = (dx: number, dy = 0) => (els: El[]) => drag(els, taking(els, g.a), dx, dy);
  const moveB = (dx: number) => (els: El[]) => drag(els, taking(els, g.b), dx, 0);
  const others: [number, (els: El[]) => El[]][] = g.pages === 3 && third ? [[2, (els) => drag(els, pieces([["", third]]), 20, 0)]] : [];
  const half = (v: number) => [Math.round(v * 0.4), v - Math.round(v * 0.4)];
  const [a1, a2] = half(g.by[0]);
  let shot = "";
  /** A ponta `end` da mensagem está a até 24 px da linha do participante dela, no diagrama dela. */
  const held = (els: El[], msg: El, end: 0 | 1) => {
    const line = els.find((l) => !l.isDeleted && tagOf(l) === tagOf(msg) && dsl(l).k === "life" && dsl(l).id === (end ? dsl(msg).to : dsl(msg).from));
    return !!line && Math.abs(msg.x + (end ? msg.points[msg.points.length - 1][0] : 0) - line.x) <= 24;
  };
  try {
    before?.run({
      w,
      alone,
      restore(snapshot) {
        restoreTo(w, snapshot);
        if (drain(w)) problems.push("restaurar antes: quem recebe escreve");
        checkpoint("restaurar antes");
      },
    });
    const mask = new Set(w.pages[0].els.filter((e) => !e.isDeleted && dsl(e).k === "msg").flatMap((e) => ([0, 1] as const).filter((end) => !held(w.pages[0].els, e, end)).map((end) => `${e.id}|${end}`)));
    if (g.mode === "um só") (act(0, moveA(g.by[0], g.down)), drain(w));
    else if (g.mode === "juntos" || (how !== "juntos" && (g.mode === "segurando" || g.mode === "recarregando" || g.mode === "à vista"))) together([[0, moveA(g.by[0], g.down)], [1, moveB(g.by[1])], ...others]);
    else if (g.mode === "recarregando") {
      // A solta e recarrega a página antes de receber o de B: abre o que o servidor juntou, sem lembrar de nada.
      act(0, moveA(g.by[0], g.down));
      act(1, moveB(g.by[1]));
      for (const [i, edit] of others) act(i, edit);
      const page = w.pages[0];
      for (const batch of page.inbox.splice(0)) page.els = mergeIn(page.els, batch);
      page.follow = followLifelines();
      const opened = page.els;
      page.els = settle(w, page, opened).els;
      const batch = changedFrom(page.els, opened);
      for (const other of w.pages.slice(1)) if (batch.length) other.inbox.push(batch);
      drain(w);
    }
    else if (g.mode === "em passos") {
      const [b1, b2] = half(g.by[1]);
      const steps: [number, (els: El[]) => El[]][][] = [[[0, moveA(a1, g.down)], [0, moveA(a2)]], [[1, moveB(b1)], [1, moveB(b2)]], others];
      if (how !== "juntos") for (const list of how === "BA" ? [steps[1], steps[0], steps[2]] : steps) for (const [i, edit] of list) (act(i, edit), drain(w));
      else {
        // Cada página segue a ordem dela; entre páginas, a ordem é sorteada, e parte do que foi mandado chega no meio.
        while (steps.some((list) => list.length)) {
          const [i, edit] = pick(w, steps.filter((list) => list.length)).shift()!;
          act(i, edit);
          for (const [k, page] of w.pages.entries()) if (page.inbox.length && w.random() < 0.35) deliver(w, k, Math.floor(w.random() * page.inbox.length));
          // Eco: uma página recebe de novo tudo o que outra tem (alguém entrou, ou a rede voltou).
          if (w.random() < 0.2) pick(w, w.pages).inbox.push([...pick(w, w.pages).els]);
        }
        drain(w);
      }
    } else if (g.mode === "à vista") {
      // O arrasto de cada um chega ao outro ainda no meio. B, parado, lê o começo do de A; depois arrasta também, e
      // cada um recebe o meio do arrasto do outro com o botão apertado. Soltam em ordem sorteada, e quem solta por
      // último pode já ter recebido o que o primeiro acertou. A terceira página lê tudo parada.
      const [b1, b2] = half(g.by[1]);
      const idle = (k: number) => {
        // Sem a linha de vida na seleção, quem só recebe o meio do arrasto não escreve: a linha ainda não andou.
        while (w.pages[k]?.inbox.length) if (deliver(w, k, 0) && ![...g.a, ...g.b].some(([, , also]) => also)) problems.push("o meio do arrasto de outra pessoa: quem recebe escreve");
      };
      const heldA = hold(w, 0, moveA(a1, g.down)(w.pages[0].els));
      show(w, 0, heldA);
      idle(1);
      idle(2);
      const heldB = hold(w, 1, moveB(b1)(w.pages[1].els));
      show(w, 1, heldB);
      receiveHeld(w, 0, heldA);
      show(w, 0, heldA, moveA(a2)(w.pages[0].els));
      receiveHeld(w, 1, heldB);
      show(w, 1, heldB, moveB(b2)(w.pages[1].els));
      idle(2);
      const [one, two] = w.random() < 0.5 ? ([[0, heldA], [1, heldB]] as const) : ([[1, heldB], [0, heldA]] as const);
      receiveHeld(w, one[0], one[1]);
      release(w, one[0], one[1]);
      if (w.random() < 0.5) receiveHeld(w, two[0], two[1]);
      release(w, two[0], two[1]);
      for (const [i, edit] of others) act(i, edit);
      drain(w);
    } else if (g.mode === "segurando") {
      // A ainda segura quando o de B chega; acerta tudo de uma vez quando solta.
      const held = hold(w, 0, moveA(g.by[0], g.down)(w.pages[0].els));
      act(1, moveB(g.by[1]));
      for (const [i, edit] of others) act(i, edit);
      receiveHeld(w, 0, held);
      release(w, 0, held);
      drain(w);
    } else if (how !== "juntos") {
      for (const [i, edit] of how === "BA" ? ([[1, moveB(g.by[1])], [0, moveA(a1, g.down)], [0, moveA(a2)]] as const) : ([[0, moveA(a1, g.down)], [0, moveA(a2)], [1, moveB(g.by[1])]] as const)) (act(i, edit), drain(w));
    } else {
      // A solta, pega de novo e ainda segura quando chega o de B, que não viu o primeiro passo de A.
      act(0, moveA(a1, g.down));
      act(1, moveB(g.by[1]));
      const held = hold(w, 0, moveA(a2)(w.pages[0].els));
      receiveHeld(w, 0, held);
      release(w, 0, held);
      drain(w);
    }
    checkpoint("os arrastos", !before?.loose);
    // Onde cada ponta ficou, para comparar os arrastos juntos com um depois do outro. Entra a ponta que estava a até
    // 24 px da linha dela antes dos arrastos: a que a pessoa deixou mais longe não é de linha nenhuma (na `main` também),
    // e só passa a ser se uma linha parar perto dela, o que depende de onde cada passo do gesto parou.
    shot = JSON.stringify(w.pages[0].els.filter((e) => !e.isDeleted && dsl(e).k === "msg").map((e) => [e.id, mask.has(`${e.id}|0`) ? null : Math.round(e.x * 1e6), mask.has(`${e.id}|1`) ? null : Math.round((e.x + e.points[e.points.length - 1][0]) * 1e6), e.y]));

    const j = seed % 2;
    const mine = [pa, pb][j];
    const msg = first.find((e) => tagOf(e) === "" && dsl(e).k === "msg" && [dsl(e).from, dsl(e).to].includes(pa) && [dsl(e).from, dsl(e).to].includes(pb) && dsl(e).from !== dsl(e).to);
    const end = msg && dsl(msg).from === mine ? 0 : 1;
    const lineX = (els: El[]) => lifeOf(els.filter((e) => tagOf(e) === ""), mine).x;
    const isMsg = (e: El) => e.id === msg?.id;
    if (later === "nada") void 0;
    else if (later === "Aplicar") {
      const { mine: fromCode, edit } = applyCode(code);
      alone(later, j, edit, { keep: fromCode });
    } else if (later === "teclado: tudo 5 px") alone(later, j, (els) => drag(els, (e) => !e.isDeleted, 5, 0), { quiet: true, keep: () => true });
    else if (later === "restaurar o início") {
      restoreTo(w, first);
      if (drain(w)) problems.push(`${later}: quem recebe escreve`);
      for (const page of w.pages) if (page.els.some((e, k) => shapeOf(e) !== shapeOf(first[k]))) problems.push(`${later}: o desenho não voltou ao que era`);
      checkpoint(later);
    } else if (later === "reabrir") {
      const fresh = followLifelines();
      if (fresh.behind(JSON.parse(JSON.stringify(w.pages[j].els))).size) problems.push(`${later}: abrir escreve`);
      w.pages[j].follow = fresh;
      alone(later, j, (els) => drag(els, pieces([["", mine]]), 20, 0));
    } else if (later === "desfazer") alone(later, j, j ? moveB(-g.by[1]) : moveA(-g.by[0], -g.down));
    else if (later === "repetir os dois arrastos") {
      together([[0, moveA(-20)], [1, moveB(25)]]);
      checkpoint(later);
    } else if (later === "colar e arrastar a cópia") {
      // A cópia colada leva o `customData` do original, com a amarra dele, que não vale para ela.
      alone("colar", j, (els) => {
        const now = new Map(els.filter((e) => tagOf(e) === "").map((e) => [e.id, e]));
        const from = (e: El) => now.get(e.id.split("~")[0])!;
        return els.map((e) => (tagOf(e) === "colada" ? { ...from(e), id: e.id, x: from(e).x + 40, y: from(e).y + 900, version: e.version + 1, isDeleted: false } : e));
      });
      together([[0, (els) => drag(els, pieces([["colada", pa]]), 30, 0)], [1, (els) => drag(els, pieces([["colada", pb]]), -25, 0)]]);
      checkpoint(later);
    } else if (!msg) void 0;
    else if (later === "mão: mensagem inteira") alone(later, j, (els) => drag(els, isMsg, -g.by[j], seed % 3 ? 0 : 40), { quiet: true, keep: isMsg, lines: false });
    else if (later === "mão: ponta no x antigo") alone(later, j, (els) => setEnd(els, msg.id, end, lineX(first) + [0, 2, -2][seed % 3]), { quiet: true, keep: isMsg, lines: false });
    else {
      // A versão V1 tem a ponta fora da linha; depois a ponta volta, o participante vai e volta (as amarras mudam), e V1 é restaurada.
      alone(`${later}, V1`, j, (els) => setEnd(els, msg.id, end, lineX(els) + [10, -12, 20][seed % 3]), { quiet: true, keep: isMsg, lines: false });
      const v1 = w.pages[j].els;
      alone(`${later}, volta`, j, (els) => setEnd(els, msg.id, end, lineX(els)), { quiet: true, lines: false });
      for (const dx of [30, -30]) alone(`${later}, vai e volta`, j, (els) => drag(els, pieces([["", mine]]), dx, 0), { lines: false });
      restoreTo(w, v1);
      if (drain(w)) problems.push(`${later}: quem recebe escreve`);
      for (const page of w.pages) if (page.els.some((e, k) => shapeOf(e) !== shapeOf(v1[k]))) problems.push(`${later}: o desenho não voltou ao que era`);
    }
  } catch (err) {
    problems.push(`quebrou: ${(err as Error).message}`);
  }
  return { problems, off, shot };
};

/**
 * O desenho em que a posição já engana ao abrir: alguma ponta tem, mais perto em x (a até 24 px) e alcançando a altura
 * dela, a linha de outro diagrama; no empate de x, a que acaba antes. É o caso de dois diagramas no mesmo x, um sobre o
 * outro (#612): nada no desenho diz de que diagrama a ponta é, e ele fica fora da regra.
 */
const fooled = (first: El[]) => {
  const live = first.filter((e) => !e.isDeleted);
  const lines = live.filter((e) => dsl(e).k === "life");
  return live.some((m) => {
    if (dsl(m).k !== "msg") return false;
    const last = m.points[m.points.length - 1];
    return ([[dsl(m).from, m.x + m.points[0][0], m.y + m.points[0][1]], [dsl(m).to, m.x + last[0], m.y + last[1]]] as const).some(([code, x, y]) => {
      const near = lines.filter((l) => dsl(l).id === code && Math.abs(l.x - x) <= 24 && y <= l.y + l.height + 2).sort((p, q) => Math.abs(p.x - x) - Math.abs(q.x - x) || p.y + p.height - (q.y + q.height));
      return near.length > 0 && tagOf(near[0]) !== tagOf(m);
    });
  });
};
/** Dois participantes de mesmo código, de diagramas diferentes, exatamente um sobre o outro: a posição não diz de qual é a linha de vida (#612). */
const piled = (els: El[]) => {
  const tiles = els.filter((e) => !e.isDeleted && dsl(e).k === "node");
  return tiles.some((p) => tiles.some((q) => tagOf(p) !== tagOf(q) && dsl(p).id === dsl(q).id && Math.abs(p.x - q.x) <= 2 && Math.abs(p.y - q.y) <= 2));
};
/** Junta as falhas de uma parte da regra e diz quantas foram, de quantas. */
const tally = () => {
  const failures: string[] = [];
  const kinds = new Map<string, number>();
  let [total, overlapped] = [0, 0];
  let failed = false;
  return {
    /** A combinação roda três vezes: os arrastos juntos e um depois do outro, nas duas ordens. As três têm de dar certo. */
    run(name: string, code: El[], first: El[], g: Gesture, later: Parameters<typeof play>[3], seed: number, before?: Before) {
      total++;
      failed = false;
      // Fora da regra também o gesto que põe um participante, ou a linha de vida dele, exatamente sobre o de outro
      // diagrama, com os dois gestos ou com um só (um depois do outro passa por esse desenho).
      const after = (list: readonly (readonly [readonly Piece[], number, number])[]) => list.reduce((els, [who, dx, dy]) => drag(els, taking(els, who.map(([tag, id]): Piece => [tag, id, "linha"])), dx, dy), first);
      const [da, db] = [[g.a, g.by[0], g.down], [g.b, g.by[1], 0]] as const;
      if (fooled(first) || [[da], [db], [da, db]].some((list) => piled(after(list)))) return void overlapped++;
      const [ab, ba, both] = (["AB", "BA", "juntos"] as const).map((how) => play(code, first, g, later, seed, how, before));
      const found = [...ab.problems, ...ba.problems].map((p) => `em série: ${p}`).concat(both.problems);
      for (const run of [ab, ba]) if (run.off) found.push(`em série: ${run.off}: ponta fora da linha`);
      if (both.off) found.push(`${both.off}: ponta fora da linha`);
      // Regra 1: juntos acabam como um depois do outro, ponta por ponta. Fica fora a seleção que leva a peça de outro
      // diagrama: ela pode pôr um participante exatamente sobre o do original, e um depois do outro passa então por um
      // desenho em que a posição não diz de que diagrama a peça é (#612); o resultado em série não serve de referência.
      if (g.a.length + g.b.length === 2 && (both.shot !== ab.shot || both.shot !== ba.shot)) found.push("os arrastos juntos não acabam como um depois do outro");
      if (!found.length) return;
      failed = true;
      failures.push(`${name}; semente ${seed}: ${found[0]}`);
      for (const kind of new Set(found.map((p) => p.replace(/^restaurar com a ponta fora, [^:]+/, "restaurar com a ponta fora")))) kinds.set(kind, (kinds.get(kind) ?? 0) + 1);
    },
    /** Se a última combinação falhou, e uma nota para ela (a história que o sorteio fez). */
    last: () => failed,
    note(text: string) {
      failures[failures.length - 1] += `\n    história: ${text}`;
    },
    done(what: string) {
      const count = `${failures.length} de ${total} combinações falham${overlapped ? ` (${overlapped} fora da regra: um diagrama sobre o outro, ao abrir ou com o gesto)` : ""}`;
      console.log(`regra inteira, ${what}: ${count}`);
      assert.equal(failures.length, 0, `${count}\npor tipo: ${JSON.stringify([...kinds])}\n${failures.slice(0, Number(process.env.FALHAS ?? 12)).join("\n")}`);
    },
  };
};
const ROUNDS = Number(process.env.LIFELINES_RODADAS ?? 1);
const slot = (code: El[]) => tagged(code, "colada", 0, 0, { isDeleted: true });

test("a regra inteira, em coluna e ao lado: dois arrastos juntos, ou um depois do outro, com 1 a 20 diagramas a mais, deixam toda ponta na linha dela", async () => {
  const t = tally();
  const [code, other] = [await scene(), await compiled(OTHER)];
  let n = 0;
  for (const count of [1, 4, 7, 8, 9, 12, 20]) {
    for (const kind of ["cópias", "diagramas diferentes"] as const) {
      for (const [dx, dy] of [[0, 900], [0, -900], [0, 2000], [0, -2000], [30, 0]]) {
        for (const order of ["na ordem", "ao contrário"] as const) {
          for (const where of ["primeiro", "do meio", "último"] as const) {
            for (const also of [false, true]) {
              // O original é o arrastado: fica no começo, no meio ou no fim da fila, e os outros em volta dele.
              const at = where === "primeiro" ? 0 : where === "último" ? count : Math.floor(count / 2);
              const row = Array.from({ length: count + 1 }, (_, k) => (k === at ? code : tagged(kind === "cópias" || k % 2 ? code : other, `d${k}`, (k - at) * dx, (k - at) * dy)));
              const first = [...(order === "na ordem" ? row : [...row].reverse()).flat(), ...slot(code)];
              const [pa, pb] = PAIRS[n % PAIRS.length];
              // A peça de outro diagrama que entra na seleção de A: a do vizinho, com o código de um dos dois arrastados.
              const near = `d${at + 1 <= count ? at + 1 : at - 1}`;
              const g: Gesture = { a: [["", pa], ...(also ? ([[near, [pa, pb][(n >> 2) % 2]]] as const) : [])], b: [["", pb]], by: [50, -35], down: 0, mode: "juntos", pages: 2 };
              for (let round = 0; round < ROUNDS; round++) t.run(`${count} ${kind} a cada (${dx},${dy}), ${order}, arrastado o ${where}${also ? `, A leva também ${g.a[1][1]} do vizinho` : ""}; ${pa} e ${pb}`, code, first, g, "nada", 5000 + n + round * 7919);
              n++;
            }
          }
        }
      }
    }
  }
  t.done("em coluna e ao lado");
});

// Coluna quase alinhada: outro diagrama com os mesmos participantes, mais abaixo ou mais acima, e poucos px ao lado.
// Tirado o que cada linha andou, a linha de um fica a até 24 px da do outro, e a linha do de baixo alcança a altura das
// mensagens do de cima. A ponta posta à mão perto da linha dela continua dela: os dois arrastos juntos acabam como um
// depois do outro.
test("a regra inteira, coluna quase alinhada: uma linha levada antes, uma ponta posta à mão perto da linha dela, e depois os dois arrastos", async () => {
  const t = tally();
  const code = await scene();
  let n = 0;
  for (const side of [1, 3, 10, 24]) {
    for (const dy of [2000, 900, -2000]) {
      for (const off of [-20, -10, -5, 5, 10, 20]) {
        for (const [whose, far] of [["", 0], ["", -35], ["", 40], ["vizinho", 50]] as const) {
          const first = [...code, ...tagged(code, "vizinho", side, dy), ...slot(code)];
          const [pa, pb] = PAIRS[n % PAIRS.length];
          const who = (n >> 2) % 2;
          const g: Gesture = { a: [["", pa]], b: [["", pb]], by: [30, -20], down: 0, mode: (["juntos", "em passos", "segurando", "recarregando", "à vista"] as const)[(n >> 3) % 5], pages: 2 };
          // A ponta que fica em `pa`, de uma mensagem entre os dois arrastados.
          const msg = code.find((e) => dsl(e).k === "msg" && dsl(e).from !== dsl(e).to && [dsl(e).from, dsl(e).to].includes(pa) && [dsl(e).from, dsl(e).to].includes(pb))!;
          const end = dsl(msg).from === pa ? 0 : 1;
          const before: Before = {
            loose: true,
            run({ alone }) {
              if (far) alone("o arrasto de antes", 1 - who, (els) => drag(els, pieces([[whose, pa]]), far, 0));
              alone("a ponta à mão", who, (els) => setEnd(els, msg.id, end, lifeOf(els.filter((e) => tagOf(e) === ""), pa).x + off), { quiet: true, lines: false });
            },
          };
          for (let round = 0; round < ROUNDS; round++) t.run(`vizinho a (${side},${dy})${far ? `, ${pa} ${whose ? "do vizinho" : "do original"} levado ${far} px antes` : ""}, a ponta de ${msg.id} posta a ${off} px da linha de ${pa}, pela página ${who}; ${pa} e ${pb}, ${g.mode}`, code, first, g, "nada", 90000 + n + round * 7919, before);
          n++;
        }
      }
    }
  }
  t.done("coluna quase alinhada");
});

test("a regra inteira, sorteio: nenhuma, uma ou duas cópias em qualquer lugar, uma ou duas peças por pessoa, e Aplicar depois", async () => {
  const t = tally();
  const code = await scene();
  for (let n = 0; n < 1200 * ROUNDS; n++) {
    const random = seeded(9000 + n);
    const any = <T>(list: readonly T[]) => list[Math.floor(random() * list.length)];
    const copies = Array.from({ length: n % 3 }, (_, k) => ({ tag: `c${k}`, dx: any([-30, 0, 3, 30, 45, 58, 100, 200, Math.round(random() * 230 - 30)]), dy: any([-2000, -900, -300, 0, 45, 100, 300, 900, 2000, Math.round(random() * 4000 - 2000)]) }));
    const extras = copies.map((c) => tagged(code, c.tag, c.dx, c.dy));
    const first = [...(n % 2 ? [...extras.flat(), ...code] : [...code, ...extras.flat()]), ...slot(code)];
    // Cada pessoa arrasta uma ou duas peças, nunca a mesma que a outra: a primeira é do original.
    const all: Piece[] = ["", ...copies.map((c) => c.tag)].flatMap((tag) => PEOPLE.map((id): Piece => [tag, id]));
    const [pa, pb] = any(PAIRS);
    const more = (taken: readonly Piece[]) => {
      const free = all.filter(([tag, id]) => !taken.some(([t2, i2]) => t2 === tag && i2 === id));
      return free.length && random() < 0.5 ? [any(free)] : [];
    };
    const a: Piece[] = [["", pa]];
    const b: Piece[] = [["", pb]];
    a.push(...more([...a, ...b]));
    b.push(...more([...a, ...b]));
    const ending = (["os dois juntos", "um arrasto e Aplicar", "os dois juntos e Aplicar"] as const)[Math.floor(n / 3) % 3];
    const g: Gesture = { a, b, by: [any([58, 50, 30, -30, -40, 5, 2, -1]), any([-35, 30, -30, 45, -5, -2, 1])], down: 0, mode: ending === "um arrasto e Aplicar" ? "um só" : "juntos", pages: 2 };
    const show = (list: readonly Piece[]) => list.map(([tag, id]) => `${id}${tag && ` de ${tag}`}`).join(" e ");
    t.run(`${ending}: cópias ${JSON.stringify(copies.map((c) => [c.dx, c.dy]))}, original ${n % 2 ? "depois" : "antes"}; A leva ${show(a)} ${g.by[0]} px, B leva ${show(b)} ${g.by[1]} px`, code, first, g, ending === "os dois juntos" ? "nada" : "Aplicar", 9000 + n);
  }
  t.done("sorteio");
});

test("a regra inteira, e o que vem depois: entrega no meio, botão apertado, três páginas, e uma edição depois do acerto, que quem recebe não desfaz", async () => {
  const t = tally();
  type Shape = { kind: "copia" | "outro"; count: number; dx: number; dy: number; place: number };
  const shapes: Shape[] = [{ kind: "copia", count: 0, dx: 0, dy: 0, place: 0 }];
  for (const kind of ["copia", "outro"] as const) {
    for (const [dx, dy] of [[0, 2000], [0, -2000], [3, 2000], [30, 0], [30, 300], [30, 2000], [58, 2000]]) shapes.push({ kind, count: 1, dx, dy, place: shapes.length % 2 ? 0 : 2 });
    for (const count of [9, 12]) for (const [dx, dy] of [[0, 2000], [3, 2000]]) shapes.push({ kind, count, dx, dy, place: shapes.length % 3 });
  }
  for (const [s, shape] of shapes.entries()) {
    const code = await scene();
    const base = shape.kind === "copia" ? code : await compiled(OTHER);
    const extras = Array.from({ length: shape.count }, (_, k) => tagged(base, `x${k}`, shape.dx * (k + 1), shape.dy * (k + 1)));
    const at = [0, Math.floor(shape.count / 2), shape.count][shape.place];
    const first = [...extras.slice(0, at).flat(), ...code, ...extras.slice(at).flat(), ...slot(code)];
    const random = seeded(77 + s);
    const any = <T>(list: readonly T[]) => list[Math.floor(random() * list.length)];
    const two = MODES.filter((m) => m !== "um só");
    const gesture = (pair: readonly [string, string], by: readonly [number, number], also: 0 | 1 | null, mode: Gesture["mode"], pages: 2 | 3, down = 0): Gesture => ({ a: [["", pair[0]], ...(also === null ? [] : ([["x0", pair[also]]] as const))], b: [["", pair[1]]], by, down, mode, pages });
    const gestures: Gesture[] = [];
    // Sem outros diagramas: todos os pares, modos e tamanhos, com duas e três páginas.
    if (!shape.count) for (const pair of PAIRS) for (const mode of two) for (const by of [[50, -35], [5, -5], [2, -1]] as const) for (const pages of [2, 3] as const) gestures.push(gesture(pair, by, null, mode, pages, mode === "juntos" && pages === 3 ? 90 : 0));
    else {
      // Os casos das auditorias: cada par, juntos; e o arrasto de A que leva também uma peça do outro diagrama.
      for (const pair of PAIRS) gestures.push(gesture(pair, [50, -35], null, "juntos", 2));
      for (const [pair, by, also] of [[PAIRS[0], [-30, 30], 1], [PAIRS[0], [-30, 30], 0], [PAIRS[1], [30, -30], 1]] as const) gestures.push(gesture(pair, by, also, "juntos", 2));
      for (let k = 0; k < (shape.count > 1 ? 3 : 9); k++) gestures.push(gesture(any(PAIRS), any([[50, -35], [5, -5], [-30, 30], [58, 40]] as const), any([null, null, 0, 1] as const), any(two), any([2, 2, 3] as const), any([0, 0, 90])));
    }
    for (let round = 0; round < ROUNDS; round++) {
      for (const [n, g] of gestures.entries()) {
        const later = LATER[(s + n + round) % LATER.length];
        const name = `${shape.count} ${shape.kind === "copia" ? "cópias" : "outros diagramas"} a cada (${shape.dx},${shape.dy}), original ${["antes", "no meio", "depois"][shape.place]}; ${g.a[0][1]} e ${g.b[0][1]} ${g.by.join(" e ")}${g.down ? `, desce ${g.down}` : ""}${g.a[1] ? `, A leva também ${g.a[1][1]} do outro` : ""}, ${g.mode}, ${g.pages} páginas; depois: ${later}`;
        t.run(name, code, first, g, later, 1000 + s * 100 + n + round * 7919);
      }
    }
  }
  t.done("e o que vem depois");
});

// O que vem antes dos arrastos (10ª auditoria): o código editado e aplicado (o id de uma mensagem é a posição dela no
// código: inserir, apagar ou trocar uma faz o mesmo id ligar outros participantes), o Aplicar desfeito e refeito, uma
// ponta posta à mão um pouco fora da linha, a página reaberta, uma versão restaurada, e o participante que foi e voltou.
// E um modo a mais de os dois gestos se encontrarem: quem arrastou recarrega a página antes de receber o do outro.
const EDITED: [name: string, code: string][] = [
  ["só o texto de uma mensagem", CODE.replace("consulta", "busca")],
  ["mensagem nova no fim", `${CODE}pessoa > api : fim\n`],
  ["mensagem nova no começo", CODE.replace("pessoa > api : pedido", "pessoa > api : login\npessoa > api : pedido")],
  ["mensagem nova no meio", CODE.replace("api > banco : consulta", "pessoa > api : login\napi > banco : consulta")],
  ["primeira mensagem apagada", CODE.replace("pessoa > api : pedido\n", "")],
  ["autochamada apagada", CODE.replace("api > api : valida\n", "")],
  ["duas mensagens trocadas de ordem", CODE.replace("api > banco : consulta\nbanco --> api : dados", "banco --> api : dados\napi > banco : consulta")],
  ["uma mensagem invertida", CODE.replace("api > banco : consulta", "banco > api : consulta")],
  ["participantes trocados de lugar", CODE.replace('api "API"\nbanco "Banco"', 'banco "Banco"\napi "API"')],
  ["participante novo no meio, com mensagem dele", CODE.replace('api "API"', 'fila "Fila"\napi "API"').replace("api > api : valida", "api > fila : poe\napi > api : valida")],
  ["participante novo no meio, e a primeira mensagem passa por ele", CODE.replace('api "API"', 'fila "Fila"\napi "API"').replace("pessoa > api : pedido", "pessoa > fila : pedido\nfila > api : repassa")],
  ["participante apagado", CODE.replace('banco "Banco"\n', "").replace("api > banco : consulta\nbanco --> api : dados\n", "")],
];
/** Os cantos de cima e da esquerda do que está desenhado. */
const cornerOf = (list: El[]) => [Math.min(...list.map((e) => e.x + Math.min(0, ...(e.points ?? []).map((q: number[]) => q[0])))), Math.min(...list.map((e) => e.y))];
/**
 * "Aplicar" um código editado, como o app faz (`applyDiagram`): as peças do código novo entram pelo id, com versão acima
 * da atual e sem amarra; as do diagrama que o código novo não tem são apagadas; e o diagrama novo começa onde o anterior
 * começava.
 */
const applyEdited = (next: El[]) => (els: El[]) => {
  const byId = new Map(next.map((e) => [e.id, e]));
  const owned = (e: El) => tagOf(e) === "" && !!dsl(e).k;
  const [x0, y0] = cornerOf(els.filter((e) => owned(e) && !e.isDeleted));
  const [x1, y1] = cornerOf(next);
  return els.map((e) => (byId.has(e.id) ? { ...byId.get(e.id)!, x: byId.get(e.id)!.x + x0 - x1, y: byId.get(e.id)!.y + y0 - y1, version: e.version + 1, isDeleted: false } : owned(e) && !e.isDeleted ? { ...e, isDeleted: true, version: e.version + 1 } : e));
};
/** Desfazer (ou refazer): toda peça que difere de `then` volta a ser como era lá, com versão acima da atual. */
const backTo = (then: El[]) => (els: El[]) => els.map((e, k) => (shapeOf(e) !== shapeOf(then[k]) || JSON.stringify(e.customData) !== JSON.stringify(then[k].customData) ? { ...then[k], version: e.version + 1 } : e));

test("a regra inteira, e o que vem antes: o código editado e aplicado, o Aplicar desfeito e refeito, a ponta um pouco fora da linha, a página reaberta e a versão restaurada", async () => {
  const t = tally();
  const code = await scene();
  const variants = await Promise.all(EDITED.map(([, text]) => compiled(text)));
  // Lugar para as peças de todos os códigos: as que o código de agora não tem ficam apagadas, à espera.
  const room = new Map<string, El>();
  for (const e of variants.flat()) if (!code.some((c) => c.id === e.id)) room.set(e.id, { ...e, isDeleted: true });
  const first = [...code, ...room.values(), ...slot(code)];
  const peopleOf = (els: El[]) => new Set(els.filter((e) => dsl(e).k === "life").map((e) => dsl(e).id as string));
  const pairsOf = (els: El[]) => [...PAIRS, ["api", "fila"], ["fila", "pessoa"]].filter(([a, b]) => peopleOf(els).has(a) && peopleOf(els).has(b)) as [string, string][];
  const DISTANCES = [[50, -35], [5, -5], [-30, 30]] as const;
  let n = 0;
  const each = (name: string, pairs: readonly (readonly [string, string])[], before: (who: number) => Before, laters: readonly Parameters<typeof play>[3][] = ["nada"]) => {
    for (const pair of pairs) {
      for (const by of DISTANCES) {
        for (const who of [0, 1]) {
          for (const later of laters) {
            for (let round = 0; round < 2 * ROUNDS; round++) {
              const g: Gesture = { a: [["", pair[0]]], b: [["", pair[1]]], by, down: 0, mode: (["juntos", "em passos", "segurando", "segurando depois de soltar", "recarregando", "à vista"] as const)[(n + round) % 6], pages: (n + round) % 7 === 6 ? 3 : 2 };
              t.run(`${name}, pela página ${who}; ${pair.join(" e ")} ${by.join(" e ")}, ${g.mode}, ${g.pages} páginas; depois: ${later}`, code, first, g, later, 31000 + n * 13 + round * 7919, before(who));
            }
            n++;
          }
        }
      }
    }
  };
  for (const [k, [name]] of EDITED.entries()) {
    const next = variants[k];
    const fromCode = (e: El) => next.some((c) => c.id === e.id);
    // Aplicar; Aplicar e desfazer (volta o código de antes); Aplicar, desfazer e refazer.
    each(`Aplicar com ${name}`, pairsOf(next), (who) => ({ run: ({ alone }) => alone("Aplicar o código editado", who, applyEdited(next), { keep: fromCode }) }));
    each(`Aplicar com ${name} e desfazer`, PAIRS.slice(0, 2), (who) => ({
      run({ w, alone }) {
        const was = w.pages[who].els;
        alone("Aplicar o código editado", who, applyEdited(next));
        alone("desfazer o Aplicar", who, backTo(was));
      },
    }));
    each(`Aplicar com ${name}, desfazer e refazer`, pairsOf(next).slice(0, 2), (who) => ({
      run({ w, alone }) {
        const was = w.pages[who].els;
        alone("Aplicar o código editado", who, applyEdited(next));
        const made = w.pages[who].els;
        alone("desfazer o Aplicar", who, backTo(was));
        alone("refazer o Aplicar", who, backTo(made));
      },
    }));
  }
  // Uma pessoa arrasta antes (as mensagens ganham amarra), e só depois o código é editado e aplicado.
  for (const k of [3, 4, 9, 11]) each(`a API vai 40 px, e depois Aplicar com ${EDITED[k][0]}`, pairsOf(variants[k]).slice(0, 2), (who) => ({
    run({ alone }) {
      alone("o arrasto de antes", 1 - who, (els) => drag(els, pieces([["", "api"]]), 40, 0));
      alone("Aplicar o código editado", who, applyEdited(variants[k]));
    },
  }));
  // Sem editar o código: o que as páginas fizeram antes não muda o resultado dos dois arrastos.
  const api2banco = messageId(code, "api", "banco");
  each("a ponta de `consulta` posta à mão a 5 px da linha", PAIRS, (who) => ({ loose: true, run: ({ alone }) => alone("a ponta à mão", who, (els) => setEnd(els, api2banco, who as 0 | 1, lifeOf(els, who ? "banco" : "api").x + (who ? 5 : -5)), { quiet: true, lines: false }) }));
  each("a página reaberta", PAIRS, (who) => ({
    run({ w }) {
      const fresh = followLifelines();
      fresh.behind(JSON.parse(JSON.stringify(w.pages[who].els)));
      w.pages[who].follow = fresh;
    },
  }), ["nada", "desfazer", "repetir os dois arrastos"]);
  each("o Banco vai 30 px e o início é restaurado", PAIRS, (who) => ({
    run({ alone, restore }) {
      alone("o arrasto de antes", who, (els) => drag(els, pieces([["", "banco"]]), 30, 0));
      restore(first);
    },
  }));
  each("a API e o Banco vão e voltam", PAIRS, (who) => ({
    run({ alone }) {
      for (const [id, dx] of [["api", 40], ["banco", -30], ["api", -40], ["banco", 30]] as const) alone("ir e voltar", id === "api" ? who : 1 - who, (els) => drag(els, pieces([["", id]]), dx, 0));
    },
  }), ["nada", "Aplicar", "colar e arrastar a cópia"]);
  t.done("e o que vem antes");
});

// A linha de vida na seleção (11ª auditoria). Quem arrasta o participante pode levar na seleção a linha de vida dele, ou
// a linha e a autochamada: a linha anda com a mão, e não atrás do participante. As pontas das outras mensagens seguem do
// mesmo jeito, com uma pessoa só (também com outro diagrama logo abaixo, no mesmo x ou a poucos px) e com as duas
// soltando juntas.
test("a regra inteira, a linha de vida na seleção: uma pessoa só com outro diagrama logo abaixo, e os dois arrastos juntos, cada um com ou sem a linha", async () => {
  const t = tally();
  const code = await scene();
  let n = 0;
  // Uma pessoa só leva o participante e a linha dele, ou os três participantes e as três linhas, sem as mensagens.
  for (const aside of [0, 3, 10, 24, 25, 40]) {
    for (const dy of [380, 900, 2000]) {
      for (const order of ["antes", "depois"] as const) {
        for (const id of PEOPLE) {
          for (const by of [-40, 30]) {
            for (const lower of ["parado", "levado antes", "levado antes com a linha"] as const) {
              for (const all of [false, true]) {
                if (all && id !== "api") continue;
                const below = tagged(code, "baixo", aside, dy);
                const first = [...(order === "antes" ? [...code, ...below] : [...below, ...code]), ...slot(code)];
                const g: Gesture = { a: all ? PEOPLE.map((p): Piece => ["", p, "linha"]) : [["", id, "linha"]], b: [["", PEOPLE[(PEOPLE.indexOf(id) + 1) % 3]]], by: [by, 0], down: 0, mode: "um só", pages: 2 };
                const before: Before | undefined = lower === "parado" ? undefined : { run: ({ alone }) => alone("o de baixo, antes", 1, (els) => drag(els, taking(els, [["baixo", id, lower === "levado antes" ? undefined : "linha"]]), 20, 0)) };
                for (let round = 0; round < ROUNDS; round++) t.run(`uma pessoa leva ${all ? "os três participantes e as três linhas" : `${id} e a linha`} ${by} px; outro diagrama a (${aside},${dy}), ${lower}, original ${order}`, code, first, g, "nada", 110000 + n + round * 7919, before);
                n++;
              }
            }
          }
        }
      }
    }
  }
  // Duas pessoas soltam juntas, cada uma com o participante só, com a linha, ou com a linha e a autochamada.
  const KINDS = [[undefined, "linha"], ["linha", undefined], ["linha", "linha"], ["linha e autochamada", undefined], ["linha e autochamada", "linha"], [undefined, "linha e autochamada"]] as const;
  const around: [string, El[]][] = [["sem outro diagrama", []], ["outro logo abaixo, no mesmo x", tagged(code, "baixo", 0, 380)], ["outro abaixo, 3 px ao lado", tagged(code, "baixo", 3, 900)], ["cópia 30 px ao lado", tagged(code, "lado", 30, 0)]];
  for (const [ka, kb] of KINDS) {
    for (const [where, extra] of around) {
      for (const [pa, pb] of PAIRS) {
        for (const by of [[50, -35], [5, -5], [-30, 30]] as const) {
          for (const mode of ["juntos", "em passos", "segurando", "segurando depois de soltar", "recarregando", "à vista"] as const) {
            const first = [...(n % 2 ? [...extra, ...code] : [...code, ...extra]), ...slot(code)];
            const g: Gesture = { a: [["", pa, ka]], b: [["", pb, kb]], by, down: 0, mode, pages: n % 7 === 6 ? 3 : 2 };
            const later = n % 3 ? "nada" : LATER[Math.floor(n / 3) % LATER.length];
            for (let round = 0; round < ROUNDS; round++) t.run(`A leva ${pa}${ka ? ` com a ${ka}` : ""} ${by[0]} px, B leva ${pb}${kb ? ` com a ${kb}` : ""} ${by[1]} px, ${mode}, ${g.pages} páginas; ${where}; depois: ${later}`, code, first, g, later, 120000 + n + round * 7919);
            n++;
          }
        }
      }
    }
  }
  t.done("a linha de vida na seleção");
});

// Sessões sorteadas: antes dos dois arrastos, uma história de edições de uso comum, uma de cada vez, por qualquer das
// páginas. Depois de cada uma, quem recebe não escreve e as telas ficam iguais; e os dois arrastos juntos acabam como um
// depois do outro, ponta por ponta, também nas pontas que a história deixou fora da linha.
test("a regra inteira, sessões sorteadas: arrastos, pontas e mensagens à mão, seleções, teclado, Aplicar, desfazer, recarregar e restaurar, e depois os dois arrastos", async () => {
  const t = tally();
  const code = await scene();
  const first = [...code, ...slot(code)];
  const arrows = code.filter((e) => dsl(e).k === "msg" && dsl(e).from !== dsl(e).to).map((e) => e.id);
  for (let n = 0; n < 600 * ROUNDS; n++) {
    const pair = PAIRS[n % PAIRS.length];
    const g: Gesture = { a: [["", pair[0]]], b: [["", pair[1]]], by: ([[50, -35], [5, -5], [-30, 30], [20, 45]] as const)[(n >> 2) % 4], down: 0, mode: (["juntos", "em passos", "segurando", "segurando depois de soltar", "recarregando", "à vista"] as const)[n % 6], pages: n % 7 === 6 ? 3 : 2 };
    const told: string[] = [];
    const before: Before = {
      loose: true,
      run({ w, alone, restore }) {
        // O mesmo sorteio nas três vezes que a combinação roda.
        const random = seeded(70000 + n);
        const any = <T>(list: readonly T[]) => list[Math.floor(random() * list.length)];
        const done: [number, string, number][] = [];
        told.length = 0;
        for (let k = 0, steps = 2 + Math.floor(random() * 6); k < steps; k++) {
          const [who, kind, id, arrow, end] = [Math.floor(random() * w.pages.length), random(), any(PEOPLE), any(arrows), random() < 0.5 ? 0 : 1] as const;
          const far = any([5, -5, 10, -20, 30, -30, 40, 50, -60]);
          const tell = (what: string) => (told.push(`${who}: ${what}`), what);
          if (kind < 0.3) {
            done.push([who, id, far]);
            alone(tell(`arrasta ${id} ${far}`), who, (els) => drag(els, pieces([["", id]]), far, 0), { lines: false });
          } else if (kind < 0.45) alone(tell(`ponta ${end} de ${arrow} ${far} à mão`), who, (els) => {
            const msg = els.find((e) => e.id === arrow)!;
            return setEnd(els, arrow, end, msg.x + (end ? msg.points[msg.points.length - 1][0] : 0) + far);
          }, { quiet: true, keep: (e) => e.id === arrow, lines: false });
          else if (kind < 0.55) alone(tell(`mensagem ${arrow} inteira ${far} à mão`), who, (els) => drag(els, (e) => e.id === arrow, far, any([0, 40])), { quiet: true, keep: (e) => e.id === arrow, lines: false });
          else if (kind < 0.63) alone(tell(`arrasta ${id} com ${arrow} na seleção ${far}`), who, (els) => drag(els, (e) => !!pieces([["", id]])(e) || e.id === arrow, far, 0), { lines: false });
          else if (kind < 0.7) alone(tell(`arrasta ${id} com a linha na seleção ${far}`), who, (els) => drag(els, (e) => !!pieces([["", id]])(e) || (tagOf(e) === "" && dsl(e).k === "life" && dsl(e).id === id), far, 0), { lines: false });
          else if (kind < 0.76) alone(tell("teclado: tudo 5 px"), who, (els) => drag(els, (e) => !e.isDeleted, 5, 0), { quiet: true, keep: () => true, lines: false });
          else if (kind < 0.82) {
            // Como na `main`: a ponta que já está onde o código a põe, com o participante dela fora do lugar do código,
            // conta como parada e vai com ele quando o Aplicar o leva de volta. Aí o Aplicar não fica como foi feito,
            // na base e aqui (uma pessoa só contra a base: scripts/contra-a-base).
            const now = new Map(w.pages[who].els.map((e) => [e.id, e]));
            const endX = (e: El, end: number) => e.x + (end ? e.points[e.points.length - 1][0] : 0);
            const taken = code.some((m) => dsl(m).k === "msg" && [dsl(m).from, dsl(m).to].some((id, end) => Math.abs(endX(now.get(m.id)!, end) - endX(m, end)) <= 1e-3 && now.get(`dsl-n-${id}`)!.x !== code.find((e) => e.id === `dsl-n-${id}`)!.x));
            alone(tell("Aplicar"), who, applyCode(code).edit, taken ? { lines: false } : { keep: applyCode(code).mine });
          }
          else if (kind < 0.9 && done.length) {
            // Desfazer: o participante do último arrasto desta página volta.
            const at = done.findLastIndex(([page]) => page === who);
            if (at < 0) continue;
            const [[, back, by]] = done.splice(at, 1);
            alone(tell(`desfaz o arrasto de ${back}`), who, (els) => drag(els, pieces([["", back]]), -by, 0), { lines: false });
          } else if (kind < 0.95) {
            tell("recarrega");
            const fresh = followLifelines();
            const opened = JSON.parse(JSON.stringify(w.pages[who].els)) as El[];
            // Abrir um desenho em dia não escreve nada.
            assert.equal(fresh.behind(opened).size, 0, `abrir escreve: ${told.join("; ")}`);
            w.pages[who].follow = fresh;
          } else {
            tell("restaura o início");
            restore(first);
            done.length = 0;
          }
        }
      },
    };
    t.run(`sessão ${n}; ${pair.join(" e ")} ${g.by.join(" e ")}, ${g.mode}, ${g.pages} páginas`, code, first, g, "nada", 70000 + n, before);
    if (t.last()) t.note(told.join("; "));
  }
  t.done("sessões sorteadas");
});

for (const dy of [0, 300, 2000]) {
  for (const copyFirst of [false, true]) {
    test(`a mensagem que chega de fora não troca a linha da ponta: cópia 30 px à direita e ${dy} px abaixo, ${copyFirst ? "antes" : "depois"} do original na lista; A leva a API do original e o Banco da cópia 30 px para a esquerda, B leva o Banco do original 30 px para a direita, juntos`, async () => {
      for (const seed of [1, 2, 3, 4, 5, 6]) {
        const code = await scene();
        const copy = tagged(code, "copia", 30, dy);
        const w = await world(2, seed, copyFirst ? [...copy, ...code] : [...code, ...copy]);
        // O Banco da cópia para onde o do original estava, e o do original vai para onde estava o da cópia.
        publish(w, 0, drag(w.pages[0].els, pieces([["", "api"], ["copia", "banco"]]), -30, 0));
        publish(w, 1, drag(w.pages[1].els, pieces([["", "banco"]]), 30, 0));
        drain(w);
        same2(w, `semente ${seed}`);
        for (const [i, page] of w.pages.entries()) assert.ok(worst(page.els, "") <= 2, `semente ${seed}, página ${i}: ${JSON.stringify(miss(page.els.filter((e) => tagOf(e) === "")))}`);
        for (const page of w.pages) assert.equal(page.follow.behind(page.els).size, 0, "param de escrever");
      }
    });
  }
}

test("a linha que saiu do lugar com o que chegou leva a ponta junto: um arquivo salvo antes, aberto por outra pessoa, fica como veio", async () => {
  for (const [seed, by] of [[1, 10], [2, -12], [3, 20], [4, 0]]) {
    const w = await world(2, seed);
    const id = messageId(w.first, "api", "banco");
    // O arquivo: o desenho do início, com a ponta de `consulta` a `by` px da linha do Banco. Não tem amarra.
    const file = setEnd(w.first, id, 1, lifeOf(w.first, "banco").x + by);
    // Depois de salvo o arquivo, A leva o Banco 30 px: a linha anda, a ponta vai junto e a mensagem ganha amarra.
    publish(w, 0, drag(w.pages[0].els, partsOf("banco"), 30, 0));
    drain(w);
    onLines(w, "depois do arrasto");
    // B abre o arquivo por cima do desenho: tudo chega com versão acima da atual, a linha no x antigo e a ponta fora dela.
    const written = publish(w, 1, w.pages[1].els.map((e, k) => ({ ...file[k], version: e.version + 1 }))) + drain(w);
    assert.equal(written, 0, `ninguém escreve (ponta a ${by} px)`);
    same2(w, "depois de abrir o arquivo");
    for (const page of w.pages) assert.deepEqual(page.els.map(shapeOf), file.map(shapeOf), `o desenho é o do arquivo (ponta a ${by} px)`);
  }
});

// Tempo com 50 mil elementos (o máximo que o servidor guarda), todos com o mesmo código: empilhados no mesmo lugar, em
// coluna, em fila e, o pior caso da procura, cada um num x diferente dentro do alcance da ponta. A ponta de chegada de
// cada mensagem fica abaixo do fim das linhas: nenhuma linha serve para ela, e a procura olha todas.
{
  const n = 16_666;
  const layouts: [string, (k: number) => [number, number]][] = [
    ["no mesmo lugar", () => [0, 0]],
    ["em coluna", (k) => [0, k * 600]],
    ["em fila de 5 px", (k) => [k * 5, 0]],
    ["cada um num x diferente dentro de 24 px", (k) => [(k * 24) / n, 0]],
  ];
  for (const [name, at] of layouts) test(`50 mil elementos ${name}: seguir o participante e repor as pontas cabe no tempo`, () => {
    const piece = (k: number, kind: string, dx = 0): El => {
      const [x, y] = at(k);
      return { id: `${kind}${k}`, type: kind === "node" ? "rectangle" : kind === "life" ? "line" : "arrow", x: x + dx - (kind === "node" ? 40 : 0), y: y + (kind === "life" ? 40 : kind === "msg" ? 100 : 0), width: kind === "node" ? 80 : 0, height: kind === "node" ? 40 : 400, version: 1, points: kind === "node" ? undefined : [[0, 0], [0, 400]], customData: { dsl: { k: kind, id: "a", from: "a", to: "a" } } };
    };
    const all = (kind: string, dx = 0) => Array.from({ length: n }, (_, k) => piece(k, kind, dx));
    const [tiles, lives, messages] = [all("node"), all("life"), all("msg")];
    const follow = followLifelines();
    const start = performance.now();
    follow.behind([...tiles, ...lives, ...messages]);
    // Todos os participantes andam 10 px: as linhas e as pontas vão atrás.
    const moved = [...all("node", 10).map((e) => ({ ...e, version: 2 })), ...lives, ...messages];
    const wrote = follow.behind(moved);
    const after = moved.map((e) => ({ ...e, ...wrote.get(e.id), version: e.version + (wrote.has(e.id) ? 1 : 0) }));
    follow.behind(after);
    // Uma versão de fora traz as mensagens de volta ao lugar antigo, com a amarra antiga, que não vale mais.
    const back = [...after.slice(0, 2 * n), ...messages.map((e) => ({ ...e, version: 9 }))];
    follow.accept(back.slice(2 * n));
    for (let round = 0; round < 3; round++) for (const patch of follow.behind(back).values()) assert.ok(Number.isFinite(patch.x));
    const took = Math.round(performance.now() - start);
    console.log(`tempo, 50 mil elementos ${name}: ${took} ms`);
    assert.ok(took < 3000, `${took} ms`);
  });
}

test("ir, voltar e Aplicar: o diagrama do código chega com a linha no mesmo lugar e sem amarra, e quem recebe não escreve", async () => {
  for (const seed of [1, 2, 3]) {
    const w = await world(3, seed);
    const code = await scene();
    for (const dx of [30, -30]) (publish(w, 0, drag(w.pages[0].els, partsOf("banco"), dx, 0)), drain(w));
    onLines(w, "depois de ir e voltar");
    const made = applyCode(code).edit(w.pages[1].els);
    const written = publish(w, 1, made) + drain(w);
    assert.equal(written, 0, "ninguém escreve");
    for (const page of w.pages) assert.deepEqual(page.els.map((e) => [shapeOf(e), e.customData]), made.map((e) => [shapeOf(e), e.customData]), "o desenho é o do código");
  }
});

for (const who of ["esta página", "outra página"] as const) {
  test(`a ponta que ${who} levou à mão para longe da linha não é mais dela: o participante anda e ela fica onde está`, async () => {
    const w = await world(2, 1);
    const id = messageId(w.first, "api", "banco");
    // Antes, o Banco vai e a ponta segue: fica em dia com ele.
    publish(w, 0, drag(w.pages[0].els, partsOf("banco"), 30, 0));
    drain(w);
    onLines(w, "depois do primeiro arrasto");
    // A ponta sai da linha, 100 px para a esquerda, à mão.
    const hand = who === "esta página" ? 0 : 1;
    const away = lifeOf(w.pages[hand].els, "banco").x - 100;
    assert.equal(publish(w, hand, setEnd(w.pages[hand].els, id, 1, away)), 0, "quem tira a ponta da linha não escreve mais nada");
    assert.equal(drain(w), 0, "quem recebe não escreve");
    // A página 0 leva o Banco de novo: a ponta solta não vai junto, em nenhuma das páginas.
    publish(w, 0, drag(w.pages[0].els, partsOf("banco"), 50, 0));
    drain(w);
    same2(w, "depois do segundo arrasto");
    for (const page of w.pages) {
      const msg = page.els.find((e) => e.id === id)!;
      assert.equal(msg.x + msg.points[msg.points.length - 1][0], away, "a ponta solta fica onde foi posta");
    }
  });
}

test("a procura não para no lugar mais perto que não serve: a ponta 2 px fora da linha, com a linha de um diagrama de cima a 1 px, segue a linha dela", async () => {
  const code = await scene();
  const id = messageId(code, "api", "banco");
  // O diagrama de cima acaba antes da altura da mensagem: a linha dele está mais perto em x, mas não alcança a ponta.
  const start = [...setEnd(code, id, 1, lifeOf(code, "banco").x + 2).map((e) => ({ ...e, version: 1 })), ...tagged(code, "cima", 3, -2000)];
  const w = await world(2, 1, start);
  publish(w, 0, drag(w.pages[0].els, pieces([["", "banco"]]), 30, 0));
  drain(w);
  same2(w, "depois do arrasto");
  for (const page of w.pages) {
    const msg = page.els.find((e) => e.id === id)!;
    assert.equal(msg.x + msg.points[msg.points.length - 1][0], lifeOf(code, "banco").x + 2 + 30, "a ponta foi com a linha dela");
  }
});

for (const [whose, tag] of [["do diagrama que acaba antes", "cima"], ["do outro", ""]] as const) {
  test(`duas linhas à mesma distância da ponta, uma de cada lado: ela é da que acaba antes (arrastado o Banco ${whose})`, async () => {
    const code = await scene();
    const id = messageId(code, "api", "banco");
    // A cópia fica 20 px à direita e 100 px acima: as linhas dela acabam antes, e ainda alcançam a mensagem. A ponta
    // fica no meio, a 10 px de cada linha.
    const start = [...setEnd(code, id, 1, lifeOf(code, "banco").x + 10).map((e) => ({ ...e, version: 1 })), ...tagged(code, "cima", 20, -100)];
    const w = await world(2, 1, start);
    publish(w, 0, drag(w.pages[0].els, pieces([[tag, "banco"]]), 30, 0));
    drain(w);
    same2(w, "depois do arrasto");
    for (const page of w.pages) {
      const msg = page.els.find((e) => e.id === id)!;
      assert.equal(msg.x + msg.points[msg.points.length - 1][0], lifeOf(code, "banco").x + 10 + (tag ? 30 : 0), tag ? "a ponta foi com a linha que acaba antes" : "a ponta não é da linha que acaba depois");
    }
  });
}

test("linha de vida apagada e trocada por outra no mesmo lugar: as pontas passam a ser da nova, e dois arrastos juntos acabam certos", async () => {
  for (const seed of [1, 2, 3, 4, 5, 6]) {
    const code = await scene();
    const old = lifeOf(code, "banco");
    const w = await world(2, seed, [...code, { ...old, id: `${old.id}~nova`, isDeleted: true }]);
    // Primeiro o Banco anda: cada ponta dele fica em dia com ele.
    publish(w, 0, drag(w.pages[0].els, pieces([["", "banco"]]), 30, 0));
    drain(w);
    // A linha é duplicada e a antiga, apagada.
    const now = w.pages[0].els.find((e) => e.id === old.id)!;
    const swapped = w.pages[0].els.map((e) => (e.id === old.id ? { ...e, isDeleted: true, version: e.version + 1 } : e.id === `${old.id}~nova` ? { ...now, id: e.id, version: e.version + 1 } : e));
    assert.equal(publish(w, 0, swapped) + drain(w), 0, "trocar a linha não faz ninguém escrever");
    publish(w, 0, drag(w.pages[0].els, pieces([["", "api"]]), 50, 0));
    publish(w, 1, drag(w.pages[1].els, pieces([["", "banco"]]), -35, 0));
    drain(w);
    same2(w, `semente ${seed}`);
    for (const page of w.pages) {
      const live = page.els.filter((e) => !e.isDeleted);
      assert.equal(Math.max(...miss(live).flat()), 0, `semente ${seed}: ${JSON.stringify(miss(live))}`);
    }
  }
});

for (const by of [1, 2, -1, -2]) {
  test(`o diagrama inteiro movido ${by} px para o lado (a seta do teclado): ninguém escreve, e as pontas ficam na linha`, async () => {
    const w = await world(2, 1);
    const written = publish(w, 0, drag(w.pages[0].els, () => true, by, 0)) + drain(w);
    assert.equal(written, 0, "quem moveu e quem recebeu não escrevem");
    same2(w, "depois de mover");
    for (const page of w.pages) assert.equal(Math.max(...miss(page.els).flat()), 0, JSON.stringify(miss(page.els)));
  });
}

test("em coluna, o participante que desceu e a cópia colada agora: a mensagem acima do começo da linha dele continua dela, e vai com ela quando os participantes e as linhas da cópia andam juntos", async () => {
  // A API desce 87 px: a linha dela passa a começar abaixo da primeira mensagem. O diagrama é colado 600 px acima, no
  // mesmo x: a linha da API de baixo também alcança, de mais longe, a altura das mensagens de cima. A cópia é levada
  // logo depois de colada, e a página ainda não viu as pontas dela paradas na linha.
  const lone = await world(1, 1);
  publish(lone, 0, drag(lone.pages[0].els, partsOf("api"), 0, 87));
  const below = lone.pages[0].els;
  assert.ok(lifeOf(below, "api").y > messageOf(below, "pessoa", "api").y, "a primeira mensagem ficou acima do começo da linha");
  const waiting = tagged(below, "cima", 0, -600, { isDeleted: true });
  const all = PEOPLE.map((id) => ["cima", id, "linha"] as const);
  for (const first of [[...below, ...waiting], [...waiting, ...below]]) {
    const w = await world(2, 3, first);
    assert.equal(publish(w, 0, w.pages[0].els.map((e) => (tagOf(e) === "cima" ? { ...e, isDeleted: false, version: e.version + 1 } : e))), 0, "colar não escreve");
    const written = publish(w, 0, drag(w.pages[0].els, taking(w.pages[0].els, all), 60, 0));
    assert.ok(written > 0, "quem arrasta leva as pontas");
    assert.equal(drain(w), 0, "quem recebe não escreve");
    same2(w, "a cópia levada");
    for (const page of w.pages) assert.equal(worst(page.els), 0, `a cópia levada: ${JSON.stringify(miss(page.els.filter((e) => tagOf(e) === "cima")))}`);
  }
});

test("em coluna quase alinhada, Aplicar traz a linha de volta para a ponta: a página não guarda, dessa leitura, a linha do outro diagrama, e o participante arrastado depois leva a ponta", async () => {
  // Com o participante novo no meio, a API fica 160 px à direita e a primeira mensagem acaba onde a API estava. Ao
  // aplicar o código de antes, a linha da API volta para lá. Nessa leitura a linha mais perto da ponta, no lugar de
  // antes, é a do diagrama de baixo, 3 px ao lado.
  const code = await scene();
  const next = await compiled(EDITED.find(([name]) => name === "participante novo no meio, e a primeira mensagem passa por ele")![1]);
  const room = next.filter((e) => !code.some((c) => c.id === e.id)).map((e) => ({ ...e, isDeleted: true }));
  for (const who of [0, 1]) {
    const w = await world(2, 7, [...code, ...room, ...tagged(code, "baixo", 3, 1100)]);
    publish(w, 0, applyEdited(next)(w.pages[0].els));
    drain(w);
    publish(w, 0, applyEdited(code)(w.pages[0].els));
    assert.equal(drain(w), 0, "quem recebe o Aplicar não escreve");
    for (const page of w.pages) assert.equal(worst(page.els), 0, "depois do Aplicar");
    publish(w, who, drag(w.pages[who].els, pieces([["", "api"]]), -5, 46));
    drain(w);
    same2(w, `a API levada pela página ${who}`);
    for (const page of w.pages) assert.equal(worst(page.els), 0, `a API levada pela página ${who}: ${JSON.stringify(miss(page.els.filter((e) => tagOf(e) === "" && !e.isDeleted)))}`);
  }
});

test("em coluna, B vê o meio do arrasto de A, que leva a Pessoa do diagrama de baixo, e leva a Pessoa do de cima: a linha de vida de baixo não vai com o participante de cima", async () => {
  // No meio do arrasto de A, a Pessoa de baixo já saiu de cima da linha dela, e a linha ainda não andou. O participante
  // mais perto acima dessa linha passa a ser a Pessoa do diagrama de cima, que já tem a linha dela.
  const code = await scene();
  for (const [order, first] of [["cima antes", [...code, ...tagged(code, "baixo", 0, 2000)]], ["baixo antes", [...tagged(code, "baixo", 0, 2000), ...code]]] as const) {
    const w = await world(2, 1, first);
    const lower = (e: El) => tagOf(e) === "baixo" && !!partsOf("pessoa")(e);
    const heldA = hold(w, 0, drag(w.pages[0].els, lower, 20, 0));
    show(w, 0, heldA);
    assert.equal(drain(w), 0, "quem vê o meio do arrasto não escreve");
    publish(w, 1, drag(w.pages[1].els, pieces([["", "pessoa"]]), -35, 0));
    receiveHeld(w, 0, heldA);
    show(w, 0, heldA, drag(w.pages[0].els, lower, 30, 0));
    release(w, 0, heldA);
    drain(w);
    same2(w, order);
    for (const page of w.pages) {
      for (const tag of ["", "baixo"]) {
        const own = page.els.filter((e) => tagOf(e) === tag);
        assert.equal(lifeOf(own, "pessoa").x, centreOf(tileOf(own, "pessoa")), `${order}: a linha de vida da Pessoa de "${tag}" fica sob o participante dela`);
      }
      assert.equal(worst(page.els), 0, `${order}: toda ponta na linha dela`);
    }
  }
});

// Sorteio com o que as outras partes não cruzam: a linha de vida (ou a linha e a autochamada) na seleção de cada um, o
// participante que desce, até 7 diagramas a mais em coluna (acima e abaixo, no mesmo x ou a poucos px, iguais ou
// diferentes), uma história de arrastos nos outros diagramas, com e sem a linha, e qualquer dos modos e do que vem depois.
test("a regra inteira, sorteio com a linha de vida na seleção: o participante que desce, até 7 diagramas em coluna e arrastos antes nos outros diagramas", async () => {
  const t = tally();
  const code = await scene();
  const other = await compiled(OTHER);
  const rnd = seeded(4242);
  const any = <T,>(list: readonly T[]) => list[Math.floor(rnd() * list.length)];
  const KIND = [undefined, "linha", "linha e autochamada"] as const;
  const total = 600 * ROUNDS;
  for (let n = 0; n < total; n++) {
    const count = any([0, 1, 1, 2, 3, 5, 7]);
    const extra: El[] = [];
    const tags: string[] = [];
    for (let k = 0; k < count; k++) {
      const tag = `d${k}`;
      tags.push(tag);
      // Cada diagrama numa altura só dele, com mais de 24 px até o vizinho; a cópia colada (900 px abaixo) não cai em nenhum.
      extra.push(...tagged(any([code, code, other]), tag, any([0, 0, 3, -3, 10, 24, 25, 40]), [450, -1000, 2000, -2000, 3000, -3000, 4000][k] + any([0, 30, -30])));
    }
    const first = [...(rnd() < 0.5 ? [...code, ...extra] : [...extra, ...code]), ...slot(code)];
    const [pa, pb] = any(PAIRS);
    const g: Gesture = { a: [["", pa, any(KIND)]], b: [["", pb, any(KIND)]], by: any([[50, -35], [5, -5], [-30, 30], [24, 24], [-60, 60]] as const), down: any([0, 0, 60, 120]), mode: any(["juntos", "em passos", "segurando", "segurando depois de soltar", "recarregando", "à vista"] as const), pages: any([2, 2, 3]) };
    const steps = Array.from({ length: any([0, 1, 2, 3]) }, () => ({ who: any([0, 1]), tag: any(["", ...tags]), id: any(PEOPLE), kind: any(KIND), dx: any([20, -20, 45, -5]), all: rnd() < 0.2 }));
    const before: Before | undefined = steps.length ? { run: ({ alone }) => { for (const s of steps) alone(`antes: ${s.all ? "todos" : s.id} de "${s.tag}" ${s.kind ?? "só"} ${s.dx}`, s.who, (els) => drag(els, taking(els, s.all ? PEOPLE.map((p): Piece => [s.tag, p, "linha"]) : [[s.tag, s.id, s.kind]]), s.dx, 0)); } } : undefined;
    // A cópia é colada 900 px abaixo: com outro diagrama ali, um fica sobre o outro (#612).
    const later = rnd() < 0.5 ? "nada" : any(LATER);
    t.run(`A ${pa} ${g.a[0][2] ?? "só"} ${g.by[0]} desce ${g.down}, B ${pb} ${g.b[0][2] ?? "só"} ${g.by[1]}, ${g.mode}, ${g.pages} páginas, ${count} a mais; antes: ${JSON.stringify(steps)}; depois: ${later}`, code, first, g, later, 500000 + n * 31, before);
  }
  t.done("sorteio com a linha na seleção");
});

// ── Cada condição do acerto, uma a uma (R1) ───────────────────────────────────────────────────────────────────────
const lineOf = (code: string) => (e: El) => dsl(e).k === "life" && dsl(e).id === code;
const shortened = (els: El[], code: string, height: number) => els.map((e) => (lineOf(code)(e) ? { ...e, height, points: [[0, 0], [0, height]], version: e.version + 1 } : e));
const endOf = (els: El[], from: string, to: string, end: 0 | 1) => endsOf(messageOf(els, from, to))[end];

test("a linha de vida apagada: as pontas amarradas ao participante dela ficam onde estão quando ele anda, como na main", async () => {
  const w = await world(2, 1);
  // Um arrasto antes, para as mensagens da API terem amarra.
  publish(w, 0, drag(w.pages[0].els, partsOf("api"), 30, 0));
  drain(w);
  publish(w, 0, w.pages[0].els.map((e) => (lineOf("api")(e) ? { ...e, isDeleted: true, version: e.version + 1 } : e)));
  assert.equal(drain(w), 0, "apagar a linha: quem recebe não escreve");
  const before = w.pages[0].els.filter((e) => dsl(e).k === "msg").map(endsOf);
  publish(w, 1, drag(w.pages[1].els, partsOf("api"), 40, 0));
  assert.equal(drain(w), 0, "quem recebe não escreve");
  same2(w, "depois");
  for (const page of w.pages) assert.deepEqual(page.els.filter((e) => dsl(e).k === "msg").map(endsOf), before, "sem linha de vida, a ponta não segue o participante");
});

test("a linha de vida e o participante levados à mão, um de cada vez, 30 px para o lado: as pontas que ficaram não são mais dela, e quem recebeu tudo isso e arrasta o participante não as leva", async () => {
  const w = await world(2, 1);
  const x0 = endOf(w.first, "api", "banco", 0);
  publish(w, 0, drag(w.pages[0].els, lineOf("api"), 30, 0));
  assert.equal(drain(w), 0);
  // O participante sozinho, para cima da linha de novo: a linha já não estava sob ele, e ninguém leva nada.
  assert.equal(publish(w, 0, drag(w.pages[0].els, partsOf("api"), 30, 0)), 0, "quem pôs o participante sobre a linha não escreve");
  assert.equal(drain(w), 0);
  for (const who of [1, 0]) {
    publish(w, who, drag(w.pages[who].els, partsOf("api"), 10, 0));
    assert.equal(drain(w), 0, "quem recebe não escreve");
    same2(w, `a API levada pela página ${who}`);
    for (const page of w.pages) assert.deepEqual([endOf(page.els, "api", "banco", 0), endOf(page.els, "pessoa", "api", 1), lifeOf(page.els, "api").x - centreOf(tileOf(page.els, "api"))], [x0, x0, 0], `a API levada pela página ${who}: as pontas ficam a mais de 24 px da linha, e a linha vai com o participante`);
  }
});

test("a linha de vida encurtada à mão por outra pessoa: quem recebeu e arrasta o participante leva só as pontas que a linha ainda alcança", async () => {
  const w = await world(2, 1);
  const line = lifeOf(w.first, "api");
  const [high, low] = [messageOf(w.first, "pessoa", "api"), messageOf(w.first, "api", "pessoa")];
  // A linha passa a acabar 10 px acima da última mensagem.
  publish(w, 0, shortened(w.pages[0].els, "api", low.y - 10 - line.y));
  assert.equal(drain(w), 0);
  publish(w, 1, drag(w.pages[1].els, partsOf("api"), 10, 0));
  assert.equal(drain(w), 0, "quem recebe não escreve");
  same2(w, "depois");
  for (const page of w.pages) assert.deepEqual([endsOf(page.els.find((e) => e.id === high.id)!)[1], endsOf(page.els.find((e) => e.id === low.id)!)[0]], [line.x + 10, line.x], "a de cima vai, a de baixo fica");
});

test("a ponta que ficou para trás de propósito (a linha encurtada não a alcança) não volta a ser do participante: outro arrasto escreve a mensagem, a linha é esticada, e quem abre o desenho não a leva", async () => {
  const w = await world(2, 1);
  const line = lifeOf(w.first, "api");
  const low = messageOf(w.first, "api", "pessoa");
  publish(w, 0, shortened(w.pages[0].els, "api", low.y - 10 - line.y));
  drain(w);
  // A API anda 40 px: a última mensagem, que a linha não alcança, fica. Depois a Pessoa anda, e a mensagem é escrita.
  publish(w, 0, drag(w.pages[0].els, partsOf("api"), 40, 0));
  drain(w);
  assert.ok(publish(w, 0, drag(w.pages[0].els, partsOf("pessoa"), -20, 0)) > 0, "a Pessoa leva a ponta dela");
  assert.equal(drain(w), 0, "quem recebe não escreve");
  publish(w, 0, shortened(w.pages[0].els, "api", line.height));
  assert.equal(drain(w), 0, "a linha esticada de volta: quem recebe não escreve");
  same2(w, "depois");
  for (const page of w.pages) {
    assert.deepEqual(endsOf(page.els.find((e) => e.id === low.id)!), [line.x, lifeOf(page.els, "pessoa").x], "a ponta da API fica onde estava, e a da Pessoa na linha dela");
    assert.equal(followLifelines().behind(JSON.parse(JSON.stringify(page.els))).size, 0, "quem abre o desenho não escreve");
  }
});

test("a amarra que a página escreve para a ponta que ela não levou é a de antes do arrasto que ela vê pelo meio, também quando a mensagem acabou de mudar de versão", async () => {
  for (const seed of [1, 2, 3, 4]) {
    const w = await world(2, seed);
    const msg = messageOf(w.first, "api", "banco");
    // B mexe na mensagem à mão (outra altura): versão nova, e a página ainda não a viu parada.
    publish(w, 1, drag(w.pages[1].els, (e) => e.id === msg.id || dsl(e).edge === msg.id, 0, 6));
    drain(w);
    // A leva a API; B vê o meio, arrasta o Banco e solta; A solta depois.
    const heldA = hold(w, 0, drag(w.pages[0].els, partsOf("api"), 20, 0));
    show(w, 0, heldA);
    assert.equal(drain(w), 0, "quem vê o meio do arrasto não escreve");
    publish(w, 1, drag(w.pages[1].els, partsOf("banco"), -30, 0));
    receiveHeld(w, 0, heldA);
    show(w, 0, heldA, drag(w.pages[0].els, partsOf("api"), 30, 0));
    release(w, 0, heldA);
    drain(w);
    same2(w, `semente ${seed}`);
    for (const page of w.pages) assert.equal(worst(page.els), 0, `semente ${seed}: ${JSON.stringify(miss(page.els))}`);
  }
});

test("desenho hostil: a mensagem que perde os pontos ou ganha pontos entre duas leituras, e a peça que era participante e vira mensagem com o mesmo id, não quebram o acerto", async () => {
  const first = await scene();
  const model = messageOf(first, "pessoa", "api");
  const far = { ...tileOf(first, "banco"), id: "vira", x: 9000 };
  const els = [...first, { ...model, id: "perde" }, { ...model, id: "ganha", points: [[0, 0]], width: 0 }, far];
  const follow = followLifelines();
  assert.equal(follow.behind(els).size, 0);
  const turned = els.map((e) => (e.id === "perde" ? { ...e, points: [[0, 0]], width: 0, version: e.version + 1 } : e.id === "ganha" ? { ...e, points: model.points, width: model.width, version: e.version + 1 } : e.id === "vira" ? { ...model, id: "vira", version: e.version + 1 } : e));
  const out = step(follow, turned, "api", 40, 0);
  assert.deepEqual(out.filter((e) => ["perde", "ganha", "vira"].includes(e.id)).map((e) => [e.x, e.points.length]), [[model.x, 1], [model.x, 2], [model.x, 2]], "as três ficam como chegaram");
  assert.equal(messageOf(out, "pessoa", "api").width, model.width + 40, "e a mensagem de verdade segue");
  // Com amarra, e depois sem pontos: a conta da amarra não lê ponta que não existe.
  const tied = step(follow, out, "api", 10, 0);
  const real = messageOf(tied, "pessoa", "api");
  assert.ok(tiesOf(real), "a mensagem levada tem amarra");
  const emptied = tied.map((e) => (e.id === real.id ? { ...e, points: [[0, 0]], width: 0 } : e));
  assert.doesNotThrow(() => step(follow, emptied, "api", 10, 0));
});

test("a mensagem posta à mão abaixo do fim da linha de vida continua fora dela quando o participante desce além do fim e depois anda para o lado, como na main", async () => {
  const first = await scene();
  const line = lifeOf(first, "api");
  const low = messageOf(first, "api", "pessoa");
  const follow = followLifelines();
  follow.behind(first);
  // A última mensagem, e o nome dela, 10 px abaixo do fim da linha.
  const down = line.y + line.height + 10 - low.y;
  const moved = drag(first, (e) => e.id === low.id || dsl(e).edge === low.id, 0, down);
  assert.equal(follow.behind(moved).size, 0);
  // A API desce além do fim da linha (a linha fica no tamanho mínimo, com o corte) e depois anda 40 px.
  const below = step(follow, moved, "api", 0, line.height + 60);
  assert.ok(dsl(lifeOf(below, "api")).cut < 0, "a linha ficou cortada");
  const out = step(follow, below, "api", 40, 0);
  assert.equal(endsOf(out.find((e) => e.id === low.id)!)[0], line.x, "a ponta abaixo do fim da linha fica");
  assert.equal(endOf(out, "pessoa", "api", 1), line.x + 40, "e a que estava na linha vai");
});

test("desenho hostil: participante, linha e mensagem com código que não é texto são ignorados, como na main: o participante anda e nada se escreve", async () => {
  const first = await scene();
  for (const bad of [7, true]) {
    const swap = (v: unknown) => (v === "api" ? bad : v);
    const els = first.map((e: any) => (e.customData?.dsl ? { ...e, customData: { ...e.customData, dsl: { ...e.customData.dsl, id: swap(e.customData.dsl.id), from: swap(e.customData.dsl.from), to: swap(e.customData.dsl.to) } } } : e));
    const follow = followLifelines();
    assert.equal(follow.behind(els).size, 0);
    const moved = els.map((e: any) => (e.id === "dsl-n-api" ? { ...e, x: e.x + 40, version: e.version + 1 } : e));
    assert.deepEqual([...follow.behind(moved).keys()], [], `${bad}: nem a linha nem as pontas vão`);
  }
});

test("desenho hostil: o nome e a pílula com `edge` que não é texto são ignorados, como na main, mesmo com a mensagem de id igual: a ponta vai e eles ficam", async () => {
  const first = await scene();
  const els = first.map((e: any) => (e.id === "dsl-e-0" ? { ...e, id: 7 } : e.customData?.dsl?.edge === "dsl-e-0" ? { ...e, customData: { ...e.customData, dsl: { ...e.customData.dsl, edge: 7 } } } : e));
  const tags = els.filter((e: any) => e.customData?.dsl?.edge === 7).map((e: any) => e.id);
  assert.ok(tags.length > 0, "a mensagem tem nome ou pílula");
  const follow = followLifelines();
  assert.equal(follow.behind(els).size, 0);
  const moved = els.map((e: any) => (e.id === "dsl-n-pessoa" ? { ...e, x: e.x + 40, version: e.version + 1 } : e));
  const out = follow.behind(moved);
  assert.ok(out.has(7 as never), "a mensagem vai com a linha");
  for (const id of tags) assert.ok(!out.has(id), `${id} fica`);
});

test("desenho hostil: um participante de mesmo código com x que não é número, antes do de verdade na lista, não impede o de verdade de levar a linha e as pontas", async () => {
  const first = await scene();
  for (const bad of [NaN, Infinity]) {
    const els = [{ ...tileOf(first, "api"), id: "torto", x: bad }, ...first];
    const follow = followLifelines();
    assert.equal(follow.behind(els).size, 0);
    const out = step(follow, els, "api", 40, 0);
    assert.equal(lifeOf(out, "api").x, lifeOf(first, "api").x + 40, `${bad}: a linha vai`);
    assert.equal(endOf(out, "pessoa", "api", 1), lifeOf(first, "api").x + 40, `${bad}: e a ponta também`);
  }
});
