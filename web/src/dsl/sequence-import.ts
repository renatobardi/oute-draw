// Mermaid `sequenceDiagram` e PlantUML de sequência → o diagrama de sequência da linguagem (#382).
// Entra o básico: participantes, mensagens (cheias ou tracejadas) e autochamada, na ordem em que
// aparecem. Blocos (`alt`, `loop`…), notas e ativações não entram: cada um é avisado, e as mensagens
// de dentro dos blocos entram na ordem. Lê linha a linha, sem regex com quantificador aninhado.

import { DSL_LIMITS, emptyDiagram, type Diagram, type DiagramNode, type ParseResult, type Problem } from "./model.ts";
import { tokens } from "./plantuml.ts";
import { KEYWORDS, fold } from "./vocab.ts";

const PLAIN = /^[\p{L}_](?:[\p{L}\p{N}_]|-(?=[\p{L}\p{N}_]))*$/u;
const RESERVED = new Set<string>([...Object.values(KEYWORDS.pt), ...Object.values(KEYWORDS.en)]);

/** Participantes e mensagens de um diagrama que se monta aos poucos. */
const cast = (fail: (line: number, column: number, message: string) => void) => {
  const diagram: Diagram = { ...emptyDiagram(), kind: "sequence" };
  const byName = new Map<string, DiagramNode>();
  const used = new Set<string>();
  let order = 0;

  const newId = (name: string) => {
    let id = PLAIN.test(name) && !RESERVED.has(fold(name)) ? name : `p${used.size + 1}`;
    while (used.has(id)) id = `${id}_`;
    used.add(id);
    return id;
  };

  const participant = (name: string, line: number, label?: string, extra: Partial<DiagramNode> = {}): DiagramNode | undefined => {
    let found = byName.get(name);
    if (!found) {
      if (byName.size >= DSL_LIMITS.nodes) {
        fail(line, 1, `Participantes demais (máximo de ${DSL_LIMITS.nodes}).`);
        return undefined;
      }
      found = { id: newId(name), label: label || name, group: null, order: order++, ...extra };
      byName.set(name, found);
      diagram.nodes.push(found);
    } else if (label) Object.assign(found, { label, ...extra });
    return found;
  };

  const message = (from: string, to: string, dashed: boolean, text: string | undefined, line: number) => {
    if (diagram.edges.length >= DSL_LIMITS.edges) return fail(line, 1, `Mensagens demais (máximo de ${DSL_LIMITS.edges}).`);
    const a = participant(from, line);
    const b = participant(to, line);
    if (!a || !b) return undefined;
    const label = text?.replace(/\s+/g, " ").trim();
    diagram.edges.push({ from: a.id, to: b.id, async: dashed, ...(label ? { label } : {}) });
    return undefined;
  };

  return { diagram, participant, message };
};

