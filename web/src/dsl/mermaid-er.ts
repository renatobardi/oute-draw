// Mermaid `erDiagram` → a tabela com entidades da linguagem do Draw (#440). Entra o básico: entidades, campos com PK e FK, e
// relações com cardinalidade. O que não se lê sai com aviso e não para a leitura.

import { DSL_LIMITS, emptyDiagram, type Cardinality, type DiagramField, type DiagramNode, type Direction, type ParseResult, type Problem } from "./model.ts";
import { shown } from "./parser.ts";

const HEADER = /^erDiagram(?![\p{L}\p{N}_-])\s*;?\s*(.*)$/u;
const FRONTMATTER = /^\s*---\n[\s\S]*?\n---\n/;

/** O código começa como um erDiagram? Comentários e frontmatter antes dele não contam. */
export const isMermaidEr = (source: string) => {
  const first = source.replace(/\r\n?/g, "\n").replace(FRONTMATTER, "").split("\n").find((l) => l.trim() && !l.trim().startsWith("%%"));
  return !!first && HEADER.test(first.trim());
};

const NEAR: Record<string, Cardinality> = { "||": "1", "|o": "0..1", "}|": "1..*", "}o": "0..*" };
const FAR: Record<string, Cardinality> = { "||": "1", "o|": "0..1", "|{": "1..*", "o{": "0..*" };
const DIRECTIONS: Record<string, Direction> = { TB: "down", TD: "down", BT: "up", LR: "right", RL: "left" };

