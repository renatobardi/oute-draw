// O que as trocas citaram (issue #519): onde cada coisa da leitura e do texto novo está no Markdown, e o que do
// documento fica fora de todo `old`. Isso não sai nem é escrito de novo: a junção (mergeDocument.ts e mergeText.ts)
// pergunta aqui antes de apagar qualquer coisa.
import type { JSONContent } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import type MarkdownIt from "markdown-it";
import type { Token } from "markdown-it";

type Md = InstanceType<typeof MarkdownIt>;

/** Uma troca, como o servidor a recebe (internal/dsl/edits.go). */
export interface Edit {
  old: string;
  new: string;
}

type Node = JSONContent | PMNode;
const childrenOf = (node: Node): readonly Node[] => ("childCount" in node ? (node as PMNode).children : ((node as JSONContent).content ?? []));

/**
 * As trocas, feitas uma depois da outra: para cada posição da leitura, onde ela está no texto que resulta, ou -1 no que
 * algum `old` citou. As posições do texto novo são as de depois de o leitor de Markdown juntar `\r\n` num `\n`.
 */
export const movedBy = (read: string, edits: readonly Edit[]): Int32Array => {
  /** O texto de agora em pedaços: de onde cada um veio na leitura, ou -1 no que uma troca pôs. */
  let pieces: { from: number; length: number }[] = [{ from: 0, length: read.length }];
  let text = read;
  for (const edit of edits) {
    const at = text.indexOf(edit.old);
    const end = at + edit.old.length;
    const before: typeof pieces = [];
    const after: typeof pieces = [];
    let position = 0;
    for (const { from, length } of pieces) {
      const left = Math.min(length, at - position);
      if (left > 0) before.push({ from, length: left });
      const right = Math.min(length, position + length - end);
      if (right > 0) after.push({ from: from < 0 ? -1 : from + length - right, length: right });
      position += length;
    }
    pieces = [...before, { from: -1, length: edit.new.length }, ...after];
    text = text.slice(0, at) + edit.new + text.slice(end);
  }
  /** Onde cada posição do texto fica sem o `\r` de um `\r\n`. */
  let dropped: Int32Array | null = null;
  if (text.includes("\r")) {
    dropped = new Int32Array(text.length + 1);
    for (let i = 0, gone = 0; i < text.length; i++) {
      dropped[i] = i - gone;
      if (text[i] === "\r" && text[i + 1] === "\n") gone++;
    }
  }
  const moved = new Int32Array(read.length).fill(-1);
  let position = 0;
  for (const { from, length } of pieces) {
    if (from >= 0) for (let k = 0; k < length; k++) moved[from + k] = dropped ? dropped[position + k] : position + k;
    position += length;
  }
  return moved;
};

