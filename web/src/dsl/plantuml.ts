// PlantUML de componentes, classes, casos de uso e implantação → o mesmo diagrama da linguagem do
// Draw, para passar pelo mesmo layout e compilador. PlantUML não diz posições. Sequência,
// atividade e estado não entram por aqui. Lê linha a linha, sem regex com quantificador aninhado.

import { DSL_LIMITS, emptyDiagram, type Diagram, type DiagramNode, type ParseResult, type Problem, type Role } from "./model.ts";

/** O código começa como PlantUML? Comentários de uma linha antes do `@startuml` não contam. */
export const isPlantUml = (source: string) => {
  const first = source.split("\n").find((l) => l.trim() && !l.trim().startsWith("'"));
  return !!first && first.trim().startsWith("@startuml");
};

interface Kind {
  icon?: string;
  role?: Role;
}

const KINDS: Record<string, Kind> = {
  component: {},
  interface: {},
  class: {},
  object: {},
  rectangle: {},
  usecase: {},
  agent: {},
  artifact: { icon: "file" },
  node: { icon: "server" },
  database: { icon: "database", role: "dados" },
  storage: { icon: "disk", role: "dados" },
  queue: { icon: "queue", role: "mensageria" },
  cloud: { icon: "cloud" },
  actor: { icon: "user" },
  package: {},
  frame: {},
  folder: {},
};

// Primeira palavra que só existe nos diagramas que não são lidos.
const OTHERS = new Set(["participant", "activate", "deactivate", "start", "stop", "if", "while", "fork", "state", "autonumber"]);
const IGNORED = new Set(["skinparam", "title", "header", "footer", "hide", "show", "scale", "caption", "legend", "note", "endlegend", "end", "!theme", "!pragma", "remove", "newpage"]);

