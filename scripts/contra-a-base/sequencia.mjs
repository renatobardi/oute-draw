// "Contra a base" do diagrama de sequência (#577): o participante leva a linha de vida e as pontas das mensagens
// (web/src/engine/lifelines.ts). Roda o módulo da base (OUTE_BASE) e o desta árvore lado a lado, sem servidor.
// Na raiz do repositório:
//   OUTE_BASE=<checkout da base> OUTE_SEMENTE=<n> node scripts/contra-a-base/sequencia.mjs compara|carga
//
// compara: sorteia (OUTE_SEMENTE) operações do uso real, UMA DE CADA VEZ, em duas páginas no mesmo desenho, aplica as
// mesmas na base e no PR e compara o desenho das duas páginas depois de cada uma: lugar, tamanho e pontos de toda peça.
// São duas rodadas, com OUTE_OPERACOES operações cada uma (3.000, se não disser).
//
// Rodada 1, cópias afastadas (nenhuma linha a 24 px da de outra cópia). As operações: arrastar um ou dois participantes
// (de 5 a 80 px, às vezes para baixo); arrastar o participante junto com a linha de vida dele, com a linha e a
// autochamada, ou com uma mensagem dele; arrastar todos os participantes com as linhas; arrastar o diagrama inteiro;
// mover uma mensagem ou uma ponta à mão; mover tudo com o teclado; Aplicar o código (o mesmo, ou um dos 12 editados de
// sequencia.json: mensagem nova, apagada, trocada ou invertida, participante novo, apagado ou trocado de lugar);
// desfazer e refazer o Aplicar; apagar uma mensagem e desfazer; recarregar a página; colar uma cópia do diagrama e
// apagar uma cópia. Toda diferença conta.
//
// Rodada 2, cópias em coluna (500 px abaixo no mesmo x, 1100 px abaixo e 3 px ao lado, 600 px acima no mesmo x): as
// mesmas operações, menos as que tiram uma ponta da linha de propósito (mover a mensagem ou a ponta à mão, e o
// participante arrastado com uma mensagem), e o diagrama inteiro só anda para o lado. Aqui a base erra: escolhe a linha
// de cada ponta só pela distância em x, e o arrasto de um diagrama leva pontas do outro. Por isso a diferença é
// conferida contra o que tem de dar: toda ponta no x da linha de vida do participante dela, no diagrama dela. Só uma
// diferença não conta: a base fora disso e o PR certo (sai na linha "a base erra e o PR acerta"). O PR fora disso e
// diferente da base conta, com a base certa ou errada; os dois certos e diferentes conta. O resultado igual ao da base
// e fora da linha não é diferença, e sai contado na linha da rodada ("iguais, com ponta fora da linha"): é defeito que
// a base já tem.
//
// Fica fora, porque a #577 manda mudar ou porque a base erra (cada um tem teste em web/src/engine/lifelines.test.ts):
//   - duas pessoas ao mesmo tempo: é o defeito da #577 ("a regra inteira");
//   - `customData.dsl.tie`, a amarra que o PR grava em cada mensagem que ele move: a base não a tem;
//   - a ponta que anda 1 ou 2 px para o lado junto com o participante dela (o diagrama inteiro movido com a seta do
//     teclado, ou Aplicar quando a ponta estava a 1 ou 2 px do lugar do código): a base a trata como parada e a leva de
//     novo, e ela fica fora da linha ("o diagrama inteiro movido 1 ou 2 px"). Por isso todo movimento para o lado é
//     sorteado de 5 em 5 px;
//   - um diagrama sobre o outro (a linha de mesmo código a até 24 px em x e na mesma altura): é a issue #612.
// carga: 50 mil elementos de mesmo código, em quatro arranjos (no mesmo lugar, em coluna, em fila de 5 px e cada um num
// x diferente dentro de 24 px): todos os participantes andam, e uma versão de fora traz as mensagens de volta.
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const mode = process.argv[2];
const here = dirname(fileURLToPath(import.meta.url));
const baseDir = process.env.OUTE_BASE;
if (!baseDir || !["compara", "carga"].includes(mode)) {
  console.error("uso: OUTE_BASE=<checkout da base> [OUTE_SEMENTE=<n>] node scripts/contra-a-base/sequencia.mjs compara|carga");
  process.exit(2);
}
const load = async (dir) => (await import(pathToFileURL(resolve(dir, "web/src/engine/lifelines.ts")).href)).followLifelines;
const makers = { base: await load(baseDir), pr: await load(resolve(here, "../..")) };