/** Onde está uma quebra de linha e uma figura, no meio dos caracteres de um texto em linha. */
const BREAK = "\u2028";
const FIGURE = "\uFFFC";
const ENTITY = /^&(?:#x[a-f0-9]{1,6}|#[0-9]{1,7}|[a-z][a-z0-9]{1,31});/i;
const SPACE = /\s/;

/** Os caracteres que um texto em linha escreve, na ordem, e a posição de cada um nele. */
const streamOf = (content: string, tokens: readonly Token[], md: Md, paired: ReadonlySet<number>, cell: boolean) => {
  const chars: string[] = [];
  const at: number[] = [];
  let cursor = 0;
  const push = (c: string, position: number) => {
    chars.push(c);
    at.push(position);
  };
  /** Passa pela marcação que vem a seguir, e devolve onde ela começa. */
  const skip = (markup: string) => {
    const found = content.indexOf(markup, cursor);
    if (found < 0) return cursor;
    cursor = found + markup.length;
    return found;
  };
  /** Um texto: cada letra está ali, depois de uma barra de escape ou escrita como entidade. */
  const write = (text: string) => {
    for (let j = 0; j < text.length && cursor < content.length; ) {
      // A barra de escape não é uma letra: a letra é a que vem depois dela, mesmo que seja outra barra ou um `&`.
      if (content[cursor] === "\\" && md.utils.isMdAsciiPunct(content.charCodeAt(cursor + 1))) {
        if (content[cursor + 1] === text[j]) push(text[j++], cursor + 1);
        cursor += 2;
        continue;
      }
      if (content[cursor] === "&") {
        const found = ENTITY.exec(content.slice(cursor, cursor + 34))?.[0];
        const read = found && md.utils.unescapeAll(found);
        if (found && read && read !== found && text.startsWith(read, j)) {
          for (let k = 0; k < read.length; k++) push(text[j++], cursor);
          cursor += found.length;
          continue;
        }
      }
      if (content[cursor] === text[j]) push(text[j++], cursor);
      cursor++;
    }
  };
  const spaces = (from: number) => {
    let i = from;
    while (i < content.length && SPACE.test(content[i])) i++;
    return i;
  };
  /** O que vem depois do `]` que fecha o texto de um link ou de uma imagem. */
  const target = (close: number) => {
    if (content[close + 1] === "[") {
      const end = content.indexOf("]", close + 2);
      return end < 0 ? close + 1 : end + 1;
    }
    if (content[close + 1] !== "(") return close + 1;
    let i = spaces(close + 2);
    const address = md.helpers.parseLinkDestination(content, i, content.length);
    if (address.ok) i = spaces(address.pos);
    const title = md.helpers.parseLinkTitle(content, i, content.length);
    if (title.ok) i = spaces(title.pos);
    return content[i] === ")" ? i + 1 : i;
  };
  tokens.forEach((t, i) => {
    if (t.type === "code_inline") {
      skip(t.markup);
      for (const c of t.content.split("")) {
        while (cursor < content.length && content[cursor] !== c && !(c === " " && content[cursor] === "\n")) cursor++;
        push(c, cursor++);
      }
      skip(t.markup);
    } else if (t.type === "softbreak") push(" ", skip("\n"));
    else if (t.type === "hardbreak") push(BREAK, skip("\n"));
    else if (t.type === "read_tag") {
      if (t.content === "<br>" && cell) push(BREAK, skip(t.content));
      else if (paired.has(i)) skip(t.content);
      else write(t.content);
    } else if (t.type === "image") {
      const from = skip("![");
      const src = String(t.attrGet("src") ?? "");
      if (/^\s*draw:/i.test(src)) push(FIGURE, from);
      else for (const c of (t.content || src).split("")) push(c, from);
      let depth = 1;
      let close = from + 2;
      for (; close < content.length; close++) {
        if (content[close] === "\\") close++;
        else if (content[close] === "[") depth++;
        else if (content[close] === "]" && !--depth) break;
      }
      cursor = target(close);
    } else if (t.type === "link_open") skip(t.markup === "autolink" ? "<" : "[");
    else if (t.type === "link_close") {
      if (t.markup === "autolink") skip(">");
      else cursor = target(skip("]"));
    } else if (t.nesting) skip(t.markup);
    else write(t.content);
  });
  return { chars, at };
};

/**
 * As posições no Markdown do que uma leitura dele deu: cada letra, quebra de linha, figura e régua, e o lugar de cada
 * bloco sem nada. Serve para a leitura do documento e para o texto novo, um de cada vez.
 */
export class Trace {
  private readonly places = new WeakMap<object, number[]>();
  /** Os blocos sem nada: a posição é a da marcação que os escreve. */
  private readonly empty = new WeakSet<object>();
  private lines: string[] = [];
  private starts: number[] = [];
  /** A linha de tabela que está sendo lida, e a parte dela em que a próxima célula é procurada. */
  private row = { line: 0, parts: [] as [number, number][], next: 0 };

  /** Começa a leitura de um Markdown. */
  open(markdown: string) {
    this.lines = markdown.replace(/\r\n?/g, "\n").split("\n");
    let at = 0;
    this.starts = this.lines.map((line) => {
      const start = at;
      at += line.length + 1;
      return start;
    });
  }

  /** O texto em linha de um parágrafo ou título (as linhas `map`), ou da célula da vez: onde está cada parte dele. */
  inline(pieces: readonly (JSONContent | JSONContent[])[], token: Token, md: Md, paired: ReadonlySet<number>, map: [number, number] | null, hashes = false) {
    const content = token.content;
    const source = map ? this.sourceOfLines(content, map, hashes) : this.sourceOfCell(content);
    const { chars, at } = streamOf(content, token.children ?? [], md, paired, !map);
    let next = 0;
    // Entre uma coisa e a seguinte só ficam de fora espaços e quebras; a folga para outra coisa é pequena, para uma que
    // não se ache não custar uma volta pelo texto todo.
    const find = (same: (c: string) => boolean) => {
      let k = next;
      for (let other = 0; k < chars.length && !same(chars[k]); k++) if (!SPACE.test(chars[k]) && ++other > 8) return -1;
      if (k === chars.length) return -1;
      next = k + 1;
      return source[at[k]] ?? -1;
    };
    for (const node of pieces.flat()) {
      if (node.type === "text")
        this.places.set(
          node,
          (node.text ?? "").split("").map((c) => find((other) => other === c || (SPACE.test(c) && SPACE.test(other)))),
        );
      else this.places.set(node, [find((c) => c === (node.type === "figure" ? FIGURE : BREAK))]);
    }
  }

  /** Onde cada posição do texto de um parágrafo ou título está: cada linha dele é o fim de uma linha do Markdown. */
  private sourceOfLines(content: string, [from]: [number, number], hashes: boolean): number[] {
    const out: number[] = [];
    content.split("\n").forEach((line, k) => {
      const [source, start] = [this.lines[from + k] ?? "", this.starts[from + k] ?? 0];
      const inner = line.trim();
      const lead = line.length - line.trimStart().length;
      // O título que começa por `#` pode ser fechado por outros: o texto é o primeiro depois dos que abrem.
      let base = source.trimEnd().length - inner.length;
      if (hashes) {
        let after = source.indexOf("#");
        while (source[after] === "#") after++;
        const found = source.indexOf(inner, after);
        if (found >= 0) base = found;
      }
      for (let i = 0; i < line.length; i++) out.push(start + Math.max(0, Math.min(source.length, base + i - lead)));
      out.push(start + source.length);
    });
    return out;
  }

  /** A linha de tabela em `line`: as partes dela, separadas pelas barras sem escape. */
  table(line: number) {
    const source = this.lines[line] ?? "";
    const parts: [number, number][] = [];
    let from = 0;
    for (let i = 0; i <= source.length; i++)
      if (i === source.length || (source[i] === "|" && source[i - 1] !== "\\")) {
        parts.push([from, i]);
        from = i + 1;
      }
    // Antes da primeira barra só há o que abre a citação ou o item em que a tabela está.
    const prefix = parts.length > 1 && /^[\s>]*(?:(?:[-*+]|\d{1,9}[.)])\s[\s>]*)*$/.test(source.slice(...parts[0]));
    this.row = { line, parts, next: prefix ? 1 : 0 };
  }

  private sourceOfCell(content: string): number[] {
    const { line, parts, next } = this.row;
    this.row.next++;
    const [from, to] = parts[next] ?? [0, 0];
    const source = this.lines[line] ?? "";
    let text = "";
    const at: number[] = [];
    for (let i = from; i < to; i++) {
      if (source[i] === "\\" && source[i + 1] === "|") continue;
      text += source[i];
      at.push(this.starts[line] + i);
    }
    const base = text.trimEnd().length - content.length;
    return content.split("").map((_, i) => at[base + i] ?? -1);
  }

  /** O bloco de código, com o texto que começa na linha `from`. */
  code(node: JSONContent, from: number) {
    const out: number[] = [];
    (node.content?.[0]?.text ?? "").split("\n").forEach((line, k) => {
      const [source, start] = [this.lines[from + k] ?? "", this.starts[from + k] ?? 0];
      const base = Math.max(0, source.length - line.length);
      for (let i = 0; i < line.length; i++) out.push(start + base + i);
      out.push(start + source.length);
    });
    out.pop();
    if (node.content) this.places.set(node.content[0], out);
  }

  /** A última letra da linha `line`, que é a marcação do que não tem texto: a régua, o item ou o bloco vazio. */
  private marker(line: number) {
    return (this.starts[line] ?? 0) + Math.max(0, (this.lines[line] ?? "").trimEnd().length - 1);
  }

  rule(node: JSONContent, line: number) {
    this.places.set(node, [this.marker(line)]);
  }

  /** O bloco que acaba de ser lido, se não tem nada dentro, fica no lugar da marcação dele. */
  block(node: JSONContent, line: number) {
    if (this.has(node)) return;
    this.places.set(node, [this.marker(line)]);
    this.empty.add(node);
  }

  /** A célula sem nada fica na barra antes dela. */
  cell(node: JSONContent) {
    if (this.has(node)) return;
    const [from] = this.row.parts[this.row.next - 1] ?? [0];
    this.places.set(node, [this.starts[this.row.line] + Math.max(0, from - 1)]);
    this.empty.add(node);
  }

  /** Se há algo dentro, parando no primeiro. */
  private has(node: Node): boolean {
    const places = this.places.get(node);
    return places ? places.length > 0 : childrenOf(node).some((child) => this.has(child));
  }

  /**
   * O que o bloco tem, na ordem: a posição de cada coisa, se é o lugar de um bloco sem nada e, num texto, qual letra é.
   */
  each(node: Node, take: (position: number, empty: boolean, text: string | undefined, i: number) => void) {
    const places = this.places.get(node);
    if (places) {
      const text = (node as { text?: string }).text;
      const empty = this.empty.has(node);
      places.forEach((position, i) => take(position, empty, text, i));
      return;
    }
    for (const child of childrenOf(node)) this.each(child, take);
  }

  /** As posições de uma folha (texto, quebra, figura), ou `undefined`. */
  of(node: Node): readonly number[] | undefined {
    return this.places.get(node);
  }

  /** As posições passam para a cópia do mesmo conteúdo: os nós do editor, ou o JSON feito deles. */
  adopt(from: readonly JSONContent[], to: readonly Node[]) {
    from.forEach((node, i) => {
      const copy = to[i];
      if (!copy) return;
      const places = this.places.get(node);
      if (places) {
        this.places.set(copy, places);
        if (this.empty.has(node)) this.empty.add(copy);
      }
      if (node.content) this.adopt(node.content, childrenOf(copy));
    });
  }
}

