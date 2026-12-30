// Sequência (#415): o participante leva a linha de vida e as mensagens dele. O canvas não prende seta a linha, e
// presa ao quadrado a mensagem iria para o contorno dele; por isso quem anda junto se decide aqui, pela posição:
// a linha de vida que estava no meio do participante e, ponta por ponta, a mensagem que estava nessa linha. Só a
// largura acompanha: a altura de uma mensagem é a ordem dela no código. Puro: sem DOM nem biblioteca.
//
// A amarra (#577). Duas pessoas que soltam dois participantes no mesmo instante escrevem a mesma mensagem, cada uma com
// uma ponta levada, e só uma das versões fica: a outra ponta se perde. Por isso quem leva uma ponta escreve, na própria
// mensagem, a amarra de cada ponta: a peça do participante dela, e a versão e o meio dele naquela hora
// (`dsl.tie = [id da mensagem, versão da mensagem, saída, chegada]`). A versão que fica diz então, de cada ponta, com
// que participante ela está em dia e onde ele estava. Se ele está mais adiante, a ponta ficou para trás e anda a
// diferença. A conta é feita quando a mensagem chega, quando o desenho abre e quando o participante anda nesta página:
// quem só vê o arrasto de outra pessoa não escreve. A amarra só vale na versão da mensagem em que foi escrita: quem mexe
// na mensagem depois (à mão, com a seleção, com o teclado, desfazendo, restaurando, aplicando o código) muda a versão, e
// daí em diante vale a posição, como antes. A cópia colada tem outro id, e para ela também vale a posição.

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
  customData?: { dsl?: { k?: string; id?: string; from?: string; to?: string; edge?: string; cut?: unknown; tie?: unknown } };
}

export type LifelinePatch = { x: number; y?: number; width?: number; height?: number; points?: [number, number][]; customData?: Item["customData"] };

type Seen = { x: number; y: number; width: number; height: number; points: string; ends: [number, number][]; cut: number; version: number };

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

/** A amarra de uma ponta: a peça do participante dela, e a versão e o meio dele quando a ponta foi posta em dia com ele. */
type Tie = readonly [tile: string, version: number, centre: number];
type Ties = [Tie | null, Tie | null];
const tieOf = (v: unknown): Tie | null => (Array.isArray(v) && typeof v[0] === "string" && Number.isFinite(v[1]) && Number.isFinite(v[2]) ? [v[0], v[1], v[2]] : null);
/** As amarras das duas pontas de uma mensagem, se valem: são da mensagem e da versão em que foram escritas. */
const tiesOf = (el: Item): Ties | null => {
  const tie = el.customData?.dsl?.tie;
  return Array.isArray(tie) && tie[0] === el.id && tie[1] === el.version ? [tieOf(tie[2]), tieOf(tie[3])] : null;
};

const centreOf = (box: { x: number; width: number }) => box.x + box.width / 2;