const dsl = (e) => e.customData?.dsl ?? {};
const settle = (page) => {
  for (let n = 0; n < 10; n++) {
    const moves = page.follow.behind(page.els);
    if (!moves.size) return;
    page.els = page.els.map((e) => (moves.has(e.id) ? { ...e, ...moves.get(e.id), version: e.version + 1 } : e));
  }
  throw new Error("a página não para de escrever");
};

if (mode === "compara") {
  const { elementos: FIXTURE, edicoes: EDITED } = JSON.parse(readFileSync(resolve(here, "sequencia.json"), "utf8"));
  // Onde cada cópia é colada, a partir do original. Afastadas: longe o bastante para nenhuma linha ficar a 24 px da de
  // outra cópia. Em coluna: no mesmo x ou quase, com mais de 24 px entre um diagrama e o outro na altura.
  const ROUNDS = [
    { name: "cópias afastadas", column: false, slots: [["c0", 1200, 40], ["c1", -1200, 500], ["c2", 2400, -300]] },
    { name: "cópias em coluna", column: true, slots: [["c0", 0, 500], ["c1", 3, 1100], ["c2", 0, -600]] },
  ];
  let round = ROUNDS[0];
  const SLOT_TAGS = ROUNDS[0].slots.map(([tag]) => tag);
  const tagOf = (e) => (e.id.includes("~") ? e.id.slice(e.id.indexOf("~") + 1) : "");
  const plain = (id) => id.split("~")[0];
  // Colar troca o id e os grupos; o `customData` vai como está.
  const tagged = (e, tag) => ({ ...e, id: `${plain(e.id)}~${tag}`, groupIds: (e.groupIds ?? []).map((g) => `${plain(g)}~${tag}`) });
  // Lugar para as peças de todos os códigos: as que o código de agora não tem ficam apagadas, à espera.
  const ROOM = [...FIXTURE];
  for (const e of EDITED.flatMap((edit) => edit.elementos)) if (!ROOM.some((r) => r.id === e.id)) ROOM.push({ ...e, isDeleted: true });
  const first = () => [...ROOM, ...SLOT_TAGS.flatMap((tag) => ROOM.map((e) => ({ ...tagged(e, tag), isDeleted: true })))].map((e) => ({ ...e, version: 1 }));
  const open = (follow) => {
    const pages = [0, 1].map(() => ({ follow: follow(), make: follow, els: first() }));
    for (const page of pages) page.follow.behind(page.els);
    return { pages };
  };
  /** A página `i` faz a edição, acerta o que ficou para trás e manda; quem recebe acerta e devolve, até ninguém escrever. */
  const act = (system, i, change) => {
    const queue = [];
    const send = (from, was) => {
      const batch = system.pages[from].els.filter((e, k) => e.version !== was[k].version);
      if (batch.length) queue.push([from, batch]);
    };
    const page = system.pages[i];
    const was = page.els;
    page.els = change(page.els, page);
    settle(page);
    send(i, was);
    for (let n = 0; queue.length; n++) {
      if (n > 20) throw new Error("as páginas não param de escrever");
      const [from, batch] = queue.shift();
      const byId = new Map(batch.map((e) => [e.id, e]));
      for (const [k, other] of system.pages.entries()) {
        if (k === from) continue;
        other.follow.accept(batch);
        other.els = other.els.map((e) => (byId.has(e.id) && byId.get(e.id).version > e.version ? byId.get(e.id) : e));
        const before = other.els;
        settle(other);
        send(k, before);
      }
    }
  };
  const move = (who, dx, dy) => (els) => els.map((e) => (!e.isDeleted && who(e) ? { ...e, x: e.x + dx, y: e.y + dy, version: e.version + 1 } : e));
  const part = (tag, id) => (e) => tagOf(e) === tag && (e.groupIds ?? []).some((g) => plain(g) === `dsl-ng-${id}`);
  const shape = (e) => JSON.stringify([e.id, !!e.isDeleted, e.x, e.y, e.width, e.height, e.points ?? null, dsl(e).cut ?? null]);
  /** O que tem de dar quando ninguém tirou ponta da linha de propósito: as pontas que não estão no x da linha de vida do participante delas, no diagrama delas. */
  const astray = (system) => system.pages.flatMap((page, k) => {
    const live = page.els.filter((e) => !e.isDeleted);
    const lineX = new Map(live.filter((e) => dsl(e).k === "life").map((e) => [`${tagOf(e)}|${dsl(e).id}`, e.x]));
    return live.filter((e) => dsl(e).k === "msg").flatMap((e) => [[dsl(e).from, e.x + e.points[0][0]], [dsl(e).to, e.x + e.points[e.points.length - 1][0]]].flatMap(([code, x]) => {
      const line = lineX.get(`${tagOf(e)}|${code}`);
      return line === undefined || Math.abs(x - line) <= 0.01 ? [] : [`página ${k}, ${e.id}: a ponta de ${code} em ${x}, a linha em ${line}`];
    }));
  });
  const peopleOf = (elements) => elements.filter((e) => dsl(e).k === "life").map((e) => dsl(e).id);
  const messagesOf = (elements) => elements.filter((e) => dsl(e).k === "msg").map((e) => e.id);
  /** "Aplicar", como o app (`applyDiagram`): as peças do código entram pelo id, sem livro; as que ele não tem são apagadas; o diagrama começa onde o anterior começava. */
  const corner = (list) => [Math.min(...list.map((e) => e.x + Math.min(0, ...(e.points ?? []).map((q) => q[0])))), Math.min(...list.map((e) => e.y))];
  const applyCode = (code) => (els) => {
    const byId = new Map(code.map((e) => [e.id, e]));
    const [x0, y0] = corner(els.filter((e) => tagOf(e) === "" && !e.isDeleted));
    const [x1, y1] = corner(code);
    // Para o lado, de 5 em 5 px, como todo movimento daqui (ver acima o que fica fora).
    const [dx, dy] = [5 * Math.round((x0 - x1) / 5), y0 - y1];
    return els.map((e) => (byId.has(e.id) ? { ...byId.get(e.id), x: byId.get(e.id).x + dx, y: byId.get(e.id).y + dy, version: e.version + 1 } : tagOf(e) === "" && !e.isDeleted ? { ...e, isDeleted: true, version: e.version + 1 } : e));
  };

  let seed = Number(process.env.OUTE_SEMENTE ?? 1) >>> 0;
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32;
  const int = (from, to) => from + Math.floor(random() * (to - from + 1));
  const any = (list) => list[Math.floor(random() * list.length)];

  let systems;
  // O que o sorteio sabe do desenho, sem olhar para nenhum dos dois: o código de cada diagrama (o do original e o de
  // cada cópia, que é o do original quando ela foi colada), quanto cada participante andou e o que dá para desfazer.
  let codes, walked, undo;
  const restart = () => {
    systems = { base: open(makers.base), pr: open(makers.pr) };
    codes = new Map([["", FIXTURE]]);
    walked = new Map();
    undo = null;
  };
  restart();
  const within = (key, by, limit) => {
    const now = walked.get(key) ?? 0;
    const step = Math.abs(now + by) > limit ? -by : by;
    walked.set(key, now + step);
    return step;
  };
  /** Desfazer e refazer: cada página volta as peças do original ao que eram em `then` (guardado por sistema e por página). */
  const backTo = (name, then, after) => {
    undo = after;
    return [name, (els, page) => {
      const was = then.get(page);
      return els.map((e, k) => (tagOf(e) === "" && shape(e) + JSON.stringify(e.customData) !== shape(was[k]) + JSON.stringify(was[k].customData) ? { ...was[k], version: e.version + 1 } : e));
    }];
  };
  const snapshot = () => new Map(Object.values(systems).flatMap((system) => system.pages.map((page) => [page, page.els])));
  const draw = () => {
    const tags = [...codes.keys()];
    const roll = random();
    const tag = any(tags);
    const people = peopleOf(codes.get(tag));
    // Só o passo seguinte desfaz ou refaz: depois de outra operação, o histórico da biblioteca já não é este.
    const [last, i] = [undo, int(0, 1)];
    undo = null;
    if (last && roll < 0.5) return [...backTo(last.name, last.then, last.redo && { name: `refazer (${last.name})`, then: last.redo, i: last.i, done: last.again }), last.i, () => last.done?.()];
    if (roll < 0.3) {
      const ids = [...new Set(random() < 0.25 ? [any(people), any(people)] : [any(people)])];
      const dx = 5 * int(1, 16) * any([1, -1]);
      const dy = random() < 0.25 ? int(20, 90) : 0;
      const steps = ids.map((id) => [id, within(`${tag}:${id}:x`, dx, 150), dy && within(`${tag}:${id}:y`, dy, 180)]);
      return [`arrastar ${steps.map(([id, x, y]) => `${id} (${x},${y})`).join(" e ")} de "${tag}"`, (els) => steps.reduce((acc, [id, x, y]) => move(part(tag, id), x, y)(acc), els), i];
    }
    if (roll < 0.38) {
      // Na mesma seleção: o participante com a linha de vida dele, com a linha e a autochamada (o grupo dela, com o
      // nome e a pílula), ou com uma mensagem; ou todos os participantes com as linhas.
      const id = any(people);
      const kind = any(round.column ? ["linha", "linha", "linha e autochamada", "todos"] : ["linha", "linha e autochamada", "todos", "mensagem", "mensagem"]);
      if (kind === "todos") {
        const dx = 5 * int(1, 12) * any([1, -1]);
        const steps = new Map(people.map((p) => [p, within(`${tag}:${p}:x`, dx, 150)]));
        // Todos andam o mesmo tanto: se um bateu no limite, ninguém passa dele.
        const by = [...steps.values()].every((v) => v === dx) ? dx : (people.forEach((p) => walked.set(`${tag}:${p}:x`, (walked.get(`${tag}:${p}:x`) ?? 0) - steps.get(p))), 0);
        return [`arrastar todos os participantes e as linhas de "${tag}" (${by})`, move((e) => tagOf(e) === tag && (people.some((p) => part(tag, p)(e)) || dsl(e).k === "life"), by, 0), i];
      }
      const dx = within(`${tag}:${id}:x`, 5 * int(1, 12) * any([1, -1]), 150);
      const self = kind === "linha e autochamada" ? codes.get(tag).filter((e) => dsl(e).k === "msg" && dsl(e).from === id && dsl(e).to === id).flatMap((e) => e.groupIds ?? []) : [];
      const also = kind === "mensagem" ? any(messagesOf(codes.get(tag))) : `dsl-l-${id}`;
      return [`arrastar ${id} e ${also}${self.length ? " e a autochamada" : ""} de "${tag}" juntos (${dx})`, move((e) => part(tag, id)(e) || (tagOf(e) === tag && (plain(e.id) === also || (e.groupIds ?? []).some((g) => self.includes(plain(g))))), dx, 0), i];
    }
    if (roll < 0.46) {
      // Em coluna, só para o lado: para cima ou para baixo um diagrama subiria no outro.
      const [dx, dy] = [within(`${tag}:todo:x`, 5 * int(-12, 12), 100), round.column ? 0 : within(`${tag}:todo:y`, int(-60, 60), 100)];
      return [`arrastar o diagrama "${tag}" inteiro (${dx},${dy})`, move((e) => tagOf(e) === tag, dx, dy), i];
    }
    // Em coluna, ninguém tira ponta da linha de propósito: o que tem de dar é toda ponta na linha.
    if (roll < 0.63 && round.column) return draw();
    if (roll < 0.54) {
      const id = any(messagesOf(codes.get(tag)));
      const [dx, dy] = [5 * int(-6, 6), any([0, 0, 40, -20])];
      return [`mover a mensagem ${id} de "${tag}" à mão (${dx},${dy})`, move((e) => tagOf(e) === tag && plain(e.id) === id, dx, dy), i];
    }
    if (roll < 0.63) {
      const [id, end, by] = [any(messagesOf(codes.get(tag)).filter((m) => !codes.get(tag).some((e) => e.id === m && dsl(e).from === dsl(e).to))), int(0, 1), 5 * int(-12, 12)];
      return [`mover a ponta ${end} da mensagem ${id} de "${tag}" à mão (${by})`, (els) => els.map((e) => {
        if (e.isDeleted || tagOf(e) !== tag || plain(e.id) !== id) return e;
        const abs = e.points.map(([px]) => e.x + px);
        abs[end ? abs.length - 1 : 0] += by;
        const points = abs.map((v, k) => [v - abs[0], e.points[k][1]]);
        const xs = points.map(([px]) => px);
        return { ...e, x: abs[0], width: Math.max(...xs) - Math.min(...xs), points, version: e.version + 1 };
      }), i];
    }
    if (roll < 0.69) {
      const [dx, dy] = any([[0, 1], [0, -1], [5, 0], [-5, 0], [0, -5], [0, 5]]);
      return [`teclado: tudo (${dx},${dy})`, move(() => true, dx, dy), i];
    }
    if (roll < 0.83) {
      // O código de agora de novo, ou um editado. Depois disto dá para desfazer, e depois refazer.
      const edit = random() < 0.25 ? { nome: "o mesmo código", elementos: codes.get("") } : any(EDITED);
      const [was, then] = [codes.get(""), snapshot()];
      const forget = () => {
        for (const key of [...walked.keys()]) if (key.startsWith(":")) walked.delete(key);
      };
      const steps = new Map(walked);
      return [`Aplicar com ${edit.nome}`, applyCode(edit.elementos), i, () => {
        forget();
        codes.set("", edit.elementos);
        const made = snapshot();
        const again = () => (forget(), codes.set("", edit.elementos));
        undo = { name: `desfazer o Aplicar com ${edit.nome}`, then, redo: made, i, again, done: () => {
          codes.set("", was);
          for (const [key, by] of steps) if (key.startsWith(":")) walked.set(key, by);
        } };
      }];
    }
    if (roll < 0.88) {
      const id = any(messagesOf(codes.get(tag)));
      const then = snapshot();
      if (tag !== "") return draw();
      return [`apagar a mensagem ${id}`, (els) => els.map((e) => (e.id === id && !e.isDeleted ? { ...e, isDeleted: true, version: e.version + 1 } : e)), i, () => {
        undo = { name: `desfazer o apagar de ${id}`, then, i };
      }];
    }
    if (roll < 0.91) {
      return [`recarregar a página`, (els, page) => {
        page.follow = page.make();
        // Abrir não é uma edição: o que a página escreve ao abrir (nada, num desenho em dia) aparece na comparação.
        return JSON.parse(JSON.stringify(els));
      }, i];
    }
    const [slot, dx, dy] = any(round.slots);
    if (codes.has(slot) && random() < 0.5) {
      codes.delete(slot);
      for (const key of [...walked.keys()]) if (key.startsWith(`${slot}:`)) walked.delete(key);
      return [`apagar a cópia ${slot}`, (els) => els.map((e) => (tagOf(e) === slot && !e.isDeleted ? { ...e, isDeleted: true, version: e.version + 1 } : e)), i];
    }
    if (codes.has(slot) || [...walked.keys()].some((key) => key.startsWith(":todo"))) return draw();
    codes.set(slot, codes.get(""));
    for (const [key, by] of [...walked]) if (key.startsWith(":")) walked.set(slot + key, by);
    return [`colar a cópia ${slot} a (${dx},${dy})`, (els) => {
      const now = new Map(els.filter((e) => tagOf(e) === "").map((e) => [e.id, e]));
      return els.map((e) => (tagOf(e) === slot ? { ...tagged(now.get(plain(e.id)), slot), x: now.get(plain(e.id)).x + dx, y: now.get(plain(e.id)).y + dy, version: e.version + 1 } : e));
    }, i];
  };

  const each = Number(process.env.OUTE_OPERACOES ?? 3000);
  let [total, differences] = [0, 0];
  for (round of ROUNDS) {
    restart();
    const log = [];
    const count = new Map();
    let [found, spared, alike] = [0, 0, 0];
    for (let n = 0; n < each; n++) {
      const [name, change, i, done] = draw();
      log.push(`página ${i}: ${name}`);
      const kind = name.split(/[ :]/)[0];
      count.set(kind, (count.get(kind) ?? 0) + 1);
      for (const system of Object.values(systems)) act(system, i, change);
      done?.();
      const where = [0, 1].flatMap((k) => systems.base.pages[k].els.flatMap((e, j) => (shape(e) === shape(systems.pr.pages[k].els[j]) ? [] : [`página ${k}, ${e.id}: base ${shape(e)}, PR ${shape(systems.pr.pages[k].els[j])}`])));
      const [wrong, baseWrong] = round.column ? [astray(systems.pr), astray(systems.base)] : [[], []];
      if (!where.length && !wrong.length) continue;
      if (!where.length) alike++;
      // Em coluna, a diferença em que o PR dá o que tem de dar e a base não é a base que erra.
      else if (!wrong.length && baseWrong.length) spared++;
      else {
        found++;
        console.log(`${round.name}: ${wrong.length ? "o PR deixa ponta fora da linha" : "diferença"} na operação ${n + 1} (${log.slice(-8).join("; ")}):\n  ${[...wrong, ...where].slice(0, 4).join("\n  ")}`);
      }
      // O resto da rodada continua de um desenho novo: uma diferença não conta duas vezes.
      restart();
      log.length = 0;
    }
    console.log(`${round.name}: ${each} operações, ${found} diferenças${round.column ? `; em ${spared} a base erra e o PR acerta; ${alike} iguais, com ponta fora da linha` : ""}; por tipo: ${[...count].map(([kind, times]) => `${kind} ${times}`).join(", ")}`);
    [total, differences] = [total + each, differences + found];
  }
  console.log(`oute-compara: ${total} operações, ${differences} diferenças`);
  process.exit(differences ? 1 : 0);
}

