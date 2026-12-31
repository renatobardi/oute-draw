// A troca de trechos dentro de um bloco de texto (issue #519): só o que o texto novo mudou em relação à leitura é
// mexido no texto gravado. O que está entre duas trocas, o espaço das pontas que o Markdown não devolve e a formatação
// que ele escreve de outro jeito ficam como estão gravados, e o que alguém digita ali ao mesmo tempo fica onde digitou.
//
// São três textos: o gravado, a leitura dele e o texto novo. O que mudou se acha entre a leitura e o texto novo; onde
// isso fica no gravado se acha entre o gravado e a leitura, sem contar a formatação. O `updateYFragment` do editor, que
// a gravação do texto inteiro usa, reescreve tudo entre a primeira e a última diferença do bloco.
//
// O que nenhum `old` citou (quoted.ts) fica no lugar nos três: a diferença é procurada entre uma letra dessas e a
// seguinte, e o que sairia do gravado sem ter sido citado faz a troca ser recusada.
import type { JSONContent } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import { updateYFragment } from "@tiptap/y-tiptap";
import * as Y from "yjs";

import { align, attrsKey, keyOf, meta, NotKept } from "./mergeDocument.ts";
import type { Quoted } from "./quoted.ts";

/** O lugar de um nó que não é texto (uma quebra de linha), numa posição só. */
const NODE = "\uFFFC";

/** Um bloco de texto, posição a posição: uma por unidade UTF-16 do texto, e uma por nó que não é texto. */
interface Line {
  text: string;
  /** A formatação de cada posição. Sem ela (o gravado), só o texto conta. */
  marks: string[] | null;
  /** A chave do nó de cada posição que não é texto. */
  nodes: Map<number, string>;
}

/** Um pedaço do bloco gravado: um trecho de um texto do Yjs com uma formatação só, ou um nó. */
interface Run {
  from: number;
  length: number;
  child: Y.XmlText | Y.XmlElement;
  /** A posição dentro do texto do Yjs. */
  at: number;
  attrs: Record<string, unknown> | null;
}

/** Um pedaço do texto novo: texto com uma formatação só, ou um nó. */
interface Part {
  from: number;
  node: PMNode;
}

/**
 * A formatação de uma posição, como um número curto: a mesma dá o mesmo número. A chave inteira leva o endereço do link,
 * que, repetido em cada palavra dele, encheria a memória.
 */
const formats = new Map<string, string>();
const marksKey = (marks: readonly { type: string | { name: string }; attrs?: object | null }[] | undefined) => {
  const long = (marks ?? [])
    .map((m) => `${typeof m.type === "string" ? m.type : m.type.name}{${attrsKey(m.attrs)}}`)
    .sort()
    .join();
  let short = formats.get(long);
  if (short === undefined) formats.set(long, (short = String(formats.size)));
  return short;
};

/** A chave de um nó que não é texto: o tipo e os atributos. A formatação dele o gravado não guarda. */
const nodeKey = (type: string | undefined, attrs: object | undefined) => keyOf({ type, attrs: attrs as Record<string, unknown> | undefined });

const readLine = (content: readonly JSONContent[]): Line => {
  const line: Line = { text: "", marks: [], nodes: new Map() };
  for (const node of content) {
    if (node.type === "text") {
      const key = marksKey(node.marks as { type: string; attrs?: object }[] | undefined);
      for (let i = 0; i < (node.text ?? "").length; i++) (line.marks as string[]).push(key);
      line.text += node.text ?? "";
    } else {
      line.nodes.set(line.text.length, nodeKey(node.type, node.attrs));
      (line.marks as string[]).push("");
      line.text += NODE;
    }
  }
  return line;
};

const freshLine = (node: PMNode): Line & { parts: Part[] } => {
  const line: Line & { parts: Part[] } = { text: "", marks: [], nodes: new Map(), parts: [] };
  node.forEach((child) => {
    line.parts.push({ from: line.text.length, node: child });
    if (child.isText) {
      const key = marksKey(child.marks);
      for (let i = 0; i < (child.text ?? "").length; i++) (line.marks as string[]).push(key);
      line.text += child.text ?? "";
    } else {
      line.nodes.set(line.text.length, nodeKey(child.type.name, child.attrs));
      (line.marks as string[]).push("");
      line.text += NODE;
    }
  });
  return line;
};

