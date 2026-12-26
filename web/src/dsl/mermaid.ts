// Mermaid `flowchart`/`graph` → o mesmo diagrama da linguagem do Draw, para passar pelo mesmo
// layout e compilador. Outros tipos de diagrama não entram por aqui.

import { DSL_LIMITS, emptyDiagram, type Diagram, type DiagramNode, type Direction, type ParseResult, type Problem, type Shape } from "./model.ts";

const HEADER = /^\s*(flowchart|graph)(\s+(TB|TD|BT|LR|RL))?\s*(?:;\s*)?$/;
const DIRECTIONS: Record<string, Direction> = { TB: "down", TD: "down", BT: "up", LR: "right", RL: "left" };

/** O código começa como um flowchart Mermaid? Comentários e frontmatter antes dele não contam. */
export const isMermaidFlowchart = (source: string) => {
  const first = source.replace(/^\s*---\n[\s\S]*?\n---\n/, "").split("\n").find((l) => l.trim() && !l.trim().startsWith("%%"));
  return !!first && HEADER.test(first.split(";")[0]);
};

// Do mais longo para o mais curto: `((` antes de `(`.
// `{…}` (decisão) e `((…))` (início e fim) têm forma própria; o cilindro, o ícone de banco; o resto, caixa.
const SHAPES: [string, string, string?, Shape?][] = [
  ["((", "))", undefined, "terminal"],
  ["([", "])"],
  ["[(", ")]", "database"],
  ["[[", "]]"],
  ["{{", "}}"],
  ["[", "]"],
  ["(", ")"],
  ["{", "}", undefined, "decision"],
  [">", "]"],
];

const ID = /[\p{L}\p{N}_](?:[\p{L}\p{N}_]|-(?=[\p{L}\p{N}_]))*/uy;
// `-->`, `---`, `-.->`, `==>`, `--x`, `--o`, e as formas com texto no meio (`-- texto -->`).
const LINK = /\s*(?:<?(-{2,}[>xo]|-{3,}|-\.+->|-\.+-|={2,}>|={3,}))\s*/y;
// O espaço dos dois lados do texto só é conferido (sem consumir): com `\s+` em volta do trecho
// preguiçoso, uma linha com muitos espaços travava a aba.
const TEXT_LINK = /\s*(--|-\.|==)(?=\s)([^|\n]*?)(?<=\s)(-{2,}>|-{3,}|\.+->|\.+-|={2,}>|={3,})\s*/y;

const RESERVED = new Set(["grupo", "group", "estilo", "style"]);

const clean = (label: string) =>
  label
    .trim()
    .replace(/^"(.*)"$/, "$1")
    .replace(/^`(.*)`$/, "$1")
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/#quot;/g, '"')
    .trim();

class Stop extends Error {
  column: number;
  constructor(column: number, message: string) {
    super(message);
    this.column = column;
  }
}

