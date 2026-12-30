// Sequência (#415): o participante leva a linha de vida e as mensagens dele. O canvas não prende seta a linha, e
// presa ao quadrado a mensagem iria para o contorno dele; por isso quem anda junto se decide aqui, pela posição:
// a linha de vida que estava no meio do participante e, ponta por ponta, a mensagem que estava nessa linha. Só a
// largura acompanha: a altura de uma mensagem é a ordem dela no código. Puro: sem DOM nem biblioteca.
//
// O livro (#577). Duas pessoas que soltam dois participantes no mesmo instante escrevem a mesma mensagem, cada uma com
// uma ponta levada, e só uma das versões fica: a outra ponta se perde. Por isso o quanto cada linha foi levada fica
// escrito no próprio desenho. A linha guarda em `dsl.led = [vezes, soma]` quantas vezes uma página a levou atrás do
// participante e a soma do que ela andou assim. A mensagem guarda em `dsl.led = [saída, chegada]` o livro que a linha de
// cada ponta tinha quando a ponta foi com ela (`null`: a ponta não está em linha nenhuma). A ponta com menos vezes que
// a linha dela perdeu uma escrita, e anda a diferença das somas. Isso se lê do desenho, sem memória da página: quem
// arrastou, quem só recebeu e quem abriu a página depois chegam à mesma conta.
// De que linha é a ponta: da que está no x dela tirando-se de cada uma o que o livro diz que andou (o "lugar de
// origem"). Levar uma linha não muda o lugar de origem dela, então a ponta que ficou para trás continua ao lado da
// linha certa, mesmo que no desenho já esteja ao lado da linha de outro diagrama.

interface Item {
  id: string;
  type: string;
  x: number;
  y: number;
  width: number;
  height: number;
  version: number;
  isDeleted?: boolean;
  points?: readonly (readonly [number, number])[];
  customData?: { dsl?: { k?: string; id?: string; from?: string; to?: string; edge?: string; cut?: unknown; led?: unknown } };
}

export type LifelinePatch = { x: number; y?: number; width?: number; height?: number; points?: [number, number][]; customData?: Item["customData"] };

type Seen = { x: number; y: number; width: number; height: number; points: string; ends: [number, number][]; cut: number };

/** Folga de arredondamento entre o meio do participante, a linha de vida e a ponta da mensagem. */
const NEAR = 2;
/** Folga lateral só para a ponta da mensagem: arrastada à mão para outra altura, ela desvia um pouco da linha. */
const REACH = 24;
/** A linha de vida não some quando o participante desce além do fim dela. */
const SHORTEST = 16;
/** O corte de uma linha de vida nunca passa disto: um número maior é lixo, não um arrasto. */
const MAX_CUT = 1e6;
/** Abaixo disto a diferença entre dois x é da conta com vírgula, não de alguém que mexeu na peça. */
const EXACT = 1e-3;
/** Quantas peças uma leitura do desenho compara, no máximo: acima disso o desenho é hostil, e o resto fica como está. */
const MAX_LOOKS = 2e6;
/** O teto das vezes e da soma de um livro: um número maior é lixo, não uma contagem. */
const MAX_LED = 1e9;

const finite = (el: Item) =>
  [el.x, el.y, el.width, el.height].every(Number.isFinite) && (el.points ?? []).every((p) => p && Number.isFinite(p[0]) && Number.isFinite(p[1]));

/**
 * O quanto falta (≤ 0) ao comprimento desenhado para chegar ao verdadeiro, quando o participante desceu além do fim
 * da linha. Fica no próprio desenho, para valer depois de reabrir, e é relativo à linha: mover tudo não o estraga.
 * Só vale enquanto a linha está no tamanho mínimo: redimensionada à mão, o que está desenhado é o que conta.
 */
const cutOf = (el: Item) => {
  const cut = el.customData?.dsl?.cut;
  return el.customData?.dsl?.k === "life" && typeof cut === "number" && Number.isFinite(cut) && cut < 0 && cut >= -MAX_CUT && Math.abs(el.height - SHORTEST) <= NEAR ? cut : 0;
};