const RESERVED = new Set(["grupo", "group", "estilo", "style"]);
const ID = /^[\p{L}_][\p{L}\p{N}_]*$/u;
/** Traço de ligação: `-->`, `..>`, `<|--`, `*--`, `-left->`, `-[#red]->`, `--`. */
const ARROW = /^[<|*o#x}{+^]{0,2}(?:-|\.)[-.a-z]*(?:\[[^\]]{0,60}\])?[-.a-z]*[>|*o#x}{+^]{0,2}$/;

const CLOSERS: Record<string, string> = { '"': '"', "[": "]", "(": ")", ":": ":" };

/** Palavras da linha; `"a b"`, `[a b]`, `(a b)` e `:a b:` são uma só. */
export const tokens = (line: string): string[] => {
  const out: string[] = [];
  let i = 0;
  while (i < line.length) {
    const c = line[i];
    if (c === " " || c === "\t") {
      i++;
      continue;
    }
    if (c === ":" && (out.length >= 3 || line[i + 1] === " " || line[i + 1] === undefined)) {
      // O `:` depois da ligação abre o rótulo, que vai até o fim.
      out.push(":", line.slice(i + 1).trim());
      break;
    }
    if (c === "{" || c === "}") {
      out.push(c);
      i++;
      continue;
    }
    const close = CLOSERS[c];
    const end = close ? line.indexOf(close, i + 1) : -1;
    if (end > i) {
      out.push(line.slice(i, end + 1));
      i = end + 1;
      continue;
    }
    let j = i + 1;
    // Dentro de `-[#red]->` os colchetes são do traço.
    while (j < line.length && !' \t"(:{}'.includes(line[j]) && !(line[j] === "[" && !"-.".includes(line[j - 1]))) j++;
    out.push(line.slice(i, j));
    i = j;
  }
  return out;
};

const unwrap = (token: string) => (token.length > 1 && CLOSERS[token[0]] === token[token.length - 1] ? token.slice(1, -1).trim() : token);
const label = (text: string) => text.replace(/\\n/g, " ").replace(/^"(.*)"$/, "$1").trim();

export const parsePlantUml = (source: string): ParseResult => {
  const diagram: Diagram = emptyDiagram();
  const errors: Problem[] = [];
  const warnings: Problem[] = [];
  const fail = (line: number, message: string) => errors.push({ line, column: 1, message });
  if (source.length > DSL_LIMITS.source) {
    fail(1, `Código grande demais (máximo de ${DSL_LIMITS.source} caracteres).`);
    return { diagram, errors, warnings };
  }
  diagram.style.direction = "down";

  const byName = new Map<string, DiagramNode>();
  const used = new Set<string>();
  const open: (string | null)[] = [];
  let order = 0;
  /** Corpo de classe ou nota de várias linhas, que não vai para o desenho. */
  let skip: "" | "}" | "end note" | "'/" = "";
  const current = () => [...open].reverse().find((k) => k !== null) ?? null;

  const newId = (name: string) => {
    let id = ID.test(name) && !RESERVED.has(name.toLowerCase()) ? name : `n${used.size + 1}`;
    while (used.has(id)) id = `${id}_`;
    used.add(id);
    return id;
  };

  const node = (name: string, text: string | undefined, kind: Kind, line: number): DiagramNode | undefined => {
    let found = byName.get(name);
    if (!found) {
      if (byName.size >= DSL_LIMITS.nodes) {
        fail(line, `Nós demais (máximo de ${DSL_LIMITS.nodes}).`);
        return undefined;
      }
      found = { id: newId(name), label: label(text ?? name), group: current(), order: order++, ...kind };
      byName.set(name, found);
      diagram.nodes.push(found);
    } else if (text !== undefined) Object.assign(found, { label: label(text), ...kind, group: current() });
    return found;
  };

  /** `Nome`, `[Componente]`, `(Caso de uso)`, `:Ator:` ou `"Texto"` numa ligação. */
  const reference = (token: string, line: number) => {
    const kind = token[0] === ":" ? KINDS.actor : {};
    return node(unwrap(token), undefined, kind, line);
  };

  /** `database "Texto" as apelido`, `component apelido as "Texto"`, `[Texto] as apelido`. */
  const declare = (words: string[], kind: Kind, container: boolean, line: number) => {
    const rest = words.filter((w) => !w.startsWith("<<") && !w.endsWith(">>") && !w.startsWith("#"));
    const opens = rest[rest.length - 1] === "{";
    if (opens) rest.pop();
    const [first, as, second] = rest;
    if (!first) return fail(line, "Falta o nome.");
    let name = unwrap(first);
    let text: string | undefined = name;
    if (as === "as" && second) {
      // O lado entre aspas, colchetes ou parênteses é o texto; o outro, o apelido.
      if (CLOSERS[second[0]]) text = unwrap(second);
      else [name, text] = [second, name];
    }
    if (opens && container) {
      if (open.filter((k) => k !== null).length >= DSL_LIMITS.depth) return fail(line, `Grupos aninhados demais (máximo de ${DSL_LIMITS.depth}).`);
      const key = `g${diagram.groups.length + 1}`;
      diagram.groups.push({ key, name: label(text), parent: current(), order: order++, ...(kind.role ? { role: kind.role } : {}) });
      open.push(key);
      return;
    }
    node(name, text, kind, line);
    if (opens) skip = "}";
  };

  const lines = source.replace(/\r\n?/g, "\n").split("\n");
  for (let i = 0; i < lines.length && errors.length < 20; i++) {
    const line = i + 1;
    const text = lines[i].trim();
    if (skip) {
      if (skip === "'/" ? text.includes("'/") : text === skip || (skip === "end note" && text === "endnote")) skip = "";
      continue;
    }
    if (!text || text.startsWith("'") || text.startsWith("@")) continue;
    if (text.startsWith("/'")) {
      if (!text.includes("'/")) skip = "'/";
      continue;
    }
    if (text === "left to right direction") {
      diagram.style.direction = "right";
      continue;
    }
    if (text === "top to bottom direction") continue;
    if (text === "}") {
      if (!open.length) fail(line, '"}" sem grupo aberto.');
      open.pop();
      continue;
    }
    const words = tokens(text);
    const first = words[0].toLowerCase();
    const arrow = words.findIndex((w, at) => at > 0 && at < 3 && ARROW.test(w));
    if (arrow > 0) {
      // Multiplicidades ("1", "*") ficam entre o nome e o traço.
      const left = words[0];
      let at = arrow + 1;
      if (words[at]?.startsWith('"') && words[at + 1] && words[at + 1] !== ":") at++;
      const right = words[at];
      if (!right) {
        fail(line, "Falta o destino da ligação.");
        continue;
      }
      const a = reference(left, line);
      const b = reference(right, line);
      if (!a || !b) continue;
      if (diagram.edges.length >= DSL_LIMITS.edges) {
        fail(line, `Conexões demais (máximo de ${DSL_LIMITS.edges}).`);
        continue;
      }
      const link = words[arrow];
      const back = link.startsWith("<") && !link.endsWith(">");
      const note = words[at + 1] === ":" ? label(words[at + 2] ?? "") : "";
      diagram.edges.push({ from: (back ? b : a).id, to: (back ? a : b).id, async: link.includes("."), ...(note ? { label: note } : {}) });
      continue;
    }
    if (OTHERS.has(first) || (first.startsWith(":") && text.endsWith(";"))) {
      fail(line, "Do PlantUML, só entram diagramas de componentes, classes, casos de uso e implantação.");
      break;
    }
    if (IGNORED.has(first)) {
      warnings.push({ line, column: 1, message: `"${words[0]}" é ignorado.` });
      if (first === "note" && !text.includes(":") && !text.includes('"')) skip = "end note";
      else if (text.endsWith("{")) skip = "}";
      continue;
    }
    const keyword = first === "abstract" && words[1] === "class" ? words.splice(0, 1) && "class" : first === "abstract" || first === "enum" ? "class" : first;
    if (KINDS[keyword]) {
      const kind = KINDS[keyword];
      declare(words.slice(1), kind, keyword !== "class" && keyword !== "object", line);
      continue;
    }
    if (first[0] === "[" || first[0] === "(" || (first[0] === ":" && first.endsWith(":"))) {
      declare(words, first[0] === ":" ? KINDS.actor : {}, false, line);
      continue;
    }
    fail(line, "Trecho não reconhecido.");
  }
  if (open.length) fail(lines.length, 'Falta "}" para fechar o grupo.');
  if (!diagram.nodes.length && !errors.length) fail(1, "O PlantUML não tem nenhum elemento para desenhar.");
  return { diagram, errors, warnings };
};