const N = 16_666;
const LAYOUTS = [
  ["no mesmo lugar", () => [0, 0]],
  ["em coluna", (k) => [0, k * 600]],
  ["em fila de 5 px", (k) => [k * 5, 0]],
  ["cada um num x diferente dentro de 24 px", (k) => [(k * 24) / N, 0]],
];
const run = (follow, at) => {
  const piece = (k, kind, dx = 0) => {
    const [x, y] = at(k);
    const line = kind !== "node";
    return { id: `${kind}${k}`, type: line ? "line" : "rectangle", x: x + dx - (line ? 0 : 40), y: y + (kind === "life" ? 40 : kind === "msg" ? 100 : 0), width: line ? 0 : 80, height: line ? 400 : 40, version: 1, points: line ? [[0, 0], [0, 400]] : undefined, customData: { dsl: { k: kind, id: "a", from: "a", to: "a" } } };
  };
  const all = (kind, dx = 0) => Array.from({ length: N }, (_, k) => piece(k, kind, dx));
  const [lives, messages] = [all("life"), all("msg")];
  const page = { follow: follow(), els: [...all("node"), ...lives, ...messages] };
  const start = performance.now();
  page.follow.behind(page.els);
  // Todos os participantes andam 10 px: as linhas e as pontas vão atrás.
  page.els = [...all("node", 10).map((e) => ({ ...e, version: 2 })), ...lives, ...messages];
  settle(page);
  // Uma versão de fora traz as mensagens de volta ao lugar antigo.
  const back = messages.map((e) => ({ ...e, version: 9 }));
  page.follow.accept(back);
  page.els = [...page.els.slice(0, 2 * N), ...back];
  settle(page);
  return (performance.now() - start) / 1000;
};
const worst = { base: 0, pr: 0 };
for (const [name, at] of LAYOUTS) {
  const took = Object.fromEntries(Object.entries(makers).map(([who, follow]) => [who, Math.min(run(follow, at), run(follow, at), run(follow, at))]));
  for (const who of ["base", "pr"]) worst[who] = Math.max(worst[who], took[who]);
  console.log(`${name}: ${took.base.toFixed(2)} s na base, ${took.pr.toFixed(2)} s no PR`);
}
console.log(`oute-carga: 50 mil elementos (o pior de 4 arranjos), ${worst.base.toFixed(2)} s na base, ${worst.pr.toFixed(2)} s no PR`);
// O limite: 3 s, o teto dos testes de tempo do módulo.
process.exit(worst.pr > 3 ? 1 : 0);