const seenOf = (el: Item): Seen => {
  const points = el.points ?? [];
  const ends = points.length > 1 ? [points[0], points[points.length - 1]].map(([px, py]): [number, number] => [el.x + px, el.y + py]) : [];
  return { x: el.x, y: el.y, width: el.width, height: el.height, points: JSON.stringify(points), ends, cut: cutOf(el), version: el.version };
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
  // De cada mensagem sem amarra, com que participante cada ponta estava em dia quando a página a viu na linha dele.
  // O arrasto de outra pessoa, que chega ainda no meio, não muda isso; a versão nova da mensagem, sim.
  let known = new Map<string, { version: number; ties: Ties }>();
  // O que chegou de fora desde a leitura anterior.
  const arriving = new Set<string>();
  return {
    accept(elements) {
      for (const el of elements as readonly Item[]) {
        remote.set(el.id, el.version);
        arriving.add(el.id);
      }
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
        known = new Map();
        arriving.clear();
        return moves;
      }
      for (const el of [...tiles, ...lives, ...messages]) next.set(el.id, seenOf(el));
      // Como o desenho estava na leitura anterior. Na primeira, como está: pela posição, abrir não muda nada.
      const opening = !settled;
      const then = settled ?? next;
      settled = next;

      // As peças de um código em ordem de x, para achar as que estão perto de um ponto sem comparar tudo com tudo: cópias
      // do diagrama repetem o código (a posição diz qual é qual), e quem escreve no desenho repete quanto quiser.
      let looks = MAX_LOOKS;
      type Spot<T> = { x: number; item: T };
      const shelve = <T>(spots: [code: string, spot: Spot<T>][]) => {
        const shelves = new Map<string, Spot<T>[]>();
        for (const [code, spot] of spots) {
          const shelf = shelves.get(code);
          if (shelf) shelf.push(spot);
          else shelves.set(code, [spot]);
        }
        for (const shelf of shelves.values()) shelf.sort((p, q) => p.x - q.x);
        return shelves;
      };
      /** Mostra a `see` cada peça de `code` a até `reach` de `x`, enquanto a leitura não passa do teto. */
      const around = <T>(shelves: Map<string, Spot<T>[]>, code: string, x: number, reach: number, see: (item: T, off: number) => void) => {
        const shelf = shelves.get(code) ?? [];
        let [low, high] = [0, shelf.length];
        while (low < high) {
          const mid = (low + high) >> 1;
          if (shelf[mid].x < x - reach) low = mid + 1;
          else high = mid;
        }
        for (let i = low; i < shelf.length && shelf[i].x <= x + reach && looks-- > 0; i++) see(shelf[i].item, Math.abs(shelf[i].x - x));
      };

      // 1. De quem é cada linha de vida: do participante que estava em cima dela. Ele a leva, se andou nesta página.
      type Line = { x: number; top: number; bottom: number; tile: Item; was: Seen; go: number; gone: boolean };
      const tilesThen = shelve(tiles.flatMap((tile): [string, Spot<{ tile: Item; was: Seen }>][] => {
        const was = then.get(tile.id);
        return was ? [[tile.customData!.dsl!.id!, { x: centreOf(was), item: { tile, was } }]] : [];
      }));
      const lines: [string, Spot<Line>][] = [];
      /** A linha de cada participante, pela peça dele. */
      const lineOf = new Map<string, Line>();
      // Cada linha é do participante que estava em cima dela: entre os que estão no mesmo meio (cópia empilhada na
      // vertical), o de baixo mais perto do topo da linha. E cada participante tem uma linha só, a que começa mais
      // perto dele: com dois exatamente no mesmo lugar, cada linha fica com um (o que ainda não tem linha vem antes), e
      // a linha que sobra não é de ninguém nesta leitura (o participante dela saiu de cima, no meio do arrasto de outra
      // pessoa, e o de outro diagrama, em coluna, já tem a dele).
      type Above = { tile: Item; was: Seen; gap: number };
      const above = new Map<Item, Above>();
      const owned = new Map<string, { life: Item; gap: number }>();
      for (const life of lives) {
        const was = then.get(life.id);
        if (!was) continue;
        const pick: { best?: Above } = {};
        around(tilesThen, life.customData!.dsl!.id!, was.x, NEAR, (t) => {
          const [gap, best] = [was.y - (t.was.y + t.was.height), pick.best];
          if (gap >= -NEAR && (!best || gap < best.gap || (gap === best.gap && owned.has(best.tile.id) && !owned.has(t.tile.id)))) pick.best = { ...t, gap };
        });
        const { best } = pick;
        if (!best || owned.get(best.tile.id)?.gap! <= best.gap) continue;
        owned.set(best.tile.id, { life, gap: best.gap });
        above.set(life, best);
      }
      for (const life of lives) {
        const best = above.get(life);
        if (!best || owned.get(best.tile.id)!.life !== life) continue;
        const code = life.customData!.dsl!.id!;
        const was = then.get(life.id)!;
        const { tile, was: t0 } = best;
        const dx = centreOf(tile) - centreOf(t0);
        const dy = tile.y + tile.height - (t0.y + t0.height);
        // O que o colaborador moveu, ele mesmo levou.
        const mine = remote.get(tile.id) !== tile.version;
        const line: Line = { x: was.x, top: was.y, bottom: was.y + was.height + was.cut, tile, was: t0, go: mine ? dx : 0, gone: !same(was, life) };
        lines.push([code, { x: was.x, item: line }]);
        lineOf.set(tile.id, line);
        // Quem já andou junto (seleção, desfazer) fica como está.
        if (!mine || (!dx && !dy) || line.gone) continue;
        const whole = life.height + was.cut - dy;
        const height = Math.max(SHORTEST, whole);
        const { cut: _old, ...dsl } = life.customData!.dsl!;
        const patch = { x: life.x + dx, y: life.y + dy, height, points: [[0, 0], [0, height]] as [number, number][], customData: { ...life.customData, dsl: whole < height ? { ...dsl, cut: whole - height } : dsl } };
        // Um salto que não cabe num número: a linha fica como está.
        if ([patch.x, patch.y, height].every(Number.isFinite)) moves.set(life.id, patch);
      }
      const linesThen = shelve(lines);
      /**
       * A linha em que um ponto estava, das que alcançam a altura dele. Antes a que cobre essa altura; das que só a
       * alcançam por começar mais abaixo (o participante desceu, ou é a de outro diagrama, em coluna), a que começa mais
       * perto. Depois a mais perto na largura. Entre duas à mesma distância (cópias empilhadas), a que ficou parada vem
       * antes da que mudou de lugar nesta leitura (quem a mudou levou as pontas dela), e depois a que acaba antes.
       */
      const lineAt = (code: string, [x, y]: readonly [number, number]) => {
        const pick: { line?: Line; off: number; under: number } = { off: 0, under: 0 };
        around(linesThen, code, x, REACH, (line, off) => {
          if (y > line.bottom + NEAR) return;
          const under = Math.max(0, line.top - y);
          const held = pick.line;
          if (!held || (under !== pick.under ? under < pick.under : off !== pick.off ? off < pick.off : line.gone !== held.gone ? held.gone : line.bottom < held.bottom)) Object.assign(pick, { line, off, under });
        });
        return pick.line;
      };

      // 2. Ponta por ponta: o quanto ela anda, e a amarra com que fica.
      const tileOf = new Map(tiles.map((tile) => [tile.id, tile]));
      /** O participante que andou para o lado nesta página, desde a leitura anterior. */
      const led = (id: string) => {
        const [tile, stood] = [tileOf.get(id), then.get(id)];
        return !!tile && !!stood && remote.get(id) !== tile.version && centreOf(stood) !== centreOf(tile);
      };
      const knew = known;
      known = new Map();
      type Plan = { by: number; tie: Tie | null; cut?: boolean };
      for (const message of messages) {
        const now = next.get(message.id)!.ends;
        if (!now.length) continue;
        const was = then.get(message.id);
        const { from, to } = message.customData!.dsl!;
        const tied = tiesOf(message);
        const arrived = opening || arriving.has(message.id);
        const memo = knew.get(message.id)?.version === message.version ? knew.get(message.id)! : { version: message.version, ties: [null, null] as Ties };
        known.set(message.id, memo);
        const plan = (end: 0 | 1): Plan => {
          const code = (end ? to : from)!;
          const tie = tied?.[end];
          const tile = tie && tileOf.get(tie[0]);
          if (tile && tile.customData!.dsl!.id === code) {
            // Amarrada: o participante dela está mais adiante do que a amarra diz, e a ponta anda a diferença. A conta
            // se faz quando a mensagem chega e quando ele anda aqui. O participante mais antigo que a amarra ainda vai chegar.
            const lag = centreOf(tile) - tie[2];
            if (!lag || tile.version < tie[1] || !(arrived || led(tile.id))) return { by: 0, tie };
            // Como pela posição, só vai a ponta que a linha dele alcança.
            const line = lineOf.get(tile.id);
            if (line && now[end][1] <= line.bottom + NEAR) return { by: lag, tie: [tile.id, tile.version, centreOf(tile)] };
            // A que fica para trás quando ele anda nesta página não é mais dele: a amarra sai, e vale a posição.
            return led(tile.id) ? { by: 0, tie: null, cut: true } : { by: 0, tie };
          }
          // Sem amarra, pela posição: a ponta parada desde a leitura anterior, na linha em que estava. A que mudou de
          // largura já foi levada (seleção, desfazer, outra pessoa).
          if (!was?.ends.length || Math.abs(now[end][0] - was.ends[end][0]) > EXACT) return { by: 0, tie: null };
          // A linha do participante com que a página já viu a ponta, enquanto a alcança; senão, a que a posição diz.
          const [x, y] = was.ends[end];
          const before = memo.ties[end];
          const own = before && lineOf.get(before[0]);
          const line = own && Math.abs(own.x - x) <= REACH && y <= own.bottom + NEAR ? own : lineAt(code, [x, y]);
          // Vai com o participante que andou nesta página, e fica em dia com ele.
          if (line?.go) return { by: line.go, tie: [line.tile.id, line.tile.version, centreOf(line.tile)] };
          // A que fica: a amarra diz com que participante ela estava em dia, e onde ele estava, desde a primeira vez que
          // a página a viu na linha dele. Se ele andou aqui e ela ficou, não é mais dele.
          const kept = before && !led(before[0]) ? before : null;
          const stays: Tie | null = kept ?? (line ? [line.tile.id, line.was.version, centreOf(line.was)] : null);
          // Só guarda o que viu com a mensagem parada: na leitura em que ela muda, a linha de antes pode não ser mais a dela.
          if (was.version === message.version) memo.ties[end] = stays;
          return { by: 0, tie: stays };
        };
        const first = plan(0);
        // A autochamada volta à mesma linha: a ponta de chegada anda o que a de saída andou.
        const second = from === to ? first : plan(1);
        const [a, b] = [first.by, second.by];
        const customData = { ...message.customData, dsl: { ...message.customData!.dsl!, tie: [message.id, message.version + 1, first.tie, second.tie] } };
        if (!a && !b) {
          // Nada anda: só se escreve a amarra que saiu.
          if (first.cut || second.cut) moves.set(message.id, { x: message.x, customData });
          continue;
        }
        const points = message.points!;
        const local = points.map(([px, py], i): [number, number] => [px + ((b - a) * i) / (points.length - 1), py]);
        let [left, right] = [0, 0];
        for (const [px] of local) [left, right] = [Math.min(left, px), Math.max(right, px)];
        const patch = { x: message.x + a, width: right - left, points: local, customData };
        // Um salto de um extremo ao outro não cabe num número: a mensagem fica como está.
        if (![patch.x, patch.width].every(Number.isFinite)) continue;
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
      arriving.clear();
      return moves;
    },
  };
};