const storedLine = (y: Y.XmlElement): Line & { runs: Run[] } => {
  const line: Line & { runs: Run[] } = { text: "", marks: null, nodes: new Map(), runs: [] };
  for (const child of y.toArray() as (Y.XmlText | Y.XmlElement)[]) {
    if (!(child instanceof Y.XmlText)) {
      line.nodes.set(line.text.length, nodeKey(child.nodeName, child.getAttributes()));
      line.runs.push({ from: line.text.length, length: 1, child, at: 0, attrs: null });
      line.text += NODE;
      continue;
    }
    let at = 0;
    for (const op of child.toDelta() as { insert: unknown; attributes?: Record<string, unknown> }[]) {
      const length = typeof op.insert === "string" ? op.insert.length : 1;
      // O que está embutido no texto e não é texto ocupa uma posição, como um nó sem igual.
      if (typeof op.insert !== "string") line.nodes.set(line.text.length, "!");
      line.runs.push({ from: line.text.length, length, child, at, attrs: op.attributes ?? null });
      line.text += typeof op.insert === "string" ? op.insert : NODE;
      at += length;
    }
  }
  return line;
};

/** Letra, número ou `_`: o que anda junto numa palavra. Acima de U+2000 (pontuação, ideogramas) cada um vale por si. */
const inWord = (c: number) => (c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 95 || (c >= 0xc0 && c < 0x2000 && c !== 0xd7 && c !== 0xf7);

/** As palavras e os sinais de um bloco, na ordem: a chave de cada um e onde começa. */
const tokensOf = ({ text, marks, nodes }: Line) => {
  const keys: string[] = [];
  const from: number[] = [];
  for (let i = 0; i < text.length; ) {
    const start = i;
    const c = text.charCodeAt(i);
    if (c === 0xfffc && nodes.has(i)) {
      i++;
      keys.push(`\u0000${nodes.get(i - 1)}`);
    } else {
      if (inWord(c)) {
        i++;
        while (i < text.length && inWord(text.charCodeAt(i)) && (!marks || marks[i] === marks[start])) i++;
      } else if (c >= 0xd800 && c < 0xdc00 && i + 1 < text.length && (!marks || marks[i + 1] === marks[start])) i += 2;
      else i++;
      keys.push(marks ? `${marks[start]}\u0001${text.slice(start, i)}` : text.slice(start, i));
    }
    from.push(start);
  }
  from.push(text.length);
  return { keys, from };
};

/** O que uma troca pode gastar comparando: acima disso o bloco não é comparado, e a troca é recusada. */
const budget = { cells: 0, steps: 0 };
/** Começa a conta de uma troca. */
export const startComparing = () => {
  Object.assign(budget, { cells: 2_000_000, steps: 10_000_000 });
  formats.clear();
};

type Same = (i: number, j: number) => boolean;
type Pairs = [number, number][];

/** A maior sequência comum de um trecho pequeno, pela tabela inteira. */
const byTable = (same: Same, a0: number, a1: number, b0: number, b1: number, pairs: Pairs) => {
  const [n, m] = [a1 - a0, b1 - b0];
  const width = m + 1;
  const best = new Uint16Array((n + 1) * width);
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--) best[i * width + j] = same(a0 + i, b0 + j) ? best[(i + 1) * width + j + 1] + 1 : Math.max(best[(i + 1) * width + j], best[i * width + j + 1]);
  for (let i = 0, j = 0; i < n && j < m; ) {
    if (same(a0 + i, b0 + j)) pairs.push([a0 + i++, b0 + j++]);
    else if (best[(i + 1) * width + j] >= best[i * width + j + 1]) i++;
    else j++;
  }
};