/** A maior sequência de pares que não se cruzam, a partir do primeiro de cada um. */
const inOrder = (pairs: readonly [number, number][]) => {
  const out: [number, number][] = [];
  for (const pair of pairs) if (!out.length || pair[1] > out[out.length - 1][1]) out.push(pair);
  return out;
};

export class Quoted {
  readonly trace = new Trace();
  /** Para cada posição da leitura, onde ela está no texto novo; -1 no que um `old` citou. */
  readonly moved: Int32Array;

  /** O Markdown lido, em que as trocas foram feitas. */
  readonly read: string;

  constructor(read: string, edits: readonly Edit[]) {
    this.read = read;
    this.moved = movedBy(read, edits);
  }

  /** A posição da leitura foi citada por um `old`. A que não se achou conta como não citada. */
  cited(position: number) {
    return position >= 0 && this.moved[position] < 0;
  }

  /**
   * Onde, no texto novo, tem de estar o que o bloco lido tem fora de todo `old` (`must`, sem os espaços; -1 no que não
   * se achou), e onde está a marcação do que não tem nada dentro (`empty`).
   */
  private outside(read: JSONContent) {
    const must: number[] = [];
    const empty: number[] = [];
    this.trace.each(read, (position, mark, text, i) => {
      if (this.cited(position) || (text !== undefined && SPACE.test(text[i] ?? ""))) return;
      (mark ? empty : must).push(position < 0 ? -1 : this.moved[position]);
    });
    return { must, empty };
  }