/** Rótulo de uma mensagem Mermaid: `<br/>` e `#quot;` como o Mermaid os lê. */
const mermaidText = (s: string) => s.replace(/<br\s*\/?>/gi, " ").replace(/#quot;/g, '"').trim();

// Do mais longo para o mais curto: `-->>` antes de `->>` e de `->`.
const MERMAID_ARROWS = ["-->>", "->>", "--x", "-x", "--)", "-)", "-->", "->"];

/** O trecho `a ->> b` de uma linha, antes dos dois-pontos. */
const mermaidArrow = (head: string): { at: number; arrow: string } | null => {
  for (let i = 1; i < head.length; i++) {
    if (head[i] !== "-") continue;
    const arrow = MERMAID_ARROWS.find((a) => head.startsWith(a, i));
    if (arrow) return { at: i, arrow };
  }
  return null;
};

const MERMAID_IGNORED = new Set(["autonumber", "title", "note", "activate", "deactivate", "link", "links", "properties", "details", "destroy", "acctitle", "accdescr"]);
const MERMAID_OPEN = new Set(["alt", "opt", "loop", "par", "critical", "break", "rect", "box"]);
const MERMAID_BRANCH = new Set(["else", "and", "option"]);

export const isMermaidSequence = (source: string) => {
  const first = source.replace(/^\s*---\n[\s\S]*?\n---\n/, "").split("\n").find((l) => l.trim() && !l.trim().startsWith("%%"));
  return !!first && /^\s*sequenceDiagram\s*;?\s*$/.test(first);
};

export const parseMermaidSequence = (source: string): ParseResult => {
  const errors: Problem[] = [];
  const warnings: Problem[] = [];
  const fail = (line: number, column: number, message: string) => errors.push({ line, column, message });
  const warn = (line: number, message: string) => warnings.push({ line, column: 1, message });
  const built = cast(fail);
  if (source.length > DSL_LIMITS.source) {
    fail(1, 1, `Código grande demais (máximo de ${DSL_LIMITS.source} caracteres).`);
    return { diagram: built.diagram, errors, warnings };
  }

  let header = false;
  let frontmatter = false;
  const blocks: string[] = [];
  const statement = (text: string, line: number) => {
    const word = /^[\p{L}]+/u.exec(text)?.[0].toLowerCase() ?? "";
    const rest = text.slice(word.length);
    // `participant`/`actor`, com `as` para o nome que aparece; `create participant` também.
    const declared = /^(?:create\s+)?(participant|actor)\s+(.+)$/i.exec(text);
    if (declared) {
      const body = declared[2];
      const as = body.indexOf(" as ");
      const id = (as < 0 ? body : body.slice(0, as)).split("@")[0].trim();
      const label = as < 0 ? undefined : mermaidText(body.slice(as + 4)).replace(/^"(.*)"$/, "$1");
      if (!id) return fail(line, 1, "Falta o nome do participante.");
      built.participant(id, line, label, declared[1].toLowerCase() === "actor" ? { icon: "user" } : {});
      return undefined;
    }
    if (MERMAID_OPEN.has(word) && (rest === "" || /^\s/.test(rest))) {
      blocks.push(word);
      return warn(line, `"${word}" é ignorado: as mensagens de dentro entram, na ordem.`);
    }
    if (MERMAID_BRANCH.has(word) && (rest === "" || /^\s/.test(rest))) return warn(line, `"${word}" é ignorado: as mensagens de dentro entram, na ordem.`);
    if (word === "end" && rest.trim() === "") {
      if (!blocks.pop()) fail(line, 1, '"end" sem bloco aberto.');
      return undefined;
    }
    if (MERMAID_IGNORED.has(word) && (rest === "" || /^[\s:]/.test(rest))) return warn(line, `"${word}" é ignorado.`);
    const head = text.indexOf(":") < 0 ? text : text.slice(0, text.indexOf(":"));
    const found = mermaidArrow(head);
    if (!found) return fail(line, 1, "Trecho não reconhecido.");
    const from = head.slice(0, found.at).trim();
    // `+` e `-` depois da seta ativam e desativam a linha de vida; aqui não contam.
    const to = head.slice(found.at + found.arrow.length).replace(/^[+-]/, "").trim();
    if (!from || !to) return fail(line, 1, "Falta o participante de uma ponta da mensagem.");
    const colon = text.indexOf(":");
    built.message(from, to, found.arrow.startsWith("--"), colon < 0 ? undefined : mermaidText(text.slice(colon + 1)), line);
    return undefined;
  };

  source.replace(/\r\n?/g, "\n").split("\n").forEach((raw, i) => {
    const line = i + 1;
    const text = raw.trim();
    if (!header && text === "---") {
      frontmatter = !frontmatter;
      return;
    }
    if (frontmatter || !text || text.startsWith("%%")) return;
    if (!header) {
      if (!/^sequenceDiagram\s*;?$/.test(text)) fail(line, 1, "Falta a linha sequenceDiagram.");
      header = true;
      return;
    }
    for (const part of text.split(";")) if (part.trim()) statement(part.trim(), line);
  });

  for (let n = blocks.length; n > 0; n--) fail(1, 1, 'Falta "end" para fechar um bloco.');
  if (!built.diagram.nodes.length && !errors.length) fail(1, 1, "O diagrama não tem nenhum participante.");
  return { diagram: built.diagram, errors, warnings };
};

// ---------------------------------------------------------------- PlantUML

/** Palavras que só existem no PlantUML de sequência. */
const PLANTUML_ONLY = new Set(["participant", "autonumber", "activate", "deactivate", "boundary", "control", "collections", "alt", "opt", "loop", "par", "critical", "ref", "return", "create", "destroy", "box"]);
/** Declarações que o PlantUML de sequência aceita e os outros tipos também. */
const PLANTUML_SHARED = new Set(["actor", "database", "queue", "entity"]);
/** Primeira palavra do que não é de sequência nem é só um aviso: componentes, classes, casos de uso, implantação. */
const PLANTUML_QUIET = new Set(["skinparam", "title", "header", "footer", "hide", "show", "scale", "legend", "endlegend", "!theme", "!pragma", "newpage", "note", "end", "else"]);

// `->`, `-->`, `->>`, `<-`, `<->`, `-\`, `->x`, `-[#red]>`; sem quantificador aninhado.
const SEQ_ARROW = /<{0,2}-{1,2}(?:\[[^\]\n]{0,60}\])?[>x\\/o]{0,2}/y;