/** A menor mudança entre dois trechos grandes e parecidos (Myers): `false` quando passa do que se pode gastar. */
const bySteps = (same: Same, a0: number, a1: number, b0: number, b1: number, pairs: Pairs): boolean => {
  const [n, m] = [a1 - a0, b1 - b0];
  const most = Math.min(n + m, 2_000);
  const zero = most + 1;
  const reach = new Int32Array(2 * most + 3);
  const before: Int32Array[] = [];
  for (let d = 0; d <= most; d++) {
    before.push(reach.slice(zero - d - 1, zero + d + 2));
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && reach[zero + k - 1] < reach[zero + k + 1]) ? reach[zero + k + 1] : reach[zero + k - 1] + 1;
      let y = x - k;
      const start = x;
      while (x < n && y < m && same(a0 + x, b0 + y)) [x, y] = [x + 1, y + 1];
      budget.steps -= x - start + 1;
      reach[zero + k] = x;
      if (x < n || y < m) continue;
      for (let back = d; back > 0; back--) {
        const was = before[back];
        const diagonal = x - y;
        const from = diagonal === -back || (diagonal !== back && was[diagonal - 1 + back + 1] < was[diagonal + 1 + back + 1]) ? diagonal + 1 : diagonal - 1;
        const fromX = was[from + back + 1];
        const landed = from === diagonal + 1 ? fromX : fromX + 1;
        while (x > landed) pairs.push([a0 + --x, b0 + --y]);
        [x, y] = [fromX, fromX - from];
      }
      while (x > 0) pairs.push([a0 + --x, b0 + --y]);
      return true;
    }
    if (budget.steps < 0) return false;
  }
  return false;
};

/** Os pares de iguais de um trecho sem âncora: `false` quando não dá para comparar. */
const within = (same: Same, a0: number, a1: number, b0: number, b1: number, pairs: Pairs): boolean => {
  while (a0 < a1 && b0 < b1 && same(a0, b0)) pairs.push([a0++, b0++]);
  while (a0 < a1 && b0 < b1 && same(a1 - 1, b1 - 1)) pairs.push([--a1, --b1]);
  if (a0 === a1 || b0 === b1) return true;
  const cells = (a1 - a0) * (b1 - b0);
  if (cells <= budget.cells) {
    budget.cells -= cells;
    byTable(same, a0, a1, b0, b1, pairs);
    return true;
  }
  return budget.steps > 0 && bySteps(same, a0, a1, b0, b1, pairs);
};

/** `true` quando a posição `i` de `a` é a mesma coisa que a `j` de `b`. */
const sameAt =
  (a: Line, b: Line): Same =>
  (i, j) => {
    const c = a.text.charCodeAt(i);
    if (c !== b.text.charCodeAt(j)) return false;
    if (a.marks && b.marks && a.marks[i] !== b.marks[j]) return false;
    return c !== 0xfffc || a.nodes.get(i) === b.nodes.get(j);
  };

const hasNode = ({ nodes }: Line, from: number, to: number) => {
  for (let i = from; i < to; i++) if (nodes.has(i)) return true;
  return false;
};

/** A metade de um caractere de duas unidades não muda sozinha: a mudança leva o par. */
const whole = (a: Line, b: Line, [a0, a1, b0, b1]: [number, number, number, number]): [number, number, number, number] => {
  const low = (text: string, i: number) => i > 0 && i < text.length && (text.charCodeAt(i) & 0xfc00) === 0xdc00 && (text.charCodeAt(i - 1) & 0xfc00) === 0xd800;
  if (low(a.text, a0) || low(b.text, b0)) [a0, b0] = [a0 - 1, b0 - 1];
  if (low(a.text, a1) || low(b.text, b1)) [a1, b1] = [a1 + 1, b1 + 1];
  return [a0, a1, b0, b1];
};

/**
 * O que não é igual entre dois blocos, em posições: `[de, até)` no primeiro e no segundo, na ordem. Primeiro por
 * palavras, com as únicas dos dois lados de âncora; depois, dentro do que sobrou, posição a posição. `where` é a recusa
 * de quando o bloco é grande demais para comparar e os dois lados ainda têm palavras em comum.
 */
