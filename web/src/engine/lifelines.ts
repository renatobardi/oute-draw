// Sequência (#415): o participante leva a linha de vida e as mensagens dele. O canvas não prende seta a linha, e
// presa ao quadrado a mensagem iria para o contorno dele; por isso quem anda junto se decide aqui, pela posição:
// a linha de vida que estava no meio do participante e, ponta por ponta, a mensagem que estava nessa linha. Só a
// largura acompanha: a altura de uma mensagem é a ordem dela no código. A linha de cada ponta se acha pela posição uma
// vez e fica guardada na memória da página (#577). Puro: sem DOM nem biblioteca.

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

type Seen = { x: number; y: number; width: number; height: number; version: number; points: string; ends: [number, number][]; cut: number; turns: [number, number] };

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
/** Quantos lugares uma leitura do desenho olha, no máximo: acima disso o desenho é hostil, e a peça fica como está. */
const MAX_LOOKS = 2e6;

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
  return { x: el.x, y: el.y, width: el.width, height: el.height, version: el.version, points: JSON.stringify(points), ends, cut: cutOf(el), turns: el.customData?.dsl?.k === "msg" ? turnsOf(el) : [0, 0] };
};

const same = (a: Seen, el: Item) => a.x === el.x && a.y === el.y && a.width === el.width && a.height === el.height && a.points === JSON.stringify(el.points ?? []);

/** Uma peça num lugar: o x e a altura pelos quais ela é procurada. */
type Spot<T> = { x: number; h: number; item: T };
/** As peças de um código em ordem de x e, no mesmo x, de altura; `first` e `last` dizem onde o lugar de cada uma começa e acaba. */
type Shelf<T> = { spots: Spot<T>[]; first: Int32Array; last: Int32Array };

/** Cópias do diagrama repetem o código (a posição diz qual é qual), e quem escreve no desenho repete quanto quiser. */
const shelve = <T>(entries: Iterable<[code: string, spot: Spot<T>]>) => {
  const lists = new Map<string, Spot<T>[]>();
  for (const [code, spot] of entries) {
    const list = lists.get(code);
    if (list) list.push(spot);
    else lists.set(code, [spot]);
  }
  const shelves = new Map<string, Shelf<T>>();
  for (const [code, spots] of lists) {
    spots.sort((p, q) => p.x - q.x || p.h - q.h);
    const [first, last] = [new Int32Array(spots.length), new Int32Array(spots.length)];
    for (let i = 0; i < spots.length; i++) first[i] = i && spots[i - 1].x === spots[i].x ? first[i - 1] : i;
    for (let i = spots.length - 1; i >= 0; i--) last[i] = i < spots.length - 1 && spots[i + 1].x === spots[i].x ? last[i + 1] : i;
    shelves.set(code, { spots, first, last });
  }
  return shelves;
};

export interface Lifelines {
  /** Os elementos que chegaram de fora: quem os mudou já levou o resto. */
  accept(elements: readonly unknown[]): void;
  /** O que ficou para trás desde a última vez, por id; vazio quando nenhum participante andou. */
  behind(elements: readonly unknown[]): Map<string, LifelinePatch>;
}

