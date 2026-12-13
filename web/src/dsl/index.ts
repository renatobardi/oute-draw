// Porta de entrada da linguagem de diagrama para o app.

import { decompile, type SceneElement } from "./decompile.ts";
import { isMermaidFlowchart, parseMermaid } from "./mermaid.ts";
import { emptyDiagram, type Direction, type ParseResult } from "./model.ts";
import { parseDsl } from "./parser.ts";
import { printDsl } from "./print.ts";
import { STYLE_KEYS, styleWord } from "./vocab.ts";

export { compileDiagram, type Compiled, type ModelElement, type ModelFile } from "./compile.ts";
export { decompile, type Decompiled, type SceneElement } from "./decompile.ts";
export type { Diagram, Direction, ParseResult, Problem } from "./model.ts";
export { printDsl } from "./print.ts";

// Primeira linha de outros tipos de diagrama Mermaid, que não entram por aqui.
const OTHER_MERMAID = /^(sequenceDiagram|classDiagram|stateDiagram(-v2)?|erDiagram|gantt|journey|mindmap|timeline|gitGraph|quadrantChart|C4Context)(?![\p{L}\p{N}_-])/u;

/** Lê o código, na linguagem do Draw ou em Mermaid (flowchart). */
export const parseCode = (source: string): ParseResult & { mermaid: boolean } => {
  const lines = source.split("\n");
  const first = lines.findIndex((l) => l.trim() && !l.trim().startsWith("%%"));
  const other = OTHER_MERMAID.exec(lines[first]?.trim() ?? "");
  if (other) {
    const message = `Do Mermaid, só flowchart e graph entram aqui; "${other[1]}" não.`;
    return { diagram: emptyDiagram(), errors: [{ line: first + 1, column: 1, message }], warnings: [], mermaid: true };
  }
  const mermaid = isMermaidFlowchart(source);
  return { ...(mermaid ? parseMermaid(source) : parseDsl(source)), mermaid };
};

/**
 * O código que corresponde ao desenho: o que a pessoa escreveu, enquanto o desenho disser a mesma
 * coisa; senão a forma canônica (os comentários se perdem). `null`: não há diagrama no desenho.
 */
export const codeFromScene = (elements: readonly SceneElement[]): string | null => {
  const found = decompile(elements);
  if (!found) return null;
  const printed = printDsl(found.diagram);
  if (found.source) {
    const { diagram, errors } = parseDsl(found.source);
    if (!errors.length && printDsl({ ...diagram, lang: found.diagram.lang }) === printed) return found.source;
  }
  return printed;
};

/**
 * O mesmo código com outra direção: troca só o valor escrito, ou acrescenta a linha de estilo.
 * Mermaid sai convertido. Código com erro volta como veio.
 */
export const withDirection = (source: string, direction: Direction): string => {
  const code = source.replace(/\r\n?/g, "\n");
  const { diagram, errors, mermaid, directionAt } = parseCode(code);
  if (errors.length) return source;
  if (mermaid) return printDsl({ ...diagram, style: { ...diagram.style, direction } });
  const key = STYLE_KEYS.find((k) => k.key === "direction")!;
  const value = styleWord(key, direction, diagram.lang);
  if (directionAt) return code.slice(0, directionAt[0]) + value + code.slice(directionAt[1]);
  const style = diagram.lang === "pt" ? "estilo" : "style";
  return `${style} ${key[diagram.lang]}: ${value}\n${code}`;
};

/** O campo do painel: `base` é o código do desenho; `text`, o que está escrito. */
export interface CodeDraft {
  base: string;
  text: string;
  /** Há edição não aplicada e o desenho mudou desde então. */
  behind: boolean;
}

/**
 * Como o painel abre: a edição não aplicada, guardada ao fechar, continua lá; sem ela, vale o
 * código do desenho.
 */
export const openDraft = (scene: string, saved?: CodeDraft): CodeDraft => {
  if (!saved || saved.text === saved.base || saved.text === scene) return { base: scene, text: scene, behind: false };
  return { base: scene, text: saved.text, behind: saved.behind || saved.base !== scene };
};