const NAME = /"[^"\n]*"|[\p{L}\p{N}_](?:[\p{L}\p{N}_.]|-(?=[\p{L}\p{N}_]))*/uy;
const LINK = /\s*(\|\||\|o|\}\||\}o)(--|\.\.)(\|\||o\||\|\{|o\{)\s*/y;
const ALIAS = /\s*\[\s*("[^"\n]*"|[^\]\n]*)\]/y;
/** Acima disto, um aviso só diz quantos ficaram de fora. */
const MAX_WARNINGS = 30;
const RESERVED = new Set(["grupo", "group", "estilo", "style"]);

const bare = (s: string) => s.replace(/^"(.*)"$/, "$1").trim();

export const parseMermaidEr = (source: string): ParseResult => {
  const diagram = { ...emptyDiagram(), kind: "table" as const };
  const errors: Problem[] = [];
  const found: Problem[] = [];
  const done = (): ParseResult => ({
    diagram,
    errors,
    warnings: found.length > MAX_WARNINGS ? [...found.slice(0, MAX_WARNINGS), { line: 1, column: 1, message: `E mais ${found.length - MAX_WARNINGS} trechos que não entram.` }] : found,
  });
  if (source.length > DSL_LIMITS.source) {
    errors.push({ line: 1, column: 1, message: `Código grande demais (máximo de ${DSL_LIMITS.source} caracteres).` });
    return done();
  }

  const byName = new Map<string, DiagramNode>();
  const ids = new Set<string>();
  let count = 0;
  let open: { node: DiagramNode; line: number } | undefined;
  let header = false;
  let frontmatter = false;
  let full = false;

  const entity = (raw: string, line: number): DiagramNode | null => {
    const name = bare(raw);
    const known = byName.get(name);
    if (known) return known;
    if (diagram.nodes.length >= DSL_LIMITS.nodes) {
      if (!full) errors.push({ line, column: 1, message: `Nós demais (máximo de ${DSL_LIMITS.nodes}).` });
      full = true;
      return null;
    }
    let base = name.replace(/[^\p{L}\p{N}_]+/gu, "_");
    if (!/^[\p{L}_]/u.test(base) || RESERVED.has(base.toLowerCase())) base = `n_${base}`;
    let id = base;
    for (let n = 2; ids.has(id); n++) id = `${base}_${n}`;
    ids.add(id);
    const node: DiagramNode = { id, label: name || id, group: null, order: diagram.nodes.length };
    byName.set(name, node);
    diagram.nodes.push(node);
    return node;
  };

  const field = (text: string, line: number, column: number, node: DiagramNode) => {
    // tipo nome [PK, FK, UK] ["comentário"]
    const quote = text.indexOf('"');
    const words = (quote < 0 ? text : text.slice(0, quote)).split(/[\s,]+/).filter(Boolean);
    const [type, raw, ...keys] = words;
    if (!type || !raw) return void found.push({ line, column, message: `Campo não lido: "${shown(text)}".` });
    if (++count > DSL_LIMITS.fields) {
      if (count === DSL_LIMITS.fields + 1) errors.push({ line, column, message: `Campos ou células demais (máximo de ${DSL_LIMITS.fields} na tabela).` });
      return;
    }
    const name = raw.replace(/^\*/, "").replace(/[^\p{L}\p{N}_]+/gu, "_").replace(/^_+$/, "") || "campo";
    const out: DiagramField = { name, type };
    if (raw.startsWith("*") || keys.includes("PK")) out.key = true;
    if (keys.includes("FK")) out.ref = true;
    (node.fields ??= []).push(out);
    const lost = [...keys.filter((k) => k !== "PK" && k !== "FK").map((k) => `"${shown(k)}"`), ...(quote >= 0 ? ["o comentário"] : [])];
    if (lost.length) found.push({ line, column, message: `Do campo "${shown(name)}" não entra: ${lost.join(", ")}.` });
  };

  /** Devolve onde começa o que vem depois de um `{`, se a instrução abre um. */
  const statement = (text: string, line: number, column: number): number | undefined => {
    let pos = 0;
    const read = (pattern: RegExp) => {
      pattern.lastIndex = pos;
      const m = pattern.exec(text);
      if (m) pos = pattern.lastIndex;
      return m;
    };
    const lost = (): undefined => void found.push({ line, column, message: `Linha não lida: "${shown(text)}".` });
    const turn = /^direction\s+(TB|TD|BT|LR|RL)$/.exec(text);
    if (turn) return void (diagram.style.direction = DIRECTIONS[turn[1]]);
    const first = read(NAME);
    if (!first) return lost();
    const link = read(LINK);
    if (link) {
      const second = read(NAME);
      const rest = text.slice(pos).trim();
      if (!second || (rest && !rest.startsWith(":"))) return lost();
      const [a, b] = [entity(first[0], line), entity(second[0], line)];
      if (!a || !b) return;
      if (diagram.edges.length >= DSL_LIMITS.edges) {
        if (!errors.some((e) => e.message.startsWith("Conexões"))) errors.push({ line, column, message: `Conexões demais (máximo de ${DSL_LIMITS.edges}).` });
        return;
      }
      const label = bare(rest.slice(1).trim());
      diagram.edges.push({ from: a.id, to: b.id, async: link[2] === "..", ...(label ? { label } : {}), ends: { from: NEAR[link[1]], to: FAR[link[3]] } });
      return;
    }
    // Uma entidade, com ou sem apelido, e os campos entre chaves.
    const alias = read(ALIAS);
    while (/\s/.test(text[pos] ?? "")) pos++;
    const opens = text[pos] === "{";
    if (pos < text.length && !opens) return lost();
    const node = entity(first[0], line);
    if (node && alias && bare(alias[1])) node.label = bare(alias[1]);
    if (!opens) return;
    // Sem lugar para mais uma, os campos ainda são lidos, para não virarem instruções.
    open = { node: node ?? { id: "", label: "", group: null, order: 0 }, line };
    return pos + 1;
  };

  /** O primeiro `}` fora de aspas; aspas sem par não escondem nada. */
  const closing = (text: string) => {
    for (let i = 0; i < text.length; i++) {
      if (text[i] === "}") return i;
      const pair = text[i] === '"' ? text.indexOf('"', i + 1) : -1;
      if (pair > 0) i = pair;
    }
    return -1;
  };

  /** Dentro das chaves: um campo por linha (ou vários numa linha só, com `;`). Devolve onde começa o que vem depois do `}`. */
  const body = (text: string, line: number, column: number): number | undefined => {
    const close = closing(text);
    for (const part of (close < 0 ? text : text.slice(0, close)).split(";")) if (part.trim()) field(part.trim(), line, column, open!.node);
    if (close < 0) return;
    open = undefined;
    return close + 1;
  };

  source.replace(/\r\n?/g, "\n").split("\n").forEach((raw, i) => {
    let text = raw.trim();
    const column = raw.length - raw.trimStart().length + 1;
    if (!header && text === "---") return void (frontmatter = !frontmatter);
    if (frontmatter || !text || text.startsWith("%%")) return;
    if (!header) {
      header = true;
      text = HEADER.exec(text)?.[1] ?? "";
      if (!text) return;
    }
    // Muitos blocos cabem numa linha: um laço, porque a pilha não dá para milhares.
    let at = column;
    while (text) {
      const next: number | undefined = open ? body(text, i + 1, at) : statement(text, i + 1, at);
      if (next === undefined) return;
      const rest = text.slice(next);
      text = rest.trimStart();
      at += next + rest.length - text.length;
    }
  });
  if (open) errors.push({ line: (open as { line: number }).line, column: 1, message: 'Falta "}" para fechar os campos da entidade.' });
  if (!diagram.nodes.length && !errors.length) errors.push({ line: 1, column: 1, message: "O erDiagram não tem nenhuma entidade." });
  return done();
};
