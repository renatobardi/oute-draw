// Sequência (#415): o participante leva a linha de vida e as mensagens dele. O canvas não prende seta a linha, e
// presa ao quadrado a mensagem iria para o contorno dele; por isso quem anda junto se decide aqui, pela posição:
// a linha de vida que estava no meio do participante e, ponta por ponta, a mensagem que estava nessa linha. Só a
// largura acompanha: a altura de uma mensagem é a ordem dela no código. Puro: sem DOM nem biblioteca.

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
  customData?: { dsl?: { k?: string; id?: string; from?: string; to?: string; edge?: string; cut?: unknown } };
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
/** Quantas peças empilhadas no mesmo lugar entram na procura. */
const PER_SPOT = 8;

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
  // O que ESTA página escreveu ao seguir uma linha, por mensagem e por ponta: o x de antes e o de depois. Duas pessoas que
  // soltam juntas escrevem a mesma mensagem, uma em cada ponta, e só uma das versões vence: a ponta que a vencida levou
  // volta ao x de antes. A primeira versão de fora apaga o registro; repor a ponta cria outro.
  const wrote = new Map<string, ({ pid: string; from: number; to: number } | undefined)[]>();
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
        wrote.clear();
        return moves;
      }
      for (const el of [...tiles, ...lives, ...messages]) next.set(el.id, seenOf(el));
      const before = settled;
      settled = next;
      // Abrir um desenho não muda nada nele.
      if (!before) {
        wrote.clear();
        return moves;
      }
      // Participantes e linhas de vida ficam em gavetas pelo código e pela largura, para não comparar tudo com tudo:
      // cópias do diagrama repetem o id (a posição diz qual é qual), e quem escreve no desenho repete quanto quiser.
      const centre = (s: Seen) => s.x + s.width / 2;
      const key = (id: unknown, x: number, size = NEAR) => `${Math.floor(x / size)}|${String(id)}`;
      const near = <T>(map: Map<string, T[]>, id: unknown, x: number, ok: (item: T) => boolean, size = NEAR): T[] =>
        [0, -size, size].flatMap((step) => map.get(key(id, x + step, size))?.slice(0, PER_SPOT).filter(ok) ?? []);
      const add = <T>(map: Map<string, T[]>, k: string, item: T) => {
        const list = map.get(k);
        if (list) list.push(item);
        else map.set(k, [item]);
      };
      for (const [id] of wrote) if (!next.has(id)) wrote.delete(id);
      const livesNow = new Map<string, Item[]>();
      for (const life of lives) add(livesNow, key(life.customData!.dsl!.id, life.x), life);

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
        add(livesAt, key(id, was.x, REACH), { was, dx });
        // Quem já andou junto (seleção, desfazer) fica como está.
        if ((!dx && !dy) || !same(was, life)) continue;
        const whole = life.height + was.cut - dy;
        const height = Math.max(SHORTEST, whole);
        const { cut: _old, ...dsl } = life.customData!.dsl!;
        moves.set(life.id, { x: life.x + dx, y: life.y + dy, height, points: [[0, 0], [0, height]], customData: { ...life.customData, dsl: whole < height ? { ...dsl, cut: whole - height } : dsl } });
      }

      const pending = new Map<string, ({ pid: string; from: number; to: number } | undefined)[]>();
      for (const message of messages) {
        const was = before.get(message.id);
        if (!was || !was.ends.length) continue;
        const now = seenOf(message).ends;
        if (!now.length) continue;
        const { from, to } = message.customData!.dsl!;
        // Ponta por ponta: a que mudou de largura já foi levada (seleção, desfazer, outra pessoa); a outra, que um
        // colaborador não tocou, ainda vai. A mensagem pode ficar acima do topo (o participante desceu); entre cópias,
        // vale a linha mais perto na largura e, empilhadas, a primeira que alcança a altura dela.
        const shift = (id: unknown, end: 0 | 1) => {
          const [x, y] = was.ends[end];
          if (Math.abs(now[end][0] - x) > NEAR) return 0;
          const bottom = (l: { was: Seen }) => l.was.y + l.was.height + l.was.cut;
          const found = near(livesAt, id, x, (l) => Math.abs(l.was.x - x) <= REACH && y <= bottom(l) + NEAR, REACH);
          return found.sort((p, q) => Math.abs(p.was.x - x) - Math.abs(q.was.x - x) || bottom(p) - bottom(q))[0]?.dx ?? 0;
        };
        // A ponta que esta página levou e a versão de fora trouxe de volta ao x de antes: volta ao x de depois, se a linha
        // ainda está lá e se a versão mudou mais alguma coisa da mensagem. Se só essa ponta mudou, a pessoa a pôs à mão.
        const rec = wrote.get(message.id);
        const arrived = remote.get(message.id) === message.version;
        if (arrived && rec) wrote.delete(message.id);
        const repose = (end: 0 | 1) => {
          const r = arrived ? rec?.[end] : undefined;
          if (!r) return 0;
          const [x, y] = now[end];
          // Voltou nesta versão: estava no x de depois (o que esta página escreveu) e chegou no de antes.
          if (Math.abs(was.ends[end][0] - r.to) > NEAR || Math.abs(x - r.from) > 0.01 || !near(livesNow, r.pid, r.to, (l) => Math.abs(l.x - r.to) <= NEAR)[0]) return 0;
          if (from !== to) {
            const [ox, oy] = now[1 - end];
            const [wx, wy] = was.ends[1 - end];
            if (Math.abs(ox - wx) <= NEAR && Math.abs(oy - wy) <= NEAR && Math.abs(y - was.ends[end][1]) <= NEAR) return 0;
          }
          return r.to - x;
        };
        const shiftA = shift(from, 0);
        const shiftB = from === to ? 0 : shift(to, 1);
        const a = shiftA || repose(0);
        // A autochamada volta à mesma linha: a ponta de chegada anda o que a de saída andou.
        const b = from === to ? a : shiftB || repose(1);
        if (!a && !b) continue;
        // Um salto de um extremo ao outro não cabe num número: o desenho fica como está.
        if (!Number.isFinite(a) || !Number.isFinite(b) || !Number.isFinite(message.x + a)) continue;
        const points = message.points!;
        const local = points.map(([px, py], i): [number, number] => [px + ((b - a) * i) / (points.length - 1), py]);
        let [left, right] = [0, 0];
        for (const [px] of local) [left, right] = [Math.min(left, px), Math.max(right, px)];
        moves.set(message.id, { x: message.x + a, width: right - left, points: local });
        pending.set(message.id, [
          a ? { pid: from as string, from: now[0][0], to: now[0][0] + a } : undefined,
          b ? { pid: to as string, from: now[1][0], to: now[1][0] + b } : undefined,
        ]);
        // O nome vai junto aqui, fora do histórico como a seta: deixado para o acerto dos rótulos, o desfazer de outra
        // ação o devolveria ao lugar antigo. Soma-se ao que ele tiver (a outra ponta pode ter vindo de um colaborador).
        // Metade de cada: a soma de dois saltos finitos enormes não cabe num número.
        const half = a / 2 + b / 2;
        for (const label of labels.get(message.id) ?? []) if (half && Number.isFinite(label.x + half)) moves.set(label.id, { x: label.x + half });
      }

      // Nenhum patch sai com número que não é finito (ponta, nome, pílula ou linha): fica o que está no desenho.
      for (const [id, patch] of moves) {
        const numbers = [patch.x, patch.y, patch.width, patch.height, ...(patch.points ?? []).flat()];
        if (numbers.some((v) => v !== undefined && !Number.isFinite(v))) moves.delete(id);
      }
      for (const [id, recs] of pending) if (moves.has(id)) wrote.set(id, recs);
      // O que sai daqui é o novo ponto de partida.
      const patched = new Map((raw as readonly Item[]).map((el) => [el.id, el]));
      for (const [id, patch] of moves) next.set(id, seenOf({ ...patched.get(id)!, ...patch } as Item));
      return moves;
    },
  };
};
