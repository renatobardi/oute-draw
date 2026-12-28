// Parser da linguagem de diagrama. Uma instrução por linha; os erros dizem linha e coluna
// (ambas a partir de 1) e não param a leitura: o resto do código ainda é conferido.

import { DSL_LIMITS, emptyDiagram, trackCount, type Cardinality, type Diagram, type DiagramBoard, type DiagramCell, type DiagramEdge, type DiagramField, type DiagramHighlight, type DiagramNote, type DiagramStyle, type ParseResult, type Problem, type Role, type Shape } from "./model.ts";
import { KEYWORDS, fold, iconFrom, iconList, roleFrom, roleList, shapeFrom, shapeList, styleKeyFrom, styleValueFrom, STYLE_KEYS } from "./vocab.ts";

const IDENT = /[\p{L}_](?:[\p{L}\p{N}_]|-(?=[\p{L}\p{N}_]))*/uy;
const WORD = /[\p{L}\p{N}_](?:[\p{L}\p{N}_]|-(?=[\p{L}\p{N}_]))*/uy;

/** Quantos caracteres de um texto do código uma mensagem de erro repete. */
const SHOWN_MAX = 40;

/**
 * O trecho do código que uma mensagem de erro repete: o que veio do modelo ou de quem digita
 * não leva quebra de linha nem caractere de controle (não forja outra linha "l:c: …" no que
 * volta ao modelo) e é cortado em SHOWN_MAX caracteres.
 */
export const shown = (raw: string | null): string => {
  const one = (raw ?? "").replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, " ").trim();
  const chars = Array.from(one);
  return chars.length > SHOWN_MAX ? `${chars.slice(0, SHOWN_MAX).join("")}…` : one;
};

/** Forma e ícone no mesmo nó: o ícone já é a figura do nó, e a forma desenharia outra por baixo. */
export const SHAPE_AND_ICON = "Um nó tem forma ou ícone, não os dois: tire um deles.";

/** Sequência (#382): o que ela não tem. */
export const SEQUENCE_NO_GROUP = "A sequência não tem grupos: são só participantes e mensagens.";
export const SEQUENCE_NO_NOTES = "A sequência não tem título, nota nem destaque: são só participantes e mensagens.";
export const SEQUENCE_ONE_PER_LINE = "Na sequência, uma mensagem por linha: a > b : texto.";
export const SEQUENCE_NO_ISOMETRIC = "A vista isométrica não vale na sequência: use a vista plana.";

/** Raia (#439): cada grupo é uma faixa, sem outra dentro, e todo passo fica numa faixa. */
export const SWIMLANE_NO_NESTING = "Na raia, a faixa não tem faixa dentro: tire o grupo de dentro.";
export const swimlaneOutside = (id: string) => `Na raia, todo passo fica numa faixa: ponha "${shown(id)}" dentro de um grupo.`;
export const SWIMLANE_NO_ISOMETRIC = "A vista isométrica não vale na raia: use a vista plana.";

/** Tabela (#440): entidades com campos e relações, ou colunas e linhas de texto, nunca as duas. */
export const TABLE_NO_GROUP = "A tabela não tem grupos: são entidades e relações, ou colunas e linhas.";
export const TABLE_NO_ISOMETRIC = "A vista isométrica não vale na tabela: use a vista plana.";
export const TABLE_MIXED = "Na tabela, ou entidades, ou colunas e linhas: tire um dos dois.";
export const TABLE_NO_ARROWS = "Na tabela simples não há setas: as células são texto. Para ligar, use entidades.";
export const TABLE_ONLY_ROLE = "Na tabela, a entidade só aceita papel: tire os outros atributos.";
const TABLE_TOO_BIG = `Campos ou células demais (máximo de ${DSL_LIMITS.fields} na tabela).`;

export const TABLE_NO_FIELD_END = "A relação liga entidades, não campos: escreva só o id da entidade.";

/** Grade (#441): colunas, linhas e cartões, e mais nada. */
export const GRID_NO_GROUP = "A grade não tem grupos: são colunas, linhas e cartões.";
export const GRID_NO_ARROWS = "Na grade, os cartões não se ligam: a célula já diz a relação. Para ligar passos, use a raia.";
export const GRID_NO_ISOMETRIC = "A vista isométrica não vale na grade: use a vista plana.";
export const GRID_NO_COLUMNS = 'Falta "colunas:" antes do primeiro cartão.';

/** Os atributos de lugar de um cartão, como escritos: só depois do `]` se sabe se valem. */
type Placed = Partial<Record<"column" | "row" | "span", { raw: string; at: number }>>;

/** A cardinalidade de uma ponta; a mais longa primeiro. */
const CARDINALITY = /0\.\.1|0\.\.\*|1\.\.\*|1|\*/y;

const isKeyWord = (w: string) => fold(w) === KEYWORDS.pt.key || fold(w) === KEYWORDS.en.key;
const isRefWord = (w: string) => fold(w) === KEYWORDS.pt.ref;