export const followLifelines = (): Lifelines => {
  let settled: Map<string, Seen> | null = null;
  // A linha de vida de cada ponta de cada mensagem, pelo id da peça. Fica na memória da página, não no desenho: com outro
  // diagrama por perto, a posição de uma ponta que chega atrasada não diz mais de que linha ela é.
  let bound = new Map<string, (string | null)[]>();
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
      const before = settled;
      settled = next;
      const lines = bound;
      bound = new Map();
      // Sem linha de vida não é sequência, e não há o que guardar.
      if (!lives.length) return moves;
      for (const el of [...tiles, ...lives, ...messages]) next.set(el.id, seenOf(el));

      const centre = (s: Seen) => s.x + s.width / 2;
      const bottomOf = (s: Seen) => s.y + s.height + s.cut;
      let looks = 0;
      // A mesma procura para o participante de uma linha e para a linha de uma ponta: do lugar (x) mais perto para o mais
      // longe, a até `reach`, e para no primeiro que tem peça na altura pedida. `above` pede a de maior altura até `h` (o
      // participante logo acima da linha); sem ele, a de menor altura a partir de `h` (a primeira linha que alcança a
      // ponta). Dois lugares à mesma distância: vale a melhor altura dos dois.
      const seek = <T>(shelf: Shelf<T> | undefined, x: number, reach: number, h: number, above: boolean): T | undefined => {
        if (!shelf) return undefined;
        const { spots, first, last } = shelf;
        const inPlace = (from: number, to: number) => {
          let [lo, hi] = [from, to + 1];
          while (lo < hi) {
            const mid = (lo + hi) >> 1;
            if (above ? spots[mid].h <= h : spots[mid].h < h) lo = mid + 1;
            else hi = mid;
          }
          return above ? (lo > from ? spots[lo - 1] : undefined) : lo <= to ? spots[lo] : undefined;
        };
        let [lo, hi] = [0, spots.length];
        while (lo < hi) {
          const mid = (lo + hi) >> 1;
          if (spots[mid].x < x) lo = mid + 1;
          else hi = mid;
        }
        for (let [left, right] = [lo - 1, lo]; ; ) {
          const toLeft = left >= 0 ? x - spots[left].x : Infinity;
          const toRight = right < spots.length ? spots[right].x - x : Infinity;
          const near = Math.min(toLeft, toRight);
          if (!(near <= reach) || ++looks > MAX_LOOKS) return undefined;
          let best: Spot<T> | undefined;
          if (toLeft === near) {
            best = inPlace(first[left], left);
            left = first[left] - 1;
          }
          if (toRight === near) {
            const other = inPlace(right, last[right]);
            if (other && (!best || (above ? other.h > best.h : other.h < best.h))) best = other;
            right = last[right] + 1;
          }
          if (best) return best.item;
        }
      };
      const reaches = (line: Seen, [x, y]: [number, number]) => Math.abs(line.x - x) <= REACH && y <= bottomOf(line) + NEAR;
      /** As linhas pelo lugar que têm em `seen`, para achar a que alcança um ponto: a mais perto em x e, no empate, a que acaba antes. */
      const shelfOf = (seen: Map<string, Seen>) =>
        shelve(lives.flatMap((life): [string, Spot<string>][] => {
          const at = seen.get(life.id);
          return at ? [[life.customData!.dsl!.id!, { x: at.x, h: bottomOf(at), item: life.id }]] : [];
        }));
      const lineAt = (shelf: Map<string, Shelf<string>>, code: unknown, [x, y]: [number, number]) => seek(shelf.get(code as string), x, REACH, y - NEAR, false) ?? null;
      const alive = new Set(lives.map((life) => life.id));

      // As linhas que esta página leva agora, com o participante dela, e de quanto.
      const led = new Map<string, number>();
      const stirred = !!before && tiles.some((tile) => {
        const was = before.get(tile.id);
        return was && !same(was, tile);
      });
      if (before && stirred) {
        const tilesWas = shelve(tiles.flatMap((tile): [string, Spot<{ tile: Item; was: Seen }>][] => {
          const was = before.get(tile.id);
          return was ? [[tile.customData!.dsl!.id!, { x: centre(was), h: was.y + was.height, item: { tile, was } }]] : [];
        }));
        for (const life of lives) {
          const was = before.get(life.id);
          if (!was) continue;
          // O participante de mesmo meio logo acima do topo da linha (cópia empilhada na vertical).
          const found = seek(tilesWas.get(life.customData!.dsl!.id!), was.x, NEAR, was.y + NEAR, true);
          if (!found) continue;
          const { tile, was: t0 } = found;
          const dx = tile.x + tile.width / 2 - centre(t0);
          const dy = tile.y + tile.height - (t0.y + t0.height);
          // O que o colaborador moveu, ele mesmo levou.
          if (remote.get(tile.id) === tile.version) continue;
          if (dx) led.set(life.id, dx);
          // Quem já andou junto (seleção, desfazer) fica como está.
          if ((!dx && !dy) || !same(was, life)) continue;
          const whole = life.height + was.cut - dy;
          const height = Math.max(SHORTEST, whole);
          const { cut: _old, ...dsl } = life.customData!.dsl!;
          moves.set(life.id, { x: life.x + dx, y: life.y + dy, height, points: [[0, 0], [0, height]], customData: { ...life.customData, dsl: whole < height ? { ...dsl, cut: whole - height } : dsl } });
        }
      }

      let linesWas: Map<string, Shelf<string>> | undefined;
      for (const message of before ? messages : []) {
        const was = before!.get(message.id);
        if (!was || !was.ends.length) continue;
        const now = next.get(message.id)!.ends;
        if (!now.length) continue;
        const { from, to } = message.customData!.dsl!;
        // A linha guardada de cada ponta, se alcançava a ponta onde esta página a tinha: a ponta que alguém levou para
        // longe da linha não é mais dela.
        const own = [0, 1].map((end) => {
          const id = lines.get(message.id)?.[end] ?? null;
          const line = id !== null && alive.has(id) ? before!.get(id) : undefined;
          return line && reaches(line, was.ends[end]) ? id : null;
        });
        // Ponta por ponta: a que mudou de largura já foi levada (seleção, desfazer, outra pessoa); a outra, que ninguém
        // tocou, ainda vai, com a linha dela: a guardada ou, sem ela, a que a posição diz. A mensagem pode ficar acima do
        // topo (o participante desceu).
        const shift = (end: 0 | 1) => {
          if (!led.size || Math.abs(now[end][0] - was.ends[end][0]) > EXACT) return 0;
          const line = own[end] ?? lineAt((linesWas ??= shelfOf(before!)), end ? to : from, was.ends[end]);
          return (line !== null && led.get(line)) || 0;
        };
        // Uma versão de fora com turno MENOR que o desta página numa ponta: quem a escreveu não viu a nossa escrita. A ponta
        // volta ao x que tinha aqui, e o turno ao maior. Só com a linha guardada dessa ponta, e só se ela não chegou junto
        // (uma versão antiga, um arquivo ou o código aplicado trazem a linha junto, e a ponta fica como veio). Restaurar uma
        // versão chega com turnos iguais ou maiores: o servidor mantém o maior de cada ponta (`RestoreTo`). Se a ponta já
        // está no x que tinha, só o turno sobe: sem isso a página perde o maior e não reconhece a escrita atrasada que ainda
        // vai chegar. Se esta página leva a linha nesta mesma leitura (soltou o botão com a versão de fora já no desenho),
        // a ponta vai com a linha.
        const had = was.turns;
        const turns = turnsOf(message);
        const arrived = remote.get(message.id) === message.version;
        const carried = [false, false];
        const lag = [0, 1].map((end): number | null => {
          const id = own[end];
          if (!arrived || turns[end] >= had[end] || id === null) return null;
          const [line, lineWas] = [next.get(id)!, before!.get(id)!];
          if (line.version !== lineWas.version && remote.get(id) === line.version) return null;
          const dx = led.get(id) ?? 0;
          carried[end] = dx !== 0;
          const off = was.ends[end][0] + dx - now[end][0];
          return Math.abs(off) > EXACT ? off : 0;
        });
        const shiftA = shift(0);
        // A autochamada volta à mesma linha: a ponta de chegada anda o que a de saída andou.
        const shiftB = from === to ? shiftA : shift(1);
        const a = lag[0] ?? shiftA;
        const b = lag[1] ?? shiftB;
        if (!a && !b && lag[0] === null && lag[1] === null) continue;
        // Um salto de um extremo ao outro não cabe num número: o desenho fica como está.
        if (!Number.isFinite(a) || !Number.isFinite(b) || !Number.isFinite(message.x + a)) continue;
        // O turno sobe um quando a ponta segue a linha agora; reposta, fica com o maior.
        const raised = (end: 0 | 1, shifted: number) =>
          shifted || carried[end] ? Math.min(MAX_TURN, Math.max(turns[end], had[end]) + 1) : lag[end] !== null ? Math.max(turns[end], had[end]) : turns[end];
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

      // A linha de cada ponta, para a próxima leitura: a que já era, enquanto existir. Nenhuma mensagem a troca: a que
      // chega de fora pode vir antes da linha dela, ou atrasada, e parar ao lado da linha de outro diagrama. Mensagem nova,
      // ponta sem linha ou de linha apagada: a linha que a posição diz.
      let linesNow: Map<string, Shelf<string>> | undefined;
      for (const message of messages) {
        const seen = next.get(message.id)!;
        if (!seen.ends.length) continue;
        const { from, to } = message.customData!.dsl!;
        bound.set(message.id, [0, 1].map((end) => {
          const id = lines.get(message.id)?.[end] ?? null;
          return id !== null && alive.has(id) ? id : lineAt((linesNow ??= shelfOf(next)), end ? to : from, seen.ends[end]);
        }));
      }
      return moves;
    },
  };
};