const unquote = (s: string) => s.trim().replace(/^"(.*)"$/, "$1").trim();

/** `a -> b : texto`: onde a seta está na linha, antes do texto. */
const plantArrow = (head: string): { at: number; arrow: string } | null => {
  for (let i = 1; i < head.length - 1; i++) {
    if (head[i] !== "-" && head[i] !== "<") continue;
    SEQ_ARROW.lastIndex = i;
    const m = SEQ_ARROW.exec(head);
    // Precisa de pelo menos um traço, e de nome dos dois lados.
    if (m && m[0].includes("-") && head.slice(0, i).trim() && head.slice(i + m[0].length).trim()) return { at: i, arrow: m[0] };
  }
  return null;
};

const messageParts = (line: string) => {
  const colon = line.indexOf(":");
  const head = colon < 0 ? line : line.slice(0, colon);
  const found = plantArrow(head);
  return found ? { head, found, text: colon < 0 ? undefined : line.slice(colon + 1) } : null;
};

/** Primeira palavra de uma linha que fala de outra coisa e pode ter `->` no texto. */
const NOT_A_MESSAGE = new Set(["title", "note", "rnote", "hnote", "legend", "header", "footer", "skinparam", "hide", "show", "scale", "ref", "return", "activate", "deactivate", "destroy", "autonumber", "newpage", "create", "end", "else", "group", "!theme", "!pragma"]);