/**
 * Um campo escrito no desenho, como `id: uuid` ou `dono: uuid ref`. A primeira palavra depois dos dois-pontos é sempre
 * tipo, como no código. `null`: não se lê como campo.
 */
export const parseFieldText = (raw: string): DiagramField | null => {
  const text = raw.replace(/\s+/g, " ").trim();
  WORD.lastIndex = 0;
  const name = WORD.exec(text)?.[0];
  if (name === undefined) return null;
  const rest = text.slice(name.length).trim();
  const typed = rest.startsWith(":");
  const words = (typed ? rest.slice(1) : rest).split(" ").filter(Boolean);
  const out: DiagramField = { name };
  while (words.length > (typed ? 1 : 0)) {
    const last = words[words.length - 1];
    if (isKeyWord(last)) out.key = true;
    else if (isRefWord(last)) out.ref = true;
    else break;
    words.pop();
  }
  if (typed ? !words.length : words.length) return null;
  if (typed) out.type = words.join(" ").replace(/^"(.*)"$/, "$1").trim() || undefined;
  return out;
};

/** Erro de uma instrução: o parser registra e pula para a próxima linha. */
class Stop extends Error {
  at: number;
  constructor(at: number, message: string) {
    super(message);
    this.at = at;
  }
}

interface Ref {
  id: string;
  at: number;
}