const differences = (a: Line, b: Line, where: NotKept["where"]): [number, number, number, number][] => {
  const [ta, tb] = [tokensOf(a), tokensOf(b)];
  const gaps: [number, number, number, number][] = [];
  const pairs: Pairs = [];
  align(ta.keys, tb.keys, [0, ta.keys.length, 0, tb.keys.length], gaps, pairs);
  const sameToken: Same = (i, j) => ta.keys[i] === tb.keys[j];
  for (const [a0, a1, b0, b1] of gaps) {
    if (within(sameToken, a0, a1, b0, b1, pairs)) continue;
    // Sem como comparar: se nenhuma palavra é dos dois lados, tudo mudou mesmo; senão, não se sabe o que ficou.
    const words = new Set<string>();
    for (let i = a0; i < a1; i++) if (inWord(ta.keys[i].charCodeAt(ta.keys[i].length - 1))) words.add(ta.keys[i]);
    for (let j = b0; j < b1; j++) if (words.has(tb.keys[j])) throw new NotKept(where);
  }
  pairs.sort(([x], [y]) => x - y);
  pairs.push([ta.keys.length, tb.keys.length]);
  const out: [number, number, number, number][] = [];
  const same = sameAt(a, b);
  let [i0, j0] = [0, 0];
  for (const [i, j] of pairs) {
    if (i > i0 || j > j0) {
      // Dentro das palavras que mudaram, posição a posição.
      const [a0, a1, b0, b1] = [ta.from[i0], ta.from[i], tb.from[j0], tb.from[j]];
      // Onde entra ou sai uma quebra de linha, não: uma letra que sobrasse por acaso partiria o texto em volta dela.
      const inner: Pairs = [];
      if (hasNode(a, a0, a1) || hasNode(b, b0, b1) || !within(same, a0, a1, b0, b1, inner)) inner.length = 0;
      inner.sort(([x], [y]) => x - y);
      inner.push([a1, b1]);
      let [x0, y0] = [a0, b0];
      for (const [x, y] of inner) {
        if (x > x0 || y > y0) out.push(whole(a, b, [x0, x, y0, y]));
        [x0, y0] = [x + 1, y + 1];
      }
    }
    [i0, j0] = [i + 1, j + 1];
  }
  return out;
};

/** Onde cada posição de um bloco de texto está no Markdown (quoted.ts); -1 no que não se achou. */
const placesOf = (nodes: readonly (JSONContent | PMNode)[], quoted: Quoted): number[] => {
  const out: number[] = [];
  for (const node of nodes) for (const position of quoted.trace.of(node) ?? [-1]) out.push(position);
  return out;
};

/** Um trecho de um bloco, com as posições dele contadas do começo. */
const part = (line: Line, from: number, to: number): Line => {
  const nodes = new Map<number, string>();
  for (const [position, key] of line.nodes) if (position >= from && position < to) nodes.set(position - from, key);
  return { text: line.text.slice(from, to), marks: line.marks?.slice(from, to) ?? null, nodes };
};

/** Um espaço gravado que nenhum `old` citou: onde ele está, e onde o Markdown novo o escreve. */
interface Wall {
  from: number;
  to: number;
  moved: number;
}

/** Uma mudança: `[r1, r2)` da leitura vira `[f1, f2)` do texto novo, e no gravado não sai de `[low, high]`. */
type Change = [r1: number, r2: number, f1: number, f2: number, low: number, high: number];

/**
 * O que mudou entre a leitura e o texto novo de um bloco. O que nenhum `old` citou fica onde está nos dois: a diferença
 * é procurada só entre uma coisa dessas e a seguinte, e um texto repetido ao lado do trecho não é trocado por engano.
 * Os espaços que o gravado tem e ninguém citou são paredes, também os que a leitura de um dos textos perde: nenhuma
 * mudança os atravessa, e o que uma troca põe não vai para o outro lado deles com o que outra tirou.
 */