/** O livro de uma linha, ou de uma ponta: quantas vezes foi levada e a soma do que andou assim. */
type Led = readonly [times: number, sum: number];
const UNLED: Led = [0, 0];
/** Ausente, ou o que não for [inteiro de 0 a 1e9, número até 1e9], vale [0, 0]: o desenho vem de quem escreve nele. */
const ledOf = (v: unknown): Led =>
  Array.isArray(v) && Number.isInteger(v[0]) && v[0] >= 0 && v[0] <= MAX_LED && typeof v[1] === "number" && Math.abs(v[1]) <= MAX_LED ? [v[0], v[1]] : UNLED;
/** O livro de cada ponta de uma mensagem; `null` é a ponta que não está em linha nenhuma. */
const endsLedOf = (el: Item): (Led | null)[] => {
  const v = el.customData?.dsl?.led;
  return [0, 1].map((end) => (Array.isArray(v) ? (v[end] === null ? null : ledOf(v[end])) : UNLED));
};
const sameLed = (a: Led | null, b: Led | null) => (a && b ? a[0] === b[0] && a[1] === b[1] : a === b);

const seenOf = (el: Item): Seen => {
  const points = el.points ?? [];
  const ends = points.length > 1 ? [points[0], points[points.length - 1]].map(([px, py]): [number, number] => [el.x + px, el.y + py]) : [];
  return { x: el.x, y: el.y, width: el.width, height: el.height, points: JSON.stringify(points), ends, cut: cutOf(el) };
};

const same = (a: Seen, el: Item) => a.x === el.x && a.y === el.y && a.width === el.width && a.height === el.height && a.points === JSON.stringify(el.points ?? []);

export interface Lifelines {
  /** Os elementos que chegaram de fora: quem os mudou já levou o resto. */
  accept(elements: readonly unknown[]): void;
  /** O que ficou para trás desde a última vez, por id; vazio quando nenhum participante andou. */
  behind(elements: readonly unknown[]): Map<string, LifelinePatch>;
}