export const parseDsl = (source: string): ParseResult => {
  const diagram: Diagram = emptyDiagram();
  const errors: Problem[] = [];
  if (source.length > DSL_LIMITS.source) {
    return { diagram, errors: [{ line: 1, column: 1, message: `Código grande demais (máximo de ${DSL_LIMITS.source} caracteres).` }], warnings: [] };
  }
  const text = source.replace(/\r\n?/g, "\n");

  const lineStarts = [0];
  for (let i = 0; i < text.length; i++) if (text[i] === "\n") lineStarts.push(i + 1);
  const problem = (at: number, message: string): Problem => {
    // Busca binária: milhares de erros não percorrem o código inteiro, um por um.
    let [line, end] = [0, lineStarts.length];
    while (end - line > 1) {
      const mid = (line + end) >> 1;
      if (lineStarts[mid] > at) end = mid;
      else line = mid;
    }
    return { line: line + 1, column: at - lineStarts[line] + 1, message };
  };
  const fail = (at: number, message: string) => errors.push(problem(at, message));

  let pos = 0;
  let order = 0;
  let groupCount = 0;
  let english = 0;
  let portuguese = 0;
  const styleAt: NonNullable<ParseResult["styleAt"]> = {};
  const open: { key: string | null; at: number }[] = [];
  const ids = new Map<string, number>();
  const refs: Ref[] = [];
  /** Grupos citados pelo nome: só no fim se sabe quais existem. */
  const named: { name: string; at: number; into: (key: string) => void }[] = [];

  const current = () => open[open.length - 1]?.key ?? null;

  const skipSpace = () => {
    while (pos < text.length) {
      const c = text[pos];
      if (c === " " || c === "\t") pos++;
      else if (c === "/" && text[pos + 1] === "/") while (pos < text.length && text[pos] !== "\n") pos++;
      else break;
    }
  };

  const read = (pattern: RegExp) => {
    pattern.lastIndex = pos;
    const m = pattern.exec(text);
    if (!m) return null;
    pos = pattern.lastIndex;
    return m[0];
  };

  const take = (token: string) => {
    skipSpace();
    if (!text.startsWith(token, pos)) return false;
    pos += token.length;
    return true;
  };

  const string = (): string => {
    const start = pos;
    pos++;
    let out = "";
    while (pos < text.length && text[pos] !== "\n") {
      const c = text[pos];
      if (c === '"') {
        pos++;
        return out;
      }
      if (c === "\\" && (text[pos + 1] === '"' || text[pos + 1] === "\\")) pos++;
      out += text[pos];
      pos++;
    }
    throw new Stop(start, "Texto entre aspas sem fechar.");
  };

  const value = (what: string) => {
    skipSpace();
    if (text[pos] === '"') return string();
    const v = read(WORD);
    if (v === null) throw new Stop(pos, `Falta ${what}.`);
    return v;
  };

  const role = (at: number, raw: string): Role => {
    const found = roleFrom(raw);
    if (!found) throw new Stop(at, `Papel desconhecido "${shown(raw)}". Use: ${roleList(diagram.lang)}.`);
    return found;
  };

  /** `chave: valor` de nó ou grupo. */
  const attribute = (target: { icon?: string; caption?: string; role?: Role; shape?: Shape; placed?: Placed }, node: boolean) => {
    skipSpace();
    const at = pos;
    const key = read(WORD);
    if (key === null) throw new Stop(at, "Falta o nome do atributo.");
    const k = fold(key);
    if (!take(":")) throw new Stop(pos, `Falta ":" depois de "${shown(key)}".`);
    skipSpace();
    const valueAt = pos;
    const raw = value(`o valor de "${shown(key)}"`);
    if (k === KEYWORDS.pt.role || k === KEYWORDS.en.role) {
      if (k === KEYWORDS.en.role) english++;
      else portuguese++;
      target.role = role(valueAt, raw);
    } else if (node && (k === KEYWORDS.pt.caption || k === KEYWORDS.en.caption)) {
      if (k === KEYWORDS.en.caption) english++;
      else portuguese++;
      target.caption = raw.trim() || undefined;
    } else if (node && (k === KEYWORDS.pt.icon || k === KEYWORDS.en.icon)) {
      if (k === KEYWORDS.en.icon) english++;
      else portuguese++;
      const icon = iconFrom(raw);
      if (!icon) throw new Stop(valueAt, `Ícone desconhecido "${shown(raw)}". Use: ${iconList(diagram.lang)}.`);
      if (target.shape) throw new Stop(valueAt, SHAPE_AND_ICON);
      target.icon = icon;
    } else if (node && (k === KEYWORDS.pt.shape || k === KEYWORDS.en.shape)) {
      if (k === KEYWORDS.en.shape) english++;
      else portuguese++;
      const shape = shapeFrom(raw);
      if (!shape) throw new Stop(valueAt, `Forma desconhecida "${shown(raw)}". Use: ${shapeList(diagram.lang)}.`);
      if (shape !== "box" && target.icon) throw new Stop(valueAt, SHAPE_AND_ICON);
      // `caixa` é o padrão: escrita, vale como sem forma.
      if (shape === "box") delete target.shape;
      else target.shape = shape;
    } else {
      const place = node && diagram.kind === "grid" ? (["column", "row", "span"] as const).find((p) => k === KEYWORDS.pt[p] || k === KEYWORDS.en[p]) : undefined;
      if (place) {
        if (k === KEYWORDS.en[place]) english++;
        else portuguese++;
        (target.placed ??= {})[place] = { raw: raw.replace(/\s+/g, " ").trim(), at: valueAt };
        return;
      }
      throw new Stop(at, `Atributo desconhecido "${shown(key)}".`);
    }
  };

  const styleEntry = () => {
    skipSpace();
    const at = pos;
    const name = read(WORD);
    const key = name === null ? undefined : styleKeyFrom(name);
    if (!key) {
      const all = STYLE_KEYS.map((k) => k[diagram.lang]).join(", ");
      throw new Stop(at, `Chave de estilo desconhecida${name ? ` "${shown(name)}"` : ""}. Use: ${all}.`);
    }
    if (!take(":")) throw new Stop(pos, `Falta ":" depois de "${shown(name)}".`);
    skipSpace();
    const valueAt = pos;
    const raw = value(`o valor de "${shown(name)}"`);
    const found = styleValueFrom(key, raw);
    if (!found) {
      const all = key.values.map((v) => v[diagram.lang === "pt" ? 1 : 2]).join(", ");
      throw new Stop(valueAt, `Valor inválido "${shown(raw)}" para "${shown(name)}". Use: ${all}.`);
    }
    styleAt[key.key] = [valueAt, pos];
    (diagram.style as Record<keyof DiagramStyle, string>)[key.key] = found;
    // A vista plana é a de sempre: escrita, vale como não escrita (o desenho e o código canônico não a guardam).
    if (key.key === "view" && found === "flat") delete diagram.style.view;
  };

  const style = () => {
    if (!take("{")) {
      do styleEntry();
      while (take(","));
      return;
    }
    const openedAt = pos - 1;
    for (;;) {
      skipSpace();
      if (pos >= text.length) throw new Stop(openedAt, 'Falta "}" para fechar o bloco de estilo.');
      if (take("}")) return;
      if (take("\n") || take(",") || take(";")) continue;
      styleEntry();
    }
  };

  const group = (at: number) => {
    if (diagram.kind === "sequence") throw new Stop(at, SEQUENCE_NO_GROUP);
    if (diagram.kind === "table" || diagram.kind === "grid") {
      // O bloco se abre mesmo assim: o "}" dele não acusa outro erro.
      const eol = text.indexOf("\n", pos);
      if (text.slice(pos, eol < 0 ? text.length : eol).trimEnd().endsWith("{")) open.push({ key: null, at });
      throw new Stop(at, diagram.kind === "table" ? TABLE_NO_GROUP : GRID_NO_GROUP);
    }
    skipSpace();
    if (text[pos] !== '"') {
      // Sem nome entre aspas, ainda abre o grupo quando há "{": evita um erro em cascata no "}".
      const eol = text.indexOf("\n", pos);
      const rest = text.slice(pos, eol < 0 ? text.length : eol);
      if (rest.includes("{")) open.push({ key: current(), at });
      throw new Stop(pos, "O grupo precisa de um nome entre aspas.");
    }
    const attrs: { role?: Role } = {};
    const name = string();
    const bracket = take("[");
    for (;;) {
      skipSpace();
      if (bracket && take("]")) break;
      if (!bracket && (text[pos] === "{" || text[pos] === "\n" || pos >= text.length)) break;
      attribute(attrs, false);
      take(",");
    }
    if (!take("{")) throw new Stop(pos, 'Falta "{" para abrir o grupo.');
    if (diagram.kind === "swimlane" && open.length) {
      open.push({ key: current(), at });
      throw new Stop(at, SWIMLANE_NO_NESTING);
    }
    if (open.length >= DSL_LIMITS.depth) {
      open.push({ key: current(), at });
      throw new Stop(at, `Grupos aninhados demais (máximo de ${DSL_LIMITS.depth}).`);
    }
    const key = `g${++groupCount}`;
    diagram.groups.push({ key, name, role: attrs.role, parent: current(), order: order++ });
    open.push({ key, at });
  };

  /** Um campo a mais de entidade, ou uma célula a mais: o teto é um só para a tabela inteira. */
  let cells = 0;
  const count = (at: number) => {
    if (++cells > DSL_LIMITS.fields) throw new Stop(at, TABLE_TOO_BIG);
  };

  const field = (): DiagramField => {
    const at = pos;
    const name = read(WORD);
    if (name === null) throw new Stop(at, "Falta o nome do campo.");
    const out: DiagramField = { name };
    if (take(":")) out.type = value(`o tipo de "${shown(name)}"`).replace(/\s+/g, " ").trim() || undefined;
    for (;;) {
      skipSpace();
      const flagAt = pos;
      const word = read(WORD);
      if (word === null) break;
      if (isKeyWord(word)) {
        if (fold(word) === KEYWORDS.en.key) english++;
        else portuguese++;
        out.key = true;
      } else if (isRefWord(word)) out.ref = true;
      else throw new Stop(flagAt, `Depois do tipo, só chave ou ref: "${shown(word)}" não vale. Tipo com espaço vai entre aspas.`);
    }
    if (pos < text.length && !"\n;}".includes(text[pos])) throw new Stop(pos, 'Depois de um campo, ";", uma linha nova ou "}".');
    count(at);
    return out;
  };

  /** Os campos até o `}`. O erro de um campo não para a leitura dos outros. */
  const fields = (openedAt: number): DiagramField[] => {
    const out: DiagramField[] = [];
    let full = false;
    for (;;) {
      skipSpace();
      if (pos >= text.length) throw new Stop(openedAt, 'Falta "}" para fechar os campos da entidade.');
      if (take("}")) return out;
      if (take("\n") || take(";")) continue;
      try {
        out.push(field());
      } catch (e) {
        if (!(e instanceof Stop)) throw e;
        // O teto acusa uma vez só.
        if (e.message !== TABLE_TOO_BIG || !full) fail(e.at, e.message);
        full ||= e.message === TABLE_TOO_BIG;
        while (pos < text.length && !"\n;}".includes(text[pos])) pos++;
      }
    }
  };

  /** Textos separados por vírgula, até o fim da linha. */
  const cellList = (what: string): string[] => {
    const out: string[] = [];
    do {
      skipSpace();
      count(pos);
      out.push(value(what).replace(/\s+/g, " ").trim());
    } while (take(","));
    return out;
  };

  const columns = (at: number) => {
    if (diagram.nodes.length || diagram.edges.length) throw new Stop(at, TABLE_MIXED);
    if (diagram.table) throw new Stop(at, "A tabela já tem as colunas: é uma tabela por código.");
    take(":");
    // Declarada mesmo que a lista esteja errada: as linhas não acusam que ela falta.
    diagram.table = { columns: [], rows: [] };
    diagram.table.columns = cellList("o nome da coluna");
  };

  const row = (at: number) => {
    if (diagram.nodes.length || diagram.edges.length) throw new Stop(at, TABLE_MIXED);
    if (!diagram.table) throw new Stop(at, 'Falta "colunas:" antes da primeira linha.');
    take(":");
    const list = cellList("a célula");
    const wide = diagram.table.columns.length;
    const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
    if (wide && list.length !== wide) throw new Stop(at, `A linha tem ${plural(list.length, "célula", "células")} e a tabela, ${plural(wide, "coluna", "colunas")}.`);
    diagram.table.rows.push(list);
  };

  /** Grade (#441): o que já foi escrito, e o que foi escrito com erro (o cartão não acusa de novo). */
  const declared = new Set<string>();
  const broken = new Set<string>();
  /** Nome da coluna, ou da linha, → a posição dela. */
  const trackAt = { columns: new Map<string, number>(), rows: new Map<string, number>() };
  /** Quantos cartões há em cada célula. */
  const stacked = new Map<string, number>();
  /** O primeiro cartão posto numa célula fecha as colunas, as linhas e os eixos. */
  let cardSeen = false;
  /** Só o primeiro cartão antes de `colunas:` diz que ela falta: uma palavra errada ali não acusa o resto do código. */
  let early = false;

  /** `colunas:`, `linhas:` ou `eixos:` da grade: nomes separados por vírgula ou, menos nos eixos, quantas são. */
  const tracks = (kind: "columns" | "rows" | "axes", word: string, at: number) => {
    if (cardSeen) throw new Stop(at, `"${word}:" vem antes do primeiro cartão.`);
    if (declared.has(kind)) throw new Stop(at, `A grade já tem "${word}:".`);
    declared.add(kind);
    broken.add(kind);
    take(":");
    skipSpace();
    const max = kind === "axes" ? 2 : DSL_LIMITS.tracks;
    const [many, one] = { columns: ["Colunas", "coluna"], rows: ["Linhas", "linha"], axes: ["Eixos", "eixo"] }[kind];
    const tooMany = `${many} demais (máximo de ${max}).`;
    const board: DiagramBoard = (diagram.board ??= { columns: [] });
    const start = pos;
    const amount = kind === "axes" ? null : read(/\d+(?=[ \t]*(?:[\n;]|\/\/|$))/y);
    if (amount !== null && kind !== "axes") {
      const n = Number(amount);
      if (n < 1) throw new Stop(start, `A grade precisa de ao menos uma ${one}.`);
      if (n > max) throw new Stop(start, `${tooMany} Um nome só de números vai entre aspas.`);
      board[kind] = n;
    } else {
      const names: string[] = [];
      const seen = kind === "axes" ? new Map<string, number>() : trackAt[kind];
      do {
        skipSpace();
        const nameAt = pos;
        if (names.length >= max) throw new Stop(nameAt, tooMany);
        const name = value(`o nome ${kind === "axes" ? "do" : "da"} ${one}`).replace(/\s+/g, " ").trim();
        if (!name) throw new Stop(nameAt, `Falta o nome ${kind === "axes" ? "do" : "da"} ${one}.`);
        if (kind !== "axes" && seen.has(name)) throw new Stop(nameAt, `${many.slice(0, -1)} "${shown(name)}" já foi declarada.`);
        seen.set(name, names.length);
        names.push(name);
      } while (take(","));
      board[kind] = names;
    }
    broken.delete(kind);
  };

  /** A célula de um cartão. `null`: as colunas ou as linhas têm erro, já dito. */
  const cellOf = (id: string, at: number, placed: Placed): DiagramCell | null => {
    if (!declared.has("columns")) {
      if (early) return null;
      early = true;
      throw new Stop(at, GRID_NO_COLUMNS);
    }
    if (broken.has("columns") || broken.has("rows")) return null;
    const board = diagram.board!;
    const index = (kind: "columns" | "rows", one: string, ref: { raw: string; at: number }) => {
      const names = board[kind];
      const n = typeof names === "number" ? (/^\d{1,6}$/.test(ref.raw) && Number(ref.raw) >= 1 && Number(ref.raw) <= names ? Number(ref.raw) - 1 : undefined) : trackAt[kind].get(ref.raw);
      if (n === undefined) throw new Stop(ref.at, `${one} "${shown(ref.raw)}" não foi declarada.`);
      return n;
    };
    if (!placed.column) throw new Stop(at, `O cartão "${shown(id)}" precisa de uma coluna: [${KEYWORDS[diagram.lang].column}: …].`);
    const column = index("columns", "Coluna", placed.column);
    if (board.rows === undefined && placed.row) throw new Stop(placed.row.at, 'A grade não tem "linhas:": tire a linha do cartão.');
    if (board.rows !== undefined && !placed.row) throw new Stop(at, `O cartão "${shown(id)}" precisa de uma linha: [${KEYWORDS[diagram.lang].row}: …].`);
    const row = placed.row ? index("rows", "Linha", placed.row) : 0;
    const wide = trackCount(board.columns);
    let span = 1;
    if (placed.span) {
      if (!/^\d{1,6}$/.test(placed.span.raw) || Number(placed.span.raw) < 1) throw new Stop(placed.span.at, `Largura inválida "${shown(placed.span.raw)}": use quantas colunas o cartão ocupa.`);
      span = Number(placed.span.raw);
      if (column + span > wide) throw new Stop(placed.span.at, `O cartão "${shown(id)}" começa em "${shown(placed.column.raw)}" e não cabe em ${span} colunas.`);
    }
    const keys = Array.from({ length: span }, (_, i) => `${row} ${column + i}`);
    if (keys.some((key) => (stacked.get(key) ?? 0) >= DSL_LIMITS.cards)) throw new Stop(at, `Cartões demais na mesma célula (máximo de ${DSL_LIMITS.cards}).`);
    for (const key of keys) stacked.set(key, (stacked.get(key) ?? 0) + 1);
    cardSeen = true;
    return { column, row, span };
  };

  const node = (id: string, at: number) => {
    const first = ids.get(id);
    if (first !== undefined) throw new Stop(at, `O nó "${shown(id)}" já foi declarado na linha ${problem(first, "").line}.`);
    // Declarado mesmo que o resto da linha esteja errado: as conexões com ele não acusam de novo.
    ids.set(id, at);
    if (diagram.kind === "swimlane" && !open.length) throw new Stop(at, swimlaneOutside(id));
    if (diagram.table) throw new Stop(at, TABLE_MIXED);
    let label = id;
    skipSpace();
    if (text[pos] === '"') label = string();
    const got: { icon?: string; caption?: string; role?: Role; shape?: Shape; placed?: Placed } = {};
    if (take("[")) {
      while (!take("]")) {
        skipSpace();
        if (pos >= text.length || text[pos] === "\n") throw new Stop(pos, 'Falta "]" para fechar os atributos.');
        attribute(got, true);
        take(",");
      }
    }
    const { placed, ...attrs } = got;
    let cell: DiagramCell | undefined;
    if (diagram.kind === "grid") {
      const found = cellOf(id, at, placed ?? {});
      if (!found) return;
      cell = found;
    }
    let list: DiagramField[] | undefined;
    if (diagram.kind === "table") {
      // Lidos antes de qualquer recusa: os campos não viram instruções soltas, com um erro cada um.
      if (take("{")) list = fields(pos - 1);
      if (attrs.icon || attrs.caption || attrs.shape) throw new Stop(at, TABLE_ONLY_ROLE);
    }
    if (diagram.nodes.length >= DSL_LIMITS.nodes) throw new Stop(at, `Nós demais (máximo de ${DSL_LIMITS.nodes}).`);
    diagram.nodes.push({ id, label, ...attrs, ...(list?.length ? { fields: list } : {}), ...(cell ? { cell } : {}), group: current(), order: order++ });
  };

  const arrow = (): boolean | null => {
    if (take("-->")) return true;
    if (take(">")) return false;
    return null;
  };

  /** O texto depois de ":": entre aspas, ou até o fim da linha. */
  const restOfLine = (): string | undefined => {
    skipSpace();
    if (text[pos] === '"') return string();
    const eol = text.indexOf("\n", pos);
    const end = eol < 0 ? text.length : eol;
    // "//" só vira comentário depois de um espaço: URLs passam inteiras.
    const raw = text.slice(pos, end);
    const comment = raw.search(/[ \t]\/\//);
    pos = end;
    return (comment < 0 ? raw : raw.slice(0, comment)).trim() || undefined;
  };

  /** Só na tabela: `1`, `0..1`, `1..*`, `0..*` ou `*`, antes ou depois da seta. */
  const cardinality = (): Cardinality | undefined => {
    if (diagram.kind !== "table") return undefined;
    skipSpace();
    return (read(CARDINALITY) as Cardinality | null) ?? undefined;
  };

  const edges = (first: Ref, firstAsync: boolean, firstEnd?: Cardinality) => {
    if (diagram.kind === "grid") throw new Stop(first.at, GRID_NO_ARROWS);
    const chain: { from: Ref; to: Ref; async: boolean; ends?: DiagramEdge["ends"] }[] = [];
    let from = first;
    let near = firstEnd;
    for (let async: boolean | null = firstAsync; async !== null; async = arrow()) {
      const far = cardinality();
      skipSpace();
      const at = pos;
      const id = read(IDENT);
      if (id === null) throw new Stop(at, "Falta o nó de destino da conexão.");
      if (diagram.kind === "table" && text[pos] === ".") throw new Stop(pos, TABLE_NO_FIELD_END);
      chain.push({ from, to: { id, at }, async, ...(near || far ? { ends: { ...(near ? { from: near } : {}), ...(far ? { to: far } : {}) } } : {}) });
      from = { id, at };
      near = cardinality();
    }
    if (near) throw new Stop(pos, `Depois de "${near}" falta ">" ou "-->".`);
    if (diagram.table) throw new Stop(first.at, TABLE_NO_ARROWS);
    if (diagram.kind === "sequence" && chain.length > 1) throw new Stop(chain[1].to.at, SEQUENCE_ONE_PER_LINE);
    const label = take(":") ? restOfLine() : undefined;
    for (const e of chain) {
      if (diagram.edges.length >= DSL_LIMITS.edges) throw new Stop(e.to.at, `Conexões demais (máximo de ${DSL_LIMITS.edges}).`);
      refs.push(e.from, e.to);
      diagram.edges.push({ from: e.from.id, to: e.to.id, async: e.async, label, ...(e.ends ? { ends: e.ends } : {}) });
    }
  };

  /** O texto de uma anotação, numa linha só e com teto. */
  const note = (what: string, max: number): string | undefined => {
    skipSpace();
    const at = pos;
    const flat = restOfLine()?.replace(/\s+/g, " ").trim();
    if (flat && flat.length > max) throw new Stop(at, `${what} grande demais (máximo de ${max} caracteres).`);
    return flat || undefined;
  };

  /** Um nó, pelo id, ou um grupo, pelo nome entre aspas. */
  const reference = (toNode: (id: string) => void, toGroup: (key: string) => void) => {
    skipSpace();
    const at = pos;
    if (text[pos] === '"') return void named.push({ name: string(), at, into: toGroup });
    const id = read(IDENT);
    if (id === null) throw new Stop(at, 'Falta o id de um nó, ou o nome de um grupo entre aspas.');
    refs.push({ id, at });
    toNode(id);
  };

  // Título, nota e destaque só valem nas formas que, como nó, seriam erro: um nó com um destes nomes, de um
  // código já escrito, continua sendo um nó.
  const annotation = (word: string, at: number): boolean => {
    const kind = (["title", "note", "highlight"] as const).find((k) => word === KEYWORDS.pt[k] || word === KEYWORDS.en[k]);
    if (!kind) return false;
    skipSpace();
    const rest = text.slice(pos, pos + 400);
    const colon = rest[0] === ":";
    const ident = /^[\p{L}_]/u.test(rest);
    const quoted = /^"(?:\\.|[^"\\\n])*"[ \t]*(.)?/.exec(rest)?.[1];
    if (!(colon && kind !== "highlight") && !ident && !(kind !== "title" && quoted === ":") && !(kind === "highlight" && quoted === ",")) return false;
    if (diagram.kind === "sequence") throw new Stop(at, SEQUENCE_NO_NOTES);
    if (word === KEYWORDS.en[kind]) english++;
    else portuguese++;
    if (kind === "title") {
      if (!take(":")) throw new Stop(pos, `Falta ":" antes do texto do título.`);
      if (diagram.title !== undefined) throw new Stop(at, "O diagrama já tem um título.");
      const value = note("Título", DSL_LIMITS.title);
      if (!value) throw new Stop(pos, "Falta o texto do título.");
      diagram.title = value;
    } else if (kind === "note") {
      const made: DiagramNote = { text: "" };
      if (!colon) reference((id) => (made.node = id), (key) => (made.group = key));
      if (!take(":")) throw new Stop(pos, 'Falta ":" antes do texto da nota.');
      const value = note("Nota", DSL_LIMITS.note);
      if (!value) throw new Stop(pos, "Falta o texto da nota.");
      made.text = value;
      if ((diagram.notes ??= []).length >= DSL_LIMITS.notes) throw new Stop(at, `Notas demais (máximo de ${DSL_LIMITS.notes}).`);
      diagram.notes.push(made);
    } else {
      const made: DiagramHighlight = { nodes: [], groups: [], line: problem(at, "").line };
      do reference((id) => made.nodes.includes(id) || made.nodes.push(id), (key) => made.groups.includes(key) || made.groups.push(key));
      while (take(","));
      const label = take(":") ? note("Rótulo", DSL_LIMITS.label) : undefined;
      if (label) made.label = label;
      if ((diagram.highlights ??= []).length >= DSL_LIMITS.highlights) throw new Stop(at, `Destaques demais (máximo de ${DSL_LIMITS.highlights}).`);
      diagram.highlights.push(made);
    }
    diagram.lang = english > portuguese ? "en" : "pt";
    return true;
  };

  const statement = () => {
    const at = pos;
    if (take("}")) {
      if (!open.length) throw new Stop(at, '"}" sem grupo aberto.');
      open.pop();
      return;
    }
    const id = read(IDENT);
    if (id === null) throw new Stop(at, `Caractere inesperado "${shown(String.fromCodePoint(text.codePointAt(at)!))}".`);
    skipSpace();
    if (diagram.kind === "table" && text[pos] === ".") throw new Stop(pos, TABLE_NO_FIELD_END);
    const near = cardinality();
    const async = arrow();
    if (async !== null) return edges({ id, at }, async, near);
    if (near) throw new Stop(pos, `Depois de "${near}" falta ">" ou "-->".`);
    const keyword = id.toLowerCase();
    if (keyword === KEYWORDS.pt.group || keyword === KEYWORDS.en.group) {
      if (keyword === KEYWORDS.en.group) english++;
      else portuguese++;
      diagram.lang = english > portuguese ? "en" : "pt";
      return group(at);
    }
    if (keyword === KEYWORDS.pt.style || keyword === KEYWORDS.en.style) {
      if (keyword === KEYWORDS.en.style) english++;
      else portuguese++;
      diagram.lang = english > portuguese ? "en" : "pt";
      return style();
    }
    if (annotation(fold(id), at)) return;
    if (diagram.kind === "table" && text[pos] === ":") {
      const word = fold(id);
      const kind = (["columns", "row"] as const).find((k) => word === KEYWORDS.pt[k] || word === KEYWORDS.en[k]);
      if (kind) {
        if (word === KEYWORDS.en[kind]) english++;
        else portuguese++;
        return kind === "columns" ? columns(at) : row(at);
      }
    }
    if (diagram.kind === "grid" && text[pos] === ":") {
      const word = fold(id);
      const kind = (["columns", "rows", "axes"] as const).find((k) => word === KEYWORDS.pt[k] || word === KEYWORDS.en[k]);
      if (kind) {
        if (word === KEYWORDS.en[kind]) english++;
        else portuguese++;
        return tracks(kind, word, at);
      }
    }
    // `sequencia` (#382), `raia` (#439), `tabela` (#440) ou `grade` (#441), sozinha na linha, antes de qualquer nó, grupo, conexão ou anotação, liga o
    // modo. Depois disso, ou com mais coisa na linha, é um nó, como sempre foi.
    const mode = (["sequence", "swimlane", "table", "grid"] as const).find((k) => fold(id) === KEYWORDS.pt[k] || fold(id) === KEYWORDS.en[k]);
    if (mode) {
      const eol = text[pos] === "\n" || text[pos] === ";" || pos >= text.length;
      const empty = !diagram.nodes.length && !diagram.groups.length && !diagram.edges.length && !diagram.title && !diagram.notes && !diagram.highlights;
      if (eol && empty && !diagram.kind) {
        if (fold(id) === KEYWORDS.en[mode]) english++;
        else portuguese++;
        diagram.kind = mode;
        return;
      }
    }
    node(id, at);
  };

  while (pos < text.length) {
    skipSpace();
    if (take("\n") || take(";")) continue;
    if (pos >= text.length) break;
    const depth = open.length;
    try {
      statement();
      skipSpace();
      // Depois de abrir um grupo (ou antes de fechá-lo) a próxima instrução pode vir na mesma linha.
      const inline = open.length > depth || text[pos] === "}";
      if (!inline && pos < text.length && text[pos] !== "\n" && text[pos] !== ";") {
        throw new Stop(pos, "Esperado o fim da linha.");
      }
    } catch (e) {
      if (!(e instanceof Stop)) throw e;
      fail(e.at, e.message);
      while (pos < text.length && text[pos] !== "\n") pos++;
    }
  }

  for (const g of open) fail(g.at, 'Falta "}" para fechar o grupo.');
  diagram.lang = english > portuguese ? "en" : "pt";
  const missing = new Set<string>();
  for (const ref of refs) {
    if (ids.has(ref.id) || missing.has(ref.id)) continue;
    missing.add(ref.id);
    fail(ref.at, `Nó "${shown(ref.id)}" não foi declarado.`);
  }
  const byName = new Map<string, string>();
  const flat = (s: string) => s.replace(/\s+/g, " ").trim();
  // Dois grupos com o mesmo nome: vale o primeiro.
  for (const g of diagram.groups) if (!byName.has(flat(g.name))) byName.set(flat(g.name), g.key);
  for (const { name, at, into } of named) {
    const key = byName.get(flat(name));
    if (key) into(key);
    else fail(at, `Grupo "${shown(name)}" não foi declarado.`);
  }
  // `destaque "Servidor"`, sem os dois-pontos, é um nó, como sempre foi. Com um grupo desse nome, quase sempre não é o que se quis.
  const warnings: Problem[] = [];
  for (const n of diagram.nodes) {
    if (![KEYWORDS.pt.highlight, KEYWORDS.en.highlight].includes(fold(n.id) as never) || !byName.has(flat(n.label))) continue;
    warnings.push(problem(ids.get(n.id)!, `Isto criou um nó. Para a moldura em volta do grupo, ponha dois-pontos no fim: ${n.id} "${shown(n.label)}":`));
  }
  // A sequência, a raia, a tabela e a grade têm layout próprio: a vista isométrica é recusada, no valor escrito.
  if (diagram.kind && diagram.style.view === "isometric" && styleAt.view) fail(styleAt.view[0], { sequence: SEQUENCE_NO_ISOMETRIC, swimlane: SWIMLANE_NO_ISOMETRIC, table: TABLE_NO_ISOMETRIC, grid: GRID_NO_ISOMETRIC }[diagram.kind]);
  if (!diagram.nodes.length && !diagram.groups.length && !diagram.table && !diagram.board && (diagram.title || diagram.notes || diagram.highlights)) fail(0, "O diagrama precisa de ao menos um nó.");
  if (diagram.board && !declared.has("columns") && !early) fail(0, 'Falta "colunas:" na grade.');
  errors.sort((a, b) => a.line - b.line || a.column - b.column);
  // As posições valem no texto com "\n"; com "\r\n" no original elas não serviriam.
  return { diagram, errors, warnings, ...(text === source ? { styleAt } : {}) };
};