const changesOf = (seen: Line, wanted: Line, read: readonly number[], fresh: readonly number[], quoted: Quoted, walls: readonly Wall[], starts: Int32Array) => {
  const there = new Map<number, number>();
  fresh.forEach((position, j) => position >= 0 && there.set(position, j));
  const out: Change[] = [];
  let [i0, j0, low, w] = [0, 0, 0, 0];
  const upTo = (i1: number, j1: number, high = starts[seen.text.length]) => {
    if (i1 > i0 || j1 > j0)
      for (const [a0, a1, b0, b1] of differences(part(seen, i0, i1), part(wanted, j0, j1), "text")) out.push([a0 + i0, a1 + i0, b0 + j0, b1 + j0, low, high]);
  };
  /** Passa pelas paredes que ficam antes da posição gravada `before`. */
  const cross = (before: number) => {
    for (; w < walls.length && walls[w].to <= before; w++) {
      const { from, to, moved } = walls[w];
      let left = i0;
      while (left < seen.text.length && starts[left] < from) left++;
      let right = left;
      while (right < seen.text.length && starts[right] < to) right++;
      let until = j0;
      while (until < wanted.text.length && fresh[until] < moved) until++;
      upTo(left, until, from);
      // O próprio espaço, quando o texto novo ainda o mostra, não entra na comparação.
      while (until < wanted.text.length && fresh[until] === moved) until++;
      [i0, j0, low] = [right, until, to];
    }
  };
  read.forEach((position, i) => {
    cross(starts[i]);
    if (position < 0 || quoted.cited(position)) return;
    const j = there.get(quoted.moved[position]);
    if (j === undefined || j < j0 || seen.text[i] !== wanted.text[j]) return;
    // A formatação do espaço a leitura do Markdown decide pelos vizinhos, e não muda o que é.
    if (!/\s/.test(seen.text[i]) && (seen.marks?.[i] !== wanted.marks?.[j] || seen.nodes.get(i) !== wanted.nodes.get(j))) return;
    upTo(i, j);
    [i0, j0] = [i + 1, j + 1];
  });
  cross(starts[seen.text.length]);
  upTo(seen.text.length, wanted.text.length);
  return out;
};

/** `true` quando os dois blocos têm o mesmo, posição a posição. */
const equal = (a: Line, b: Line) => {
  if (a.text !== b.text) return false;
  const same = sameAt(a, b);
  for (let i = 0; i < a.text.length; i++) if (!same(i, i)) return false;
  return true;
};

/** A formatação de um texto novo, como o editor a guarda. Nenhuma marca do documento convive com outra do mesmo tipo. */
const attributesOf = (node: PMNode): Record<string, unknown> => Object.fromEntries(node.marks.map((m) => [m.type.name, m.attrs]));

/** Um lugar num texto do Yjs. */
interface Spot {
  text: Y.XmlText;
  at: number;
}

interface TextEdit {
  put: [at: number, text: string, attributes: Record<string, unknown>][];
  cut: [at: number, length: number][];
}

/**
 * Põe e tira de um texto do Yjs, numa passada para cada coisa: uma chamada por mudança andaria o texto desde o começo
 * a cada uma, quando ele tem formatação. Primeiro tudo o que entra, depois o que sai, já no lugar para onde foi.
 */
const write = (text: Y.XmlText, put: TextEdit["put"], cut: TextEdit["cut"]) => {
  const delta: Record<string, unknown>[] = [];
  let at = 0;
  for (const [place, insert, attributes] of put) {
    if (place > at) delta.push({ retain: place - at });
    delta.push({ insert, attributes });
    at = place;
  }
  if (delta.length) text.applyDelta(delta);

  const removal: Record<string, unknown>[] = [];
  /** Onde a passada está no texto, quantas entradas ficaram para trás, e quanto entrou e saiu antes dali. */
  let [done, k, added, removed] = [0, 0, 0, 0];
  for (const [start, length] of cut) {
    for (let from = start; from < start + length; ) {
      while (k < put.length && put[k][0] <= from) added += put[k++][1].length;
      const to = Math.min(start + length, k < put.length ? put[k][0] : start + length);
      const place = from + added - removed;
      if (place > done) removal.push({ retain: place - done });
      removal.push({ delete: to - from });
      done = place;
      removed += to - from;
      from = to;
    }
  }
  if (removal.length) text.applyDelta(removal);
};

/**
 * Leva o bloco de texto gravado em `y` ao texto novo, mexendo só no que mudou entre a leitura (`read`) e ele. Roda
 * dentro de uma transação. `gone` recebe o que foi apagado do gravado, com a formatação que tinha.
 *
 * O texto que entra fica no lugar do que saiu, e leva a formatação que o texto novo lhe dá. Recusa (`NotKept`) o que
 * não dá para fazer sem escrever de novo o que a troca não citou: uma quebra de linha posta no meio de um texto ou
 * tirada de entre dois ("break": no Yjs o texto de cada lado da quebra é um, e juntar ou partir é escrever de novo), e o
 * bloco grande demais para comparar ("text"). Recusa também tirar do gravado o que nenhum `old` citou ("uncited"); o
 * espaço que nenhum citou fica onde está.
 */