  /** O bloco novo tem tudo o que o lido tem fora de todo `old`: um pode virar o outro sem escrever isso de novo. */
  keeps(read: JSONContent, fresh: PMNode) {
    const { must } = this.outside(read);
    if (!must.length) return true;
    const there = new Set<number>();
    this.trace.each(fresh, (position) => there.add(position));
    return must.every((position) => there.has(position));
  }

  /** Tudo o que o bloco lido tem foi citado: ele pode sair. */
  whole(read: JSONContent) {
    const { must, empty } = this.outside(read);
    return !must.length && !empty.length;
  }

  /**
   * Os pares certos entre os blocos lidos e os novos, na ordem: o bloco que tem algo fora de todo `old` é o bloco novo
   * em que isso está. Onde isso se reparte por vários, ou dois lidos caem no mesmo, não há par certo.
   */
  forced(reads: readonly (JSONContent | undefined)[], fresh: readonly PMNode[]): [number, number][] {
    const kept = reads.map((read) => {
      if (!read) return [];
      const { must, empty } = this.outside(read);
      return must.length ? must : empty;
    });
    // Onde tudo foi citado não há o que procurar no texto novo.
    if (!kept.some((positions) => positions.length)) return [];
    const owner = new Map<number, number>();
    fresh.forEach((node, j) => this.trace.each(node, (position) => owner.set(position, j)));
    const found: [number, number][] = [];
    const times = new Map<number, number>();
    kept.forEach((positions, i) => {
      const j = owner.get(positions[0]);
      if (j === undefined || !positions.every((position) => owner.get(position) === j)) return;
      found.push([i, j]);
      times.set(j, (times.get(j) ?? 0) + 1);
    });
    return inOrder(found.filter(([, j]) => times.get(j) === 1));
  }
}
