// Mermaid `erDiagram` → a tabela com entidades da linguagem do Draw (#440). Entra o básico: entidades, campos com PK e FK, e
// relações com cardinalidade. O que não se lê sai com aviso e não para a leitura.

import { DSL_LIMITS, emptyDiagram, type Cardinality, type DiagramField, type DiagramNode, type Direction, type ParseResult, type Problem } from "./model.ts";
import { shown } from "./parser.ts";

const HEADER = /^erDiagram(?![\p{L}\p{N}_-])/u;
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
const ALIAS = /\s*\[(\s*"[^"\n]*"\s*|[^\]\n]*)\]/y;
/** Acima disto, um aviso só diz quantos ficaram de fora. */
const MAX_WARNINGS = 30;
const RESERVED = new Set(["grupo", "group", "estilo", "style"]);

const bare = (s: string) => s.trim().replace(/^"(.*)"$/, "$1").trim();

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

  /**
   * Uma instrução, sem o `{` que a termina (`opens` diz se há um). `whole` é o resto da linha, só para o aviso. Falso: a linha acaba aqui.
   */
  const statement = (text: string, line: number, column: number, opens: boolean, whole: () => string): boolean => {
    let pos = 0;
    const read = (pattern: RegExp) => {
      pattern.lastIndex = pos;
      const m = pattern.exec(text);
      if (m) pos = pattern.lastIndex;
      return m;
    };
    const lost = () => {
      found.push({ line, column, message: `Linha não lida: "${shown(whole())}".` });
      return false;
    };
    const turn = opens ? null : /^direction\s+(TB|TD|BT|LR|RL)$/.exec(text);
    if (turn) {
      diagram.style.direction = DIRECTIONS[turn[1]];
      return false;
    }
    const first = read(NAME);
    if (!first) return lost();
    const link = read(LINK);
    if (link) {
      const second = read(NAME);
      const rest = text.slice(pos).trim();
      if (!second || (rest && !rest.startsWith(":"))) return lost();
      const [a, b] = [entity(first[0], line), entity(second[0], line)];
      if (!a || !b) return false;
      if (diagram.edges.length >= DSL_LIMITS.edges) {
        if (!errors.some((e) => e.message.startsWith("Conexões"))) errors.push({ line, column, message: `Conexões demais (máximo de ${DSL_LIMITS.edges}).` });
        return false;
      }
      const label = bare(rest.slice(1).trim());
      diagram.edges.push({ from: a.id, to: b.id, async: link[2] === "..", ...(label ? { label } : {}), ends: { from: NEAR[link[1]], to: FAR[link[3]] } });
      return false;
    }
    // Uma entidade, com ou sem apelido, e os campos entre chaves.
    const alias = read(ALIAS);
    if (text.slice(pos).trim()) return lost();
    const node = entity(first[0], line);
    if (node && alias && bare(alias[1])) node.label = bare(alias[1]);
    // Sem lugar para mais uma, os campos ainda são lidos, para não virarem instruções.
    if (opens) open = { node: node ?? { id: "", label: "", group: null, order: 0 }, line };
    return opens;
  };

  /**
   * Uma linha, em pedaços: cada instrução até o `{` dela, e cada bloco até o `}`. Um passo por letra, sem voltar ao resto da
   * linha a cada pedaço: cabem milhares de blocos numa linha, e o servidor lê isto num interpretador lento.
   */
  const pieces = (text: string, line: number, column: number) => {
    // Só a última aspa pode ficar sem par, e essa não esconde nada.
    const last = text.lastIndexOf('"');
    let from = 0;
    /** O primeiro `mark` fora de aspas, a partir de `from`; -1 sem nenhum, ou quando antes dele há uma relação, que vai até o fim da linha. */
    const next = (mark: "{" | "}") => {
      for (let i = from; i < text.length; i++) {
        const c = text[i];
        if (c === mark) return i;
        if (c === '"' && i < last) i = text.indexOf('"', i + 1);
        else if (mark === "{" && (c === "-" || c === ".") && text[i + 1] === c && text.slice(Math.max(from, i - 2), i) in NEAR && text.slice(i + 2, i + 4) in FAR) return -1;
      }
      return -1;
    };
    while (from < text.length) {
      if (open) {
        const close = next("}");
        const { node } = open;
        for (const part of text.slice(from, close < 0 ? text.length : close).split(";")) if (part.trim()) field(part.trim(), line, column + from, node);
        if (close < 0) return;
        open = undefined;
        from = close + 1;
      } else {
        while (/\s/.test(text[from] ?? "")) from++;
        if (from >= text.length) return;
        const start = from;
        const brace = next("{");
        if (!statement(text.slice(start, brace < 0 ? text.length : brace).trimEnd(), line, column + start, brace >= 0, () => text.slice(start))) return;
        from = brace + 1;
      }
    }
  };

  source.replace(/\r\n?/g, "\n").split("\n").forEach((raw, i) => {
    let text = raw.trim();
    const column = raw.length - raw.trimStart().length + 1;
    if (!header && text === "---") return void (frontmatter = !frontmatter);
    if (frontmatter || !text || text.startsWith("%%")) return;
    if (!header) {
      header = true;
      text = text.replace(HEADER, "").trim().replace(/^;/, "").trim();
      if (!text) return;
    }
    pieces(text, i + 1, column);
  });
  if (open) errors.push({ line: (open as { line: number }).line, column: 1, message: 'Falta "}" para fechar os campos da entidade.' });
  if (!diagram.nodes.length && !errors.length) errors.push({ line: 1, column: 1, message: "O erDiagram não tem nenhuma entidade." });
  return done();
};
