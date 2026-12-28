// Sequência (#415): o participante leva a linha de vida e as mensagens dele. O canvas não prende seta a linha, e
// presa ao quadrado a mensagem iria para o contorno dele; por isso quem anda junto se decide aqui, pela posição:
// a linha de vida que estava no meio do participante e a ponta de mensagem que estava nessa linha. Só a largura
// acompanha: a altura de uma mensagem é a ordem dela no código. Puro: sem DOM nem biblioteca.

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
  customData?: { dsl?: { k?: string; id?: string; from?: string; to?: string; edge?: string } };
}

export type LifelinePatch = { x: number; y?: number; width?: number; height?: number; points?: [number, number][] };

type Seen = { x: number; y: number; width: number; height: number; points: string; ends: [number, number][] };

/** Folga de arredondamento entre o meio do participante, a linha de vida e a ponta da mensagem. */
const NEAR = 2;
/** A linha de vida não some quando o participante desce além do fim dela. */
const SHORTEST = 16;
/** Quantas peças empilhadas no mesmo lugar entram na procura. */
const PER_SPOT = 8;

const finite = (el: Item) =>
  [el.x, el.y, el.width, el.height].every(Number.isFinite) && (el.points ?? []).every((p) => p && Number.isFinite(p[0]) && Number.isFinite(p[1]));

const seenOf = (el: Item): Seen => {
  const points = el.points ?? [];
  const ends = points.length > 1 ? [points[0], points[points.length - 1]].map(([px, py]): [number, number] => [el.x + px, el.y + py]) : [];
  return { x: el.x, y: el.y, width: el.width, height: el.height, points: JSON.stringify(points), ends };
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
        if (el.isDeleted || !finite(el)) continue;
        if (k === "epill" || k === "elabel") {
          const edge = el.customData!.dsl!.edge;
          if (typeof edge !== "string") continue;
          const list = labels.get(edge);
          if (list) list.push(el);
          else labels.set(edge, [el]);
          continue;
        }
        if (k !== "node" && k !== "life" && k !== "msg") continue;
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
      for (const el of [...tiles, ...lives, ...messages, ...[...labels.values()].flat()]) next.set(el.id, seenOf(el));
      const before = settled;
      settled = next;
      // Abrir um desenho não muda nada nele.
      if (!before) return moves;

      // Participantes e linhas de vida ficam em gavetas pelo código e pela largura, para não comparar tudo com tudo:
      // cópias do diagrama repetem o id (a posição diz qual é qual), e quem escreve no desenho repete quanto quiser.
      const centre = (s: Seen) => s.x + s.width / 2;
      const key = (id: unknown, x: number) => `${Math.floor(x / NEAR)}|${String(id)}`;
      const near = <T>(map: Map<string, T[]>, id: unknown, x: number, ok: (item: T) => boolean): T[] =>
        [0, -NEAR, NEAR].flatMap((step) => map.get(key(id, x + step))?.slice(0, PER_SPOT).filter(ok) ?? []);
      const add = <T>(map: Map<string, T[]>, k: string, item: T) => {
        const list = map.get(k);
        if (list) list.push(item);
        else map.set(k, [item]);
      };
      const tilesAt = new Map<string, { tile: Item; was: Seen }[]>();
      for (const tile of tiles) {
        const was = before.get(tile.id);
        if (was) add(tilesAt, key(tile.customData!.dsl!.id, centre(was)), { tile, was });
      }
      const livesAt = new Map<string, { was: Seen; dx: number }[]>();
      for (const life of lives) {
        const id = life.customData!.dsl!.id;
        const was = before.get(life.id);
        if (!was) continue;
        // Entre os que estão no mesmo meio (cópia empilhada na vertical), o de baixo mais perto do topo da linha.
        const gap = (t: { was: Seen }) => was.y - (t.was.y + t.was.height);
        const found = near(tilesAt, id, was.x, (t) => Math.abs(centre(t.was) - was.x) <= NEAR && gap(t) >= -NEAR)
          .sort((a, b) => gap(a) - gap(b))[0];
        if (!found) continue;
        const { tile, was: t0 } = found;
        const dx = tile.x + tile.width / 2 - centre(t0);
        const dy = tile.y + tile.height - (t0.y + t0.height);
        // O que o colaborador moveu, ele mesmo levou.
        if (remote.get(tile.id) === tile.version) continue;
        add(livesAt, key(id, was.x), { was, dx });
        // Quem já andou junto (seleção, desfazer) fica como está.
        if ((!dx && !dy) || !same(was, life)) continue;
        const height = Math.max(SHORTEST, life.height - dy);
        moves.set(life.id, { x: life.x + dx, y: life.y + dy, height, points: [[0, 0], [0, height]] });
      }

      for (const message of messages) {
        const was = before.get(message.id);
        if (!was || !was.ends.length || !same(was, message)) continue;
        const { from, to } = message.customData!.dsl!;
        const shift = (id: unknown, [x, y]: [number, number]) =>
          // A mensagem pode ficar acima do topo (o participante desceu). Entre cópias empilhadas, vale a primeira linha
          // que ainda alcança a altura da mensagem.
          near(livesAt, id, x, (l) => Math.abs(l.was.x - x) <= NEAR && y <= l.was.y + l.was.height + NEAR).sort((p, q) => p.was.y + p.was.height - (q.was.y + q.was.height))[0]?.dx ?? 0;
        const a = shift(from, was.ends[0]);
        // A autochamada volta à mesma linha: a ponta de chegada anda o que a de saída andou.
        const b = from === to ? a : shift(to, was.ends[1]);
        if (!a && !b) continue;
        const points = message.points!;
        const local = points.map(([px, py], i): [number, number] => [px + ((b - a) * i) / (points.length - 1), py]);
        const xs = local.map((p) => p[0]);
        moves.set(message.id, { x: message.x + a, width: Math.max(...xs) - Math.min(...xs), points: local });
        // O nome vai junto aqui, fora do histórico como a seta: deixado para o acerto dos rótulos, o desfazer de outra
        // ação o devolveria ao lugar antigo. Numa autochamada ele anda o que a linha andou.
        for (const label of labels.get(message.id) ?? []) {
          const seen = before.get(label.id);
          if (seen && same(seen, label) && a + b) moves.set(label.id, { x: label.x + (a + b) / 2 });
        }
      }

      // O que sai daqui é o novo ponto de partida.
      const patched = new Map((raw as readonly Item[]).map((el) => [el.id, el]));
      for (const [id, patch] of moves) next.set(id, seenOf({ ...patched.get(id)!, ...patch } as Item));
      return moves;
    },
  };
};