export const parseMermaid = (source: string): ParseResult => {
  const diagram: Diagram = emptyDiagram();
  const errors: Problem[] = [];
  const warnings: Problem[] = [];
  if (source.length > DSL_LIMITS.source) {
    return { diagram, errors: [{ line: 1, column: 1, message: `Código grande demais (máximo de ${DSL_LIMITS.source} caracteres).` }], warnings };
  }

  const nodes = new Map<string, DiagramNode>();
  const subgraphs = new Set<string>();
  const open: { key: string; line: number }[] = [];
  let order = 0;
  let header = false;
  let frontmatter = false;
  const current = () => open[open.length - 1]?.key ?? null;

  /** `key` é um subgraph de dentro de `outer` (`null`: fora de todos). */
  const encloses = (outer: string | null, key: string | null) => {
    for (let k = key; k && k !== outer; ) {
      k = diagram.groups.find((g) => g.key === k)!.parent;
      if (k === outer) return true;
    }
    return false;
  };

  const dslId = (raw: string) => (RESERVED.has(raw.toLowerCase()) || /^\p{N}/u.test(raw) ? `n_${raw}` : raw);

  const statement = (text: string, offset: number, line: number) => {
    let pos = 0;
    const read = (pattern: RegExp) => {
      pattern.lastIndex = pos;
      const m = pattern.exec(text);
      if (m) pos = pattern.lastIndex;
      return m;
    };

    const nodeRef = () => {
      const at = pos;
      const m = read(ID);
      if (!m) throw new Stop(offset + pos + 1, "Falta o id de um nó.");
      if (subgraphs.has(m[0])) throw new Stop(offset + at + 1, "Conexão com um subgraph não é suportada: ligue a um nó dele.");
      const id = dslId(m[0]);
      let node = nodes.get(id);
      if (!node) {
        if (nodes.size >= DSL_LIMITS.nodes) throw new Stop(offset + at + 1, `Nós demais (máximo de ${DSL_LIMITS.nodes}).`);
        node = { id, label: m[0], group: current(), order: order++ };
        nodes.set(id, node);
        diagram.nodes.push(node);
      } else if (encloses(node.group, current())) {
        // Citado antes, de fora: o nó é do subgraph em que aparece (o mais interno).
        node.group = current();
      }
      const shape = SHAPES.find(([start]) => text.startsWith(start, pos));
      if (shape) {
        const [start, end, icon, form] = shape;
        const from = pos + start.length;
        const quoted = text[from] === '"' ? text.indexOf('"', from + 1) : -1;
        const to = text.indexOf(end, quoted < 0 ? from : quoted + 1);
        if (to < 0) throw new Stop(offset + pos + 1, `Falta "${end}" para fechar o rótulo.`);
        node.label = clean(text.slice(from, to)) || m[0];
        // O nó tem forma ou ícone, nunca os dois; vale o da última vez que ele foi escrito.
        if (icon) {
          node.icon = icon;
          node.role = "dados";
          delete node.shape;
        } else if (form) {
          node.shape = form;
          delete node.icon;
        } else delete node.shape;
        pos = to + end.length;
      }
      if (text.startsWith(":::", pos)) {
        pos += 3;
        read(ID);
      }
      return node.id;
    };

    const nodeList = () => {
      const list = [nodeRef()];
      while (read(/\s*&\s*/y)) list.push(nodeRef());
      return list;
    };

    let from = nodeList();
    while (pos < text.length) {
      let label: string | undefined;
      let link: string;
      const worded = read(TEXT_LINK);
      if (worded) {
        link = worded[1] + worded[3];
        label = clean(worded[2]) || undefined;
      } else {
        const plain = read(LINK);
        if (!plain) {
          if (!text.slice(pos).trim()) return;
          const at = pos + text.slice(pos).search(/\S/);
          throw new Stop(offset + at + 1, "Trecho não reconhecido.");
        }
        link = plain[1];
        const piped = read(/\|([^|]*)\|\s*/y);
        if (piped) label = clean(piped[1]) || undefined;
      }
      const to = nodeList();
      for (const a of from) {
        for (const b of to) {
          if (diagram.edges.length >= DSL_LIMITS.edges) throw new Stop(offset + 1, `Conexões demais (máximo de ${DSL_LIMITS.edges}).`);
          diagram.edges.push({ from: a, to: b, async: link.includes("."), label });
        }
      }
      if (!link.includes(">")) warnings.push({ line, column: offset + 1, message: "Conexão sem seta virou conexão com seta." });
      from = to;
    }
  };

  const instruction = (text: string, offset: number, line: number) => {
    const ignored = /^(style|classDef|class|linkStyle|click|direction|accTitle|accDescr)(?![\p{L}\p{N}_-])/u.exec(text);
    // "style --> b" é um nó com esse nome, não a instrução.
    if (ignored && !/^\S+\s*[-=<&]/.test(text)) {
      warnings.push({ line, column: offset + 1, message: `"${ignored[1]}" é ignorado.` });
      return;
    }
    statement(text, offset, line);
  };

  source.replace(/\r\n?/g, "\n").split("\n").forEach((raw, i) => {
    const line = i + 1;
    const text = raw.trim();
    const offset = raw.length - raw.trimStart().length;
    if (!header && text === "---") {
      frontmatter = !frontmatter;
      return;
    }
    if (frontmatter || !text || text.startsWith("%%")) return;
    try {
      if (!header) {
        const [first, ...rest] = splitStatements(text);
        const m = HEADER.exec(first);
        if (!m) throw new Stop(offset + 1, "Só diagramas flowchart ou graph são lidos aqui.");
        header = true;
        const direction = DIRECTIONS[m[3] ?? "TB"];
        diagram.style.direction = direction;
        for (const part of rest) instruction(part, offset, line);
        return;
      }
      const sub = /^subgraph(?:\s+(.*))?$/.exec(text);
      if (sub) {
        const rest = (sub[1] ?? "").replace(/;$/, "").trim();
        const titled = /^([^\s[]+)\s*\[(.*)\]$/.exec(rest);
        const name = clean(titled ? titled[2] : rest);
        const key = `g${diagram.groups.length + 1}`;
        diagram.groups.push({ key, name, parent: current(), order: order++ });
        const sid = titled ? titled[1] : rest;
        subgraphs.add(sid);
        open.push({ key, line });
        if (nodes.has(dslId(sid))) throw new Stop(offset + 1, `Conexão com o subgraph "${sid}" não é suportada: ligue a um nó dele.`);
        if (open.length > DSL_LIMITS.depth) throw new Stop(offset + 1, `Grupos aninhados demais (máximo de ${DSL_LIMITS.depth}).`);
        return;
      }
      if (/^end\s*;?$/.test(text)) {
        if (!open.pop()) throw new Stop(offset + 1, '"end" sem subgraph aberto.');
        return;
      }
      for (const part of splitStatements(text)) instruction(part, offset, line);
    } catch (e) {
      if (!(e instanceof Stop)) throw e;
      errors.push({ line, column: e.column, message: e.message });
    }
  });

  if (!header && !errors.length) errors.push({ line: 1, column: 1, message: "Falta a linha flowchart ou graph." });
  for (const g of open) errors.push({ line: g.line, column: 1, message: 'Falta "end" para fechar o subgraph.' });
  return { diagram, errors, warnings };
};

/** Separa por `;` fora de aspas e de rótulos. */
const splitStatements = (text: string) => {
  const parts: string[] = [];
  let depth = 0;
  let quoted = false;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') quoted = !quoted;
    else if (quoted) continue;
    else if (c === "[" || c === "(" || c === "{") depth++;
    else if (c === "]" || c === ")" || c === "}") depth--;
    else if (c === ";" && depth <= 0) {
      parts.push(text.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(text.slice(start));
  return parts.map((p) => p.trim()).filter(Boolean);
};
