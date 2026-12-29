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
  customData?: { dsl?: { k?: string; id?: string; from?: string; to?: string; edge?: string; cut?: unknown; turns?: unknown } };
}

export type LifelinePatch = { x: number; y?: number; width?: number; height?: number; points?: [number, number][]; customData?: Item["customData"] };

type Seen = { x: number; y: number; width: number; height: number; points: string; ends: [number, number][]; cut: number; turns: [number, number] };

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

/** O tamanho máximo de um contador de turnos: um número maior é lixo, não uma contagem. */
const MAX_TURN = 1e9;
const turnOf = (v: unknown) => (typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= MAX_TURN ? v : 0);
/**
 * Os turnos de cada ponta de uma mensagem (`customData.dsl.turns`): quantas vezes uma página a levou para seguir a
 * linha de vida. Duas páginas que a levam ao mesmo tempo escrevem contadores diferentes; a que lê um contador menor que
 * o seu sabe que a outra não viu a escrita dela. Ausente, ou o que não for inteiro de 0 a 1e9, vale 0.
 */
const turnsOf = (el: Item): [number, number] => {
  const t = el.customData?.dsl?.turns;
  return Array.isArray(t) ? [turnOf(t[0]), turnOf(t[1])] : [0, 0];
};

const seenOf = (el: Item): Seen => {
  const points = el.points ?? [];
  const ends = points.length > 1 ? [points[0], points[points.length - 1]].map(([px, py]): [number, number] => [el.x + px, el.y + py]) : [];
  return { x: el.x, y: el.y, width: el.width, height: el.height, points: JSON.stringify(points), ends, cut: cutOf(el), turns: el.customData?.dsl?.k === "msg" ? turnsOf(el) : [0, 0] };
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
      // Abrir um desenho não muda nada nele.
      if (!before) return moves;

      // Participantes e linhas de vida ficam em gavetas pelo código e pela largura, para não comparar tudo com tudo:
      // cópias do diagrama repetem o id (a posição diz qual é qual), e quem escreve no desenho repete quanto quiser.
      const centre = (s: Seen) => s.x + s.width / 2;
      const bottomOf = (s: Seen) => s.y + s.height + s.cut;
      const key = (id: unknown, x: number, size = NEAR) => `${Math.floor(x / size)}|${String(id)}`;
      const near = <T>(map: Map<string, T[]>, id: unknown, x: number, ok: (item: T) => boolean, size = NEAR): T[] =>
        [0, -size, size].flatMap((step) => map.get(key(id, x + step, size))?.slice(0, PER_SPOT).filter(ok) ?? []);
      // Gaveta com mais peças do que a procura lê: a certa pode ter ficado de fora.
      const crowded = <T>(map: Map<string, T[]>, id: unknown, x: number, size = NEAR) =>
        [0, -size, size].some((step) => (map.get(key(id, x + step, size))?.length ?? 0) > PER_SPOT);
      const add = <T>(map: Map<string, T[]>, k: string, item: T) => {
        const list = map.get(k);
        if (list) list.push(item);
        else map.set(k, [item]);
      };
      // As linhas pelo lugar que tinham ANTES: com uma cópia do diagrama por perto, a linha de agora de outra peça pode
      // estar mais perto do x que a ponta tinha aqui do que a que era dela.
      const livesBefore = new Map<string, { life: Item; was: Seen }[]>();
      for (const life of lives) {
        const was = before.get(life.id);
        if (was) add(livesBefore, key(life.customData!.dsl!.id, was.x, REACH), { life, was });
      }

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
          const found = near(livesAt, id, x, (l) => Math.abs(l.was.x - x) <= REACH && y <= bottomOf(l.was) + NEAR, REACH);
          return found.sort((p, q) => Math.abs(p.was.x - x) - Math.abs(q.was.x - x) || bottomOf(p.was) - bottomOf(q.was))[0]?.dx ?? 0;
        };
        // Uma versão de fora com turno MENOR que o desta página numa ponta: quem a escreveu não viu a nossa escrita. A ponta
        // volta ao x que tinha aqui, e o turno ao maior. Só se a linha dessa ponta ainda está ao alcance desse x e não foi
        // mudada pelo que chegou (uma versão antiga que traz a linha em outro lugar a leva junto). Restaurar uma versão
        // com a linha no mesmo x chega com turnos iguais ou maiores: o servidor mantém o maior de cada ponta (`RestoreTo`).
        // Se a ponta já está na linha, só o turno sobe: sem isso a página perde o maior e não reconhece a escrita
        // atrasada que ainda vai chegar.
        const had = was.turns;
        const turns = turnsOf(message);
        const arrived = remote.get(message.id) === message.version;
        const lag = [0, 1].map((end): number | null => {
          if (!arrived || turns[end] >= had[end]) return null;
          const hadX = was.ends[end][0];
          // Como no `shift`: só a linha cuja altura alcança a ponta, a mais perto em x e, no empate (cópia empilhada), a de cima.
          const hadY = was.ends[end][1];
          // Com mais linhas do que a procura lê (muitas cópias no mesmo lugar), a certa pode ter ficado de fora: a ponta fica
          // como chegou, como na main.
          if (crowded(livesBefore, end ? to : from, hadX, REACH)) return null;
          const reach = near(livesBefore, end ? to : from, hadX, (l) => Math.abs(l.was.x - hadX) <= REACH && hadY <= bottomOf(l.was) + NEAR, REACH);
          // Alguma dessas linhas saiu do lugar nesta leva e a ponta que chegou já está no x novo dela: a ponta veio com a linha
          // dela (cópia no mesmo x e na mesma altura, que a escolha acima não separa).
          if (reach.some((l) => Math.abs(l.was.x - l.life.x) > NEAR && Math.abs(now[end][0] - l.life.x) <= NEAR)) return null;
          const found = reach.sort((p, q) => Math.abs(p.was.x - hadX) - Math.abs(q.was.x - hadX) || bottomOf(p.was) - bottomOf(q.was))[0];
          if (!found || Math.abs(found.was.x - found.life.x) > NEAR) return null;
          const { life } = found;
          if (Math.abs(now[end][0] - life.x) > NEAR) return hadX - now[end][0];
          // Já na linha: só o turno sobe, e só se o x que esta página tinha também estava nela.
          return Math.abs(hadX - life.x) <= NEAR ? 0 : null;
        });
        const shiftA = shift(from, 0);
        const shiftB = from === to ? shiftA : shift(to, 1);
        // A autochamada volta à mesma linha: a ponta de chegada anda o que a de saída andou.
        const a = shiftA || (lag[0] ?? 0);
        const b = shiftB || (lag[1] ?? 0);
        const raised = (end: 0 | 1, shifted: number) =>
          shifted ? Math.min(MAX_TURN, Math.max(turns[end], had[end]) + 1) : lag[end] !== null ? Math.max(turns[end], had[end]) : turns[end];
        if (!a && !b && lag[0] === null && lag[1] === null) continue;
        // Um salto de um extremo ao outro não cabe num número: o desenho fica como está.
        if (!Number.isFinite(a) || !Number.isFinite(b) || !Number.isFinite(message.x + a)) continue;
        const points = message.points!;
        const local = points.map(([px, py], i): [number, number] => [px + ((b - a) * i) / (points.length - 1), py]);
        let [left, right] = [0, 0];
        for (const [px] of local) [left, right] = [Math.min(left, px), Math.max(right, px)];
        const dsl = { ...message.customData!.dsl!, turns: [raised(0, shiftA), raised(1, shiftB)] };
        moves.set(message.id, { x: message.x + a, width: right - left, points: local, customData: { ...message.customData, dsl } });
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
      // O que sai daqui é o novo ponto de partida.
      const patched = new Map((raw as readonly Item[]).map((el) => [el.id, el]));
      for (const [id, patch] of moves) next.set(id, seenOf({ ...patched.get(id)!, ...patch } as Item));
      return moves;
    },
  };
};