export const followLifelines = (): Lifelines => {
  let settled: Map<string, Seen> | null = null;
  const remote = new Map<string, number>();
  return {
    accept(elements) {
      for (const el of elements as readonly Item[]) remote.set(el.id, el.version);
    },
    behind(raw) {
      const tiles: Item[] = [];
      const lives: Item[] = [];
      const messages: Item[] = [];
      // A pílula e o nome de cada mensagem, pelo id da seta.
      const labels = new Map<string, Item[]>();
      for (const el of raw as readonly Item[]) {
        const k = el.customData?.dsl?.k;
        // O tipo da peça antes de `finite`, que percorre os pontos: um desenho de traços não paga essa conta a cada mudança.
        if (el.isDeleted || (k !== "node" && k !== "life" && k !== "msg" && k !== "epill" && k !== "elabel") || !finite(el)) continue;
        if (k === "epill" || k === "elabel") {
          const edge = el.customData!.dsl!.edge;
          if (typeof edge !== "string") continue;
          const list = labels.get(edge);
          if (list) list.push(el);
          else labels.set(edge, [el]);
          continue;
        }
        // Só texto vale como id: um objeto do JSON pode nem virar texto (`{"toString": null}`).
        const meta = el.customData!.dsl!;
        if (!(k === "msg" ? [meta.from, meta.to] : [meta.id]).every((v) => typeof v === "string")) continue;
        (k === "node" ? tiles : k === "life" ? lives : messages).push(el);
      }
      const moves = new Map<string, LifelinePatch>();
      const next = new Map<string, Seen>();
      // Sem linha de vida não é sequência, e não há o que guardar.
      if (!lives.length) {
        settled = next;
        return moves;
      }
      for (const el of [...tiles, ...lives, ...messages]) next.set(el.id, seenOf(el));
      const before = settled;
      settled = next;

      // As peças de um código em ordem de x, para achar as que estão a até `reach` de um ponto sem comparar tudo com
      // tudo: cópias do diagrama repetem o código (o lugar diz qual é qual), e quem escreve no desenho repete quanto quiser.
      const centre = (s: Seen) => s.x + s.width / 2;
      let looks = 0;
      type Row<T> = { x: number; item: T };
      const rowsOf = <T>(entries: Iterable<[code: string, row: Row<T>]>) => {
        const rows = new Map<string, Row<T>[]>();
        for (const [code, row] of entries) {
          const list = rows.get(code);
          if (list) list.push(row);
          else rows.set(code, [row]);
        }
        for (const list of rows.values()) list.sort((p, q) => p.x - q.x);
        return rows;
      };
      /** Mostra a `visit` cada peça de `code` a até `reach` de `x`. Devolve `false` se a leitura passou do teto. */
      const around = <T>(rows: Map<string, Row<T>[]>, code: string, x: number, reach: number, visit: (item: T, off: number) => void) => {
        const list = rows.get(code) ?? [];
        let [lo, hi] = [0, list.length];
        while (lo < hi) {
          const mid = (lo + hi) >> 1;
          if (list[mid].x < x - reach) lo = mid + 1;
          else hi = mid;
        }
        for (let i = lo; i < list.length && list[i].x <= x + reach; i++) {
          if (++looks > MAX_LOOKS) return false;
          visit(list[i].item, Math.abs(list[i].x - x));
        }
        return true;
      };
      /**
       * A linha de um ponto: a mais perto na largura e, entre duas à mesma distância (cópias empilhadas), a que acaba
       * antes, das que alcançam a altura dele. A mensagem pode ficar acima do topo (o participante desceu).
       * `null`: nenhuma. `undefined`: a leitura passou do teto.
       */
      const lineAt = <T extends { bottom: number }>(rows: Map<string, Row<T>[]>, code: string, [x, y]: readonly [number, number]) => {
        const pick: { line: T | null; off: number } = { line: null, off: Infinity };
        const done = around(rows, code, x, REACH, (line, off) => {
          if (y <= line.bottom + NEAR && (off < pick.off || (off === pick.off && line.bottom < pick.line!.bottom))) Object.assign(pick, { line, off });
        });
        return done ? pick.line : undefined;
      };

      // 1. As linhas que esta página leva agora: o participante de cada uma andou aqui.
      type Walk = { id: string; bottom: number; dx: number };
      /** Por onde as linhas estavam: a linha do participante que andou aqui, e de quanto. */
      const walks: [string, Row<Walk>][] = [];
      /** A linha levada agora, com o livro que tinha antes: a ponta que estava em dia anda o mesmo número que ela. */
      const steps = new Map<string, { from: Led; dx: number }>();
      /** Os códigos das linhas que andam agora, e os das que andam com o livro. */
      const walkedCodes = new Set<string>();
      const ledCodes = new Set<string>();
      if (before) {
        const tilesWas = rowsOf(tiles.flatMap((tile): [string, Row<{ tile: Item; was: Seen }>][] => {
          const was = before.get(tile.id);
          return was ? [[tile.customData!.dsl!.id!, { x: centre(was), item: { tile, was } }]] : [];
        }));
        for (const life of lives) {
          const code = life.customData!.dsl!.id!;
          const was = before.get(life.id);
          if (!was) continue;
          // Entre os que estão no mesmo meio (cópia empilhada na vertical), o de baixo mais perto do topo da linha.
          const above: { best?: { tile: Item; was: Seen } } = {};
          const gap = (t: { was: Seen }) => was.y - (t.was.y + t.was.height);
          const done = around(tilesWas, code, was.x, NEAR, (t) => {
            if (gap(t) >= -NEAR && (!above.best || gap(t) < gap(above.best))) above.best = t;
          });
          if (!done || !above.best) continue;
          const { tile, was: t0 } = above.best;
          const dx = tile.x + tile.width / 2 - centre(t0);
          const dy = tile.y + tile.height - (t0.y + t0.height);
          // O que o colaborador moveu, ele mesmo levou.
          if (remote.get(tile.id) === tile.version) continue;
          if (dx) walkedCodes.add(code);
          walks.push([code, { x: was.x, item: { id: life.id, bottom: was.y + was.height + was.cut, dx } }]);
          // Quem já andou junto (seleção, desfazer) fica como está.
          if ((!dx && !dy) || !same(was, life)) continue;
          const whole = life.height + was.cut - dy;
          const height = Math.max(SHORTEST, whole);
          const { cut: _old, ...dsl } = life.customData!.dsl!;
          const from = ledOf(dsl.led);
          const led = dx && from[0] < MAX_LED && Math.abs(from[1] + dx) <= MAX_LED ? [from[0] + 1, from[1] + dx] : undefined;
          const patch = { x: life.x + dx, y: life.y + dy, height, points: [[0, 0], [0, height]] as [number, number][], customData: { ...life.customData, dsl: { ...dsl, ...(whole < height ? { cut: whole - height } : {}), ...(led ? { led } : {}) } } };
          // Um salto que não cabe num número: a linha fica como está, e nada vai com ela.
          if (![patch.x, patch.y, height].every(Number.isFinite)) {
            walks.pop();
            continue;
          }
          moves.set(life.id, patch);
          if (!led) continue;
          steps.set(life.id, { from, dx });
          ledCodes.add(code);
        }
      }
      const walksAt = rowsOf(walks);

      // 2. As linhas como ficam depois disso, pelo lugar de origem e pelo lugar de agora; e o maior livro de cada código.
      type Line = { id: string; x: number; bottom: number; led: Led };
      const most = new Map<string, number>();
      const afterOf = new Map<string, Line>();
      for (const life of lives) {
        const patch = moves.get(life.id);
        const now = patch ? seenOf({ ...life, ...patch } as Item) : next.get(life.id)!;
        const line = { id: life.id, x: now.x, bottom: now.y + now.height + now.cut, led: ledOf((patch ?? life).customData!.dsl!.led) };
        afterOf.set(life.id, line);
        const code = life.customData!.dsl!.id!;
        if (line.led[0] > (most.get(code) ?? 0)) most.set(code, line.led[0]);
      }
      const rowsBy = (x: (line: Line) => number) => rowsOf(lives.map((life): [string, Row<Line>] => [life.customData!.dsl!.id!, { x: x(afterOf.get(life.id)!), item: afterOf.get(life.id)! }]));
      let homes: Map<string, Row<Line>[]> | undefined;
      let places: Map<string, Row<Line>[]> | undefined;

      // 3. Ponta por ponta.
      type Plan = { by: number; led: Led | null };
      for (const message of messages) {
        const now = next.get(message.id)!.ends;
        if (!now.length) continue;
        const was = before?.get(message.id);
        const { from, to } = message.customData!.dsl!;
        const books = endsLedOf(message);
        const local = remote.get(message.id) !== message.version;
        /** O que a ponta anda e o livro com que fica. `undefined`: a leitura passou do teto, e a mensagem fica como está. */
        const plan = (end: 0 | 1): Plan | undefined => {
          const code = (end ? to : from)!;
          const book = books[end];
          const keep = { by: 0, led: book };
          const still = !!was?.ends.length && Math.abs(now[end][0] - was.ends[end][0]) <= EXACT;
          // A ponta que mudou de largura aqui, nesta leitura, foi a pessoa que pôs (seleção, desfazer): não se mexe nela.
          const placed = !!was?.ends.length && !still && local;
          // A ponta sem linha que a pessoa pôs agora, e toda ponta depois de uma linha do código ser levada: vale o lugar.
          const fresh = (placed && !book) || ledCodes.has(code);
          // Nada a fazer: nenhuma linha do código anda e o livro da ponta está em dia.
          if (!fresh && !walkedCodes.has(code) && (!book || book[0] >= (most.get(code) ?? 0))) return keep;
          // A linha que tem a ponta no livro: a do lugar de origem dela.
          const home = (led: Led) => lineAt((homes ??= rowsBy((line) => line.x - line.led[1])), code, [now[end][0] - led[1], now[end][1]]);
          const mine = book && !placed ? home(book) : null;
          if (mine === undefined) return undefined;
          // Com menos vezes que a linha dela, perdeu uma escrita (ou a linha foi levada agora): anda a diferença das
          // somas. A que estava em dia com a linha levada agora anda o mesmo número que ela.
          if (mine && book![0] < mine.led[0]) {
            const step = steps.get(mine.id);
            return { by: step && sameLed(book, step.from) ? step.dx : mine.led[1] - book![1], led: mine.led };
          }
          // Pela posição, como antes de o livro existir: a ponta parada, ao lado de uma linha que esta página leva. Vale
          // para a ponta sem linha no livro e para a linha que andou sem o livro andar (foi junto na seleção); a ponta
          // que o livro põe em outra linha não vai.
          if (still && walks.length) {
            const walk = lineAt(walksAt, code, was!.ends[end]);
            if (walk === undefined) return undefined;
            if (walk?.dx && (!mine || mine.id === walk.id)) return { by: walk.dx, led: afterOf.get(walk.id)!.led };
          }
          if (mine || !fresh) return keep;
          // Pelo lugar de agora: a ponta fica com o livro da linha em que está, se com ele o lugar de origem aponta de
          // volta para a mesma linha (com outro diagrama em coluna, pode apontar para a linha de cima). Depois de uma
          // linha do código ser levada, a que não fica com nenhuma fica sem linha: senão teria menos vezes que a linha,
          // como a que perdeu uma escrita.
          const sits = lineAt((places ??= rowsBy((line) => line.x)), code, now[end]);
          const back = sits && home(sits.led);
          if (sits === undefined || back === undefined) return undefined;
          return sits && back === sits ? { by: 0, led: sits.led } : ledCodes.has(code) ? { by: 0, led: null } : keep;
        };
        const first = plan(0);
        if (!first) continue;
        // A autochamada volta à mesma linha: a ponta de chegada anda o que a de saída andou.
        const second = from === to ? { by: first.by, led: first.by ? first.led : books[1] } : plan(1);
        if (!second) continue;
        const [a, b] = [first.by, second.by];
        const booked = !sameLed(first.led, books[0]) || !sameLed(second.led, books[1]);
        if (!a && !b && !booked) continue;
        const patch: LifelinePatch = { x: message.x + a };
        if (a || b) {
          const points = message.points!;
          const local = points.map(([px, py], i): [number, number] => [px + ((b - a) * i) / (points.length - 1), py]);
          let [left, right] = [0, 0];
          for (const [px] of local) [left, right] = [Math.min(left, px), Math.max(right, px)];
          Object.assign(patch, { width: right - left, points: local });
        }
        if (booked) patch.customData = { ...message.customData, dsl: { ...message.customData!.dsl!, led: [first.led, second.led] } };
        // Um salto de um extremo ao outro não cabe num número: a mensagem fica como está.
        if (![patch.x, patch.width ?? 0, ...(patch.points ?? []).flat()].every(Number.isFinite)) continue;
        moves.set(message.id, patch);
        // O nome vai junto aqui, fora do histórico como a seta: deixado para o acerto dos rótulos, o desfazer de outra
        // ação o devolveria ao lugar antigo. Soma-se ao que ele tiver (a outra ponta pode ter vindo de um colaborador).
        // Metade de cada: a soma de dois saltos finitos enormes não cabe num número.
        const half = a / 2 + b / 2;
        for (const label of labels.get(message.id) ?? []) if (half && Number.isFinite(label.x + half)) moves.set(label.id, { x: label.x + half });
      }

      // O que sai daqui é o novo ponto de partida.
      const patched = new Map((raw as readonly Item[]).map((el) => [el.id, el]));
      for (const [id, patch] of moves) next.set(id, seenOf({ ...patched.get(id)!, ...patch } as Item));
      return moves;
    },
  };
};