/** O PlantUML é de sequência? Por uma palavra que só existe nela, ou por trazer só mensagens entre nomes simples. */
export const isPlantUmlSequence = (source: string) => {
  if (source.length > DSL_LIMITS.source) return false;
  let messages = 0;
  for (const raw of source.split("\n")) {
    const text = raw.trim();
    if (!text || text.startsWith("'") || text.startsWith("@") || text.startsWith("/'")) continue;
    const first = text.split(/\s/, 1)[0].toLowerCase();
    if (PLANTUML_ONLY.has(first) || text.startsWith("==") || text === "..." || text.startsWith("|||")) return true;
    if (PLANTUML_QUIET.has(first) || NOT_A_MESSAGE.has(first)) continue;
    if (PLANTUML_SHARED.has(first)) continue;
    const message = messageParts(text);
    // Nome com colchete, parêntese, chaves ou o desenho de uma relação de classes é de outro tipo de diagrama.
    const names = message?.head.replace(message.found.arrow, "").replace(/(?:\+\+|--|\*\*|!!)\s*$/, "") ?? "";
    if (!message || /[[\](){}|*^+#]/.test(names)) return false;
    messages++;
  }
  return messages > 0;
};

const PLANTUML_KINDS: Record<string, Partial<DiagramNode>> = {
  participant: {},
  actor: { icon: "user" },
  boundary: {},
  control: {},
  entity: {},
  collections: {},
  database: { icon: "database", role: "dados" },
  queue: { icon: "queue", role: "mensageria" },
};

const PLANTUML_BLOCK_OPEN = new Set(["alt", "opt", "loop", "par", "critical", "break", "group", "box"]);

export const parsePlantUmlSequence = (source: string): ParseResult => {
  const errors: Problem[] = [];
  const warnings: Problem[] = [];
  const fail = (line: number, column: number, message: string) => errors.push({ line, column, message });
  const built = cast(fail);
  if (source.length > DSL_LIMITS.source) {
    fail(1, 1, `Código grande demais (máximo de ${DSL_LIMITS.source} caracteres).`);
    return { diagram: built.diagram, errors, warnings };
  }
  const blocks: string[] = [];
  let skip: "" | "end note" | "end title" | "end legend" | "}" | "'/" = "";

  const lines = source.replace(/\r\n?/g, "\n").split("\n");
  for (let i = 0; i < lines.length && errors.length < 20; i++) {
    const line = i + 1;
    const text = lines[i].trim();
    if (skip) {
      const closed = skip === "'/" ? text.includes("'/") : skip === "}" ? text === "}" : text.replace(/\s+/g, " ").toLowerCase() === skip || text.toLowerCase() === skip.replace(" ", "");
      if (closed) skip = "";
      continue;
    }
    if (!text || text.startsWith("'") || text.startsWith("@")) continue;
    if (text.startsWith("/'")) {
      if (!text.includes("'/")) skip = "'/";
      continue;
    }
    const words = tokens(text);
    const first = words[0].toLowerCase();

    const kind = PLANTUML_KINDS[first];
    if (kind) {
      const rest = words.slice(1).filter((w) => !w.startsWith("<<") && !w.startsWith("#") && w !== "order" && !/^\d+$/.test(w));
      const [name, as, other] = rest;
      if (!name) {
        fail(line, 1, "Falta o nome do participante.");
        continue;
      }
      if (as === "as" && other) {
        // `participant "Texto longo" as L` e `participant L as "Texto longo"`.
        const quoted = name.startsWith('"');
        built.participant(quoted ? unquote(other) : name, line, quoted ? unquote(name) : unquote(other), kind);
      } else built.participant(unquote(name), line, undefined, kind);
      continue;
    }

    const message = NOT_A_MESSAGE.has(first) || text.startsWith("==") ? null : messageParts(text);
    if (message) {
      const { head, found } = message;
      const left = unquote(head.slice(0, found.at));
      const right = unquote(head.slice(found.at + found.arrow.length).replace(/(?:\+\+|--|\*\*|!!)$/, ""));
      if (left.startsWith("[") || right.endsWith("]") || right.startsWith("]") || left.endsWith("[")) {
        warnings.push({ line, column: 1, message: "Mensagem de ou para fora do diagrama é ignorada." });
        continue;
      }
      // `<-` e `<--` vão da direita para a esquerda; `<->` tem duas pontas e vale como `->`.
      const back = found.arrow.startsWith("<") && !found.arrow.endsWith(">");
      built.message(back ? right : left, back ? left : right, found.arrow.includes("--"), message.text, line);
      continue;
    }

    if (PLANTUML_BLOCK_OPEN.has(first)) {
      blocks.push(first);
      warnings.push({ line, column: 1, message: `"${words[0]}" é ignorado: as mensagens de dentro entram, na ordem.` });
      continue;
    }
    if (first === "else") {
      warnings.push({ line, column: 1, message: `"${words[0]}" é ignorado: as mensagens de dentro entram, na ordem.` });
      continue;
    }
    if (first === "end") {
      const what = words[1]?.toLowerCase();
      if (what === "note" || what === "title" || what === "legend" || what === "box") {
        if (what === "box") blocks.pop();
        continue;
      }
      if (!blocks.pop()) fail(line, 1, '"end" sem bloco aberto.');
      continue;
    }
    if (first === "endnote") continue;
    if (first === "note" || first === "rnote" || first === "hnote") {
      warnings.push({ line, column: 1, message: `"${words[0]}" é ignorado.` });
      if (!text.includes(":")) skip = "end note";
      continue;
    }
    if (first === "title" || first === "legend" || first === "header" || first === "footer") {
      warnings.push({ line, column: 1, message: `"${words[0]}" é ignorado.` });
      if (words.length === 1 && first !== "header" && first !== "footer") skip = first === "title" ? "end title" : "end legend";
      continue;
    }
    if (["autonumber", "activate", "deactivate", "destroy", "return", "ref", "newpage", "hide", "show", "scale", "skinparam", "!theme", "!pragma"].includes(first) || text.startsWith("==") || text === "..." || text.startsWith("|||")) {
      warnings.push({ line, column: 1, message: `"${words[0]}" é ignorado.` });
      if (text.endsWith("{")) skip = "}";
      continue;
    }
    if (first === "create") {
      // `create participant X`: o participante entra, no topo como os outros.
      const as = tokens(text.slice(text.indexOf(" ") + 1));
      const inner = PLANTUML_KINDS[as[0]?.toLowerCase() ?? ""];
      if (inner && as[1]) {
        built.participant(unquote(as[1]), line, undefined, inner);
        continue;
      }
    }
    fail(line, 1, "Trecho não reconhecido.");
  }
  for (let n = blocks.length; n > 0 && !errors.length; n--) fail(lines.length, 1, 'Falta "end" para fechar um bloco.');
  if (!built.diagram.nodes.length && !errors.length) fail(1, 1, "O diagrama não tem nenhum participante.");
  return { diagram: built.diagram, errors, warnings };
};