export const mergeText = (doc: Y.Doc, y: Y.XmlElement, read: JSONContent, fresh: PMNode, quoted: Quoted, gone?: (nodes: JSONContent[]) => void) => {
  const seen = readLine(read.content ?? []);
  const wanted = freshLine(fresh);
  if (equal(seen, wanted)) return;
  const freshAt = placesOf(fresh.children, quoted);
  const readAt = placesOf(read.content ?? [], quoted);
  const stored = storedLine(y);

  // Onde cada posição lida está no gravado: a formatação não conta, que a leitura a escreve de outro jeito.
  const place = new Int32Array(seen.text.length).fill(-1);
  {
    const plain = { ...seen, marks: null };
    let [s0, r0] = [0, 0];
    for (const [s1, s2, r1, r2] of [...differences(stored, plain, "text"), [stored.text.length, stored.text.length, plain.text.length, plain.text.length]]) {
      for (let s = s0, r = r0; s < s1 && r < r1; s++, r++) place[r] = s;
      [s0, r0] = [s2, r2];
    }
  }

  /**
   * Cada posição gravada foi citada por um `old`. A que a leitura não mostra (um espaço no fim) vai pelas vizinhas que
   * ela mostra: citada quando as duas são.
   */
  const cited = new Uint8Array(stored.text.length);
  {
    const shownAt = new Int32Array(stored.text.length).fill(-1);
    place.forEach((s, r) => s >= 0 && (shownAt[s] = r));
    const next = new Uint8Array(stored.text.length + 1).fill(1);
    for (let s = stored.text.length - 1; s >= 0; s--) next[s] = shownAt[s] >= 0 ? Number(quoted.cited(readAt[shownAt[s]])) : next[s + 1];
    let last = 1;
    for (let s = 0; s < stored.text.length; s++) {
      if (shownAt[s] >= 0) cited[s] = last = next[s];
      else cited[s] = last && next[s];
    }
  }

  /**
   * Onde o Markdown escreve cada espaço gravado, ou -1. O que a leitura do Markdown descarta ele também escreve, ao
   * lado de uma quebra de linha (e depois da marca do título, do item e da citação): é o que está junto da letra, ou da
   * quebra, ao lado dele.
   */
  const written = new Int32Array(stored.text.length).fill(-1);
  {
    const paired = new Int32Array(stored.text.length).fill(-1);
    place.forEach((s, r) => s >= 0 && (paired[s] = r));
    const blank = (position: number) => quoted.read[position] === " " || quoted.read[position] === "\t";
    for (let a = 0; a < stored.text.length; a++) {
      if (!/\s/.test(stored.text[a])) continue;
      if (paired[a] >= 0) {
        written[a] = readAt[paired[a]];
        continue;
      }
      let b = a;
      while (b < stored.text.length && paired[b] < 0 && /\s/.test(stored.text[b])) b++;
      const [left, right] = [a > 0 ? paired[a - 1] : -1, b < stored.text.length ? paired[b] : -1];
      // Junto de um espaço que a leitura mostra, são um com ele.
      if (!(left >= 0 && /\s/.test(seen.text[left])) && !(right >= 0 && /\s/.test(seen.text[right]))) {
        const after = left >= 0 && !seen.nodes.has(left);
        const beside = after ? left : right;
        const start = beside < 0 || readAt[beside] < 0 ? -1 : after ? readAt[beside] + 1 : readAt[beside] - (b - a);
        let fits = start >= 0;
        for (let k = 0; fits && k < b - a; k++) fits = blank(start + k);
        if (fits) for (let k = 0; k < b - a; k++) written[a + k] = start + k;
      }
      a = b - 1;
    }
  }

  const runAt = (position: number) => {
    let [lo, hi] = [0, stored.runs.length - 1];
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (stored.runs[mid].from <= position) lo = mid;
      else hi = mid - 1;
    }
    return stored.runs[lo];
  };
  /** O texto do Yjs em que a posição gravada está, e onde; `null` no que não é texto. */
  const textAt = (position: number): Spot | null => {
    if (position < 0 || position >= stored.text.length) return null;
    const run = runAt(position);
    return run.child instanceof Y.XmlText ? { text: run.child, at: run.at + position - run.from } : null;
  };

  /**
   * Para cada posição lida, onde no gravado termina o que vem antes dela e onde começa o que vem a partir dela. O espaço
   * que a leitura não mostra e está junto de um que ela mostra (dois numa célula, mostrados como um) é parte dele: sai
   * ou fica com ele.
   */
  const ends = new Int32Array(seen.text.length + 1);
  const starts = new Int32Array(seen.text.length + 1).fill(stored.text.length);
  {
    const paired = new Uint8Array(stored.text.length);
    for (const s of place) if (s >= 0) paired[s] = 1;
    const hidden = (s: number) => paired[s] === 0 && /\s/.test(stored.text[s]);
    for (let r = 0; r < seen.text.length; r++) {
      let [first, end] = [place[r], place[r] + 1];
      if (first >= 0 && /\s/.test(seen.text[r])) {
        while (hidden(first - 1)) first--;
        while (hidden(end)) end++;
      }
      starts[r] = first;
      ends[r + 1] = first >= 0 ? end : ends[r];
    }
    for (let r = seen.text.length - 1; r >= 0; r--) if (starts[r] < 0) starts[r] = starts[r + 1];
  }

  const walls: Wall[] = [];
  written.forEach((position, s) => {
    if (position < 0 || quoted.cited(position)) return;
    // O par que o Markdown escreve como um só (o espaço duplo de uma célula) é uma parede só.
    const pair = (at: number) => written[at] < 0 && /\s/.test(stored.text[at] ?? "");
    let [from, to] = [s, s + 1];
    while (pair(from - 1)) from--;
    while (pair(to)) to++;
    walls.push({ from, to, moved: quoted.moved[position] });
  });

  /** Os pedaços do texto novo de `from` até `to`. */
  const partsOf = (from: number, to: number) => {
    let [lo, hi] = [0, wanted.parts.length - 1];
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (wanted.parts[mid].from <= from) lo = mid;
      else hi = mid - 1;
    }
    const out: { node: PMNode; text: string | null }[] = [];
    for (let k = lo; from < to && k < wanted.parts.length && wanted.parts[k].from < to; k++) {
      const { node } = wanted.parts[k];
      const end = k + 1 < wanted.parts.length ? wanted.parts[k + 1].from : wanted.text.length;
      out.push({ node, text: node.isText ? wanted.text.slice(Math.max(wanted.parts[k].from, from), Math.min(end, to)) : null });
    }
    return out;
  };

  // O plano inteiro antes de mexer: o que não dá para fazer é recusado com o documento como estava.
  const planned = (walls: readonly Wall[]) => changesOf(seen, wanted, readAt, freshAt, quoted, walls, starts).map(([r1, r2, f1, f2, low, high]) => {
    // A linha nova que entra é ela mesma um limite: pode ir antes do espaço que a leitura não mostra, que fica na linha
    // de baixo. Pôr a quebra depois dele partiria o texto gravado.
    const opens = f2 > f1 && wanted.nodes.has(f2 - 1);
    // O que só o gravado tem, ao lado do que mudou, fica. No começo do bloco ou depois de uma quebra, o que entra vai
    // depois do que a leitura não mostra; no resto, logo depois do que ficou antes. Sempre do lado das paredes em que
    // está no Markdown.
    const bounded = (r1 === 0 || seen.nodes.has(r1 - 1)) && !opens;
    let from = bounded || r1 < r2 ? starts[r1] : ends[r1];
    let to = r1 < r2 ? ends[r2] : from;
    [from, to] = [Math.max(opens ? 0 : low, Math.min(from, high)), Math.max(opens ? 0 : low, Math.min(to, high))];
    // O que nenhum `old` citou não sai: o espaço fica onde está, e o resto é recusado.
    for (let s = from; s < to; s++) if (!cited[s] && !/\s/.test(stored.text[s])) throw new NotKept("uncited");
    const parts = partsOf(f1, f2);
    const [leftText, rightText] = [textAt(from - 1), textAt(to)];
    const breaks = parts.some((part) => part.text === null);
    if (leftText && rightText && (breaks ? leftText.text === rightText.text : leftText.text !== rightText.text)) throw new NotKept("break");
    return { from, to, parts, leftText, rightText, breaks };
  });
  // Ao lado de uma quebra que a troca põe ou tira, o gravado às vezes não consegue deixar o espaço onde está sem partir
  // um texto. Aí o espaço não é parede.
  let plan: ReturnType<typeof planned>;
  try {
    plan = planned(walls);
  } catch (error) {
    if (!(error instanceof NotKept) || error.where !== "break" || !walls.length) throw error;
    plan = planned([]);
  }

  const erased: JSONContent[] = [];
  /** O que entra e o que sai de cada texto do Yjs, em posições de antes da mudança, na ordem. */
  const edits = new Map<Y.XmlText, TextEdit>();
  const editOf = (text: Y.XmlText) => {
    let edit = edits.get(text);
    if (!edit) edits.set(text, (edit = { put: [], cut: [] }));
    return edit;
  };
  /** O que entra, uma lista por mudança: as mudanças vão do fim para o começo, e o que cada uma põe, na ordem. */
  const entering: [Y.XmlText, TextEdit["put"][number]][][] = [];
  // Do fim para o começo: o que se põe depois de um filho entra antes do que já foi posto depois dele.
  for (const { from, to, parts, leftText, rightText, breaks } of plan.reverse()) {
    /** O que sai, em pedaços de um filho só, do fim para o começo. */
    const pieces: { child: Y.XmlText | Y.XmlElement; at: number; length: number }[] = [];
    for (let position = to; position > from; ) {
      // O espaço que nenhum `old` citou fica.
      if (!cited[position - 1]) {
        position--;
        continue;
      }
      const run = runAt(position - 1);
      let start = position - 1;
      while (start > Math.max(run.from, from) && cited[start - 1]) start--;
      pieces.push({ child: run.child, at: run.at + start - run.from, length: position - start });
      if (run.child instanceof Y.XmlText) erased.push({ type: "text", text: stored.text.slice(start, position), ...(run.attrs ? { marks: Object.entries(run.attrs).map(([type, attrs]) => ({ type, attrs: attrs as Record<string, unknown> })) } : {}) });
      else erased.push({ type: run.child.nodeName });
      position = start;
    }
    const put: (typeof entering)[number] = [];
    entering.push(put);
    const enter = (text: Y.XmlText, at: number, part: { node: PMNode; text: string | null }) => put.push([text, [at, part.text as string, attributesOf(part.node)]]);
    for (const piece of pieces)
      if (piece.child instanceof Y.XmlText) editOf(piece.child).cut.push([piece.at, piece.length]);
      else doc.transact((tr) => piece.child._item?.delete(tr));

    /**
     * Sem quebra de linha no meio, o texto novo entra antes de qualquer coisa sair, encostado numa letra que sai e do
     * lado de dentro: o que alguém digita ao mesmo tempo na beira do trecho fica do lado de fora, antes ou depois do
     * texto novo, e não no meio. Depois de apagar, o Yjs poria o texto novo adiante do que saiu, no lugar de quem digita.
     */
    const [first, last] = [textAt(from), textAt(to - 1)];
    const inner = breaks || from === to ? null : first && (!rightText || rightText.text === first.text) ? { text: first.text, at: first.at + 1 } : last && rightText && rightText.text === last.text ? last : null;
    if (inner) for (const part of parts) enter(inner.text, inner.at, part);
    else {
      /** O filho de `y` depois do qual entra o que for novo. */
      let behind: Y.XmlText | Y.XmlElement | null = from > 0 ? runAt(from - 1).child : null;
      /** Onde o próximo texto entra: no texto que ficou à esquerda, até vir uma quebra. */
      let cursor: Spot | null = leftText ? { text: leftText.text, at: leftText.at + 1 } : null;
      parts.forEach((part, k) => {
        if (part.text === null) {
          const made = new Y.XmlElement(part.node.type.name);
          y.insertAfter(behind, [made]);
          updateYFragment(doc, made, part.node, meta());
          [behind, cursor] = [made, null];
          return;
        }
        // O texto que ficou à direita recebe o que vem depois da última quebra.
        if (!cursor && rightText && !parts.slice(k + 1).some((next) => next.text === null)) cursor = rightText;
        if (cursor) return void enter(cursor.text, cursor.at, part);
        const made = new Y.XmlText();
        y.insertAfter(behind, [made]);
        made.insert(0, part.text, attributesOf(part.node));
        [behind, cursor] = [made, null];
      });
    }
  }
  for (const put of entering.reverse()) for (const [text, one] of put) editOf(text).put.push(one);
  for (const [text, { put, cut }] of edits) write(text, put, cut.reverse());
  if (erased.length) gone?.(erased.reverse());
};
