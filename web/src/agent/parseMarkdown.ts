// O Markdown de um agente no conteúdo do documento, para o servidor gravar (issue #517). O que se converte em quê
// está em docs/documento.md.
//
// A leitura é do `markdown-it`, e não do `marked` que escreve o Markdown: o texto vem de fora, e o `marked` leva
// minutos em 20 KB de asteriscos ou colchetes. O `markdown-it` é linear nesses casos e lê HTML como texto.
import type { JSONContent } from "@tiptap/core";
import { isAllowedUri } from "@tiptap/extension-link";
import MarkdownIt, { type Token } from "markdown-it";

import { FIGURE_SCHEME, languageOf } from "../document/schema.ts";
import type { Trace } from "./quoted.ts";

/** Listas e citações, uma dentro da outra. */
export const MAX_DEPTH = 20;
/**
 * Quantas partes (blocos, células, trechos de texto com a mesma formatação) um texto pode ter; uma célula conta por
 * duas, porque leva um parágrafo dentro. Mais que isso cabe em 100 KB, mas montar o documento custa por parte, e não
 * por letra: com o dobro, a troca de uma tabela inteira chega perto do prazo e da memória do interpretador.
 */
export const MAX_PARTS = 12_000;

/** O texto que não se converte. A mensagem é para quem o mandou. */
export class MarkdownRefused extends Error {}

const tooMany = () => new MarkdownRefused(`O Markdown tem partes demais (blocos, células de tabela e trechos com formatação): o máximo é ${MAX_PARTS}.`);

const WARN = {
  link: "Há link com endereço que o editor não aceita: ficou como texto.",
  image: "Imagem de fora virou link: o documento só tem figuras do próprio desenho.",
  code: "Negrito, itálico ou riscado em volta de código saiu: o código ficou sem a outra marca.",
  codeLink: "Link em volta de código: ficou o link, sem a marca de código.",
  heading: "Título de nível 5 ou 6 virou nível 4.",
  html: "HTML entrou como texto.",
} as const;

/** Onde a leitura de um texto está: o que foi contado e o que será avisado. */
interface Run {
  parts: number;
  size: number;
  depth: number;
  image: boolean;
  warnings: Set<string>;
}

/** O endereço recusado. Não existe em Markdown: a leitura troca o caractere nulo. */
const REFUSED = "\0";
const FIGURE = new RegExp(`^${FIGURE_SCHEME}(slide|selection)\\?ids=((?:[A-Za-z0-9_-]+(?:,[A-Za-z0-9_-]+)*)?)$`);

const balanced = (text: string) => {
  let open = 0;
  for (const c of text) if (c === "(") open++;
  else if (c === ")" && --open < 0) return false;
  return open === 0;
};
const percent = (c: string) => encodeURIComponent(c).replace(/[()]/g, (p) => (p === "(" ? "%28" : "%29"));

const INVISIBLE = /[\u00ad\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g;
/** O esquema é aceito pelo editor, também sem o que o disfarça: entidade que sobrou, código de URL, letra invisível. */
const allowed = (href: string) => {
  // Um caractere de controle no meio do esquema some no navegador; num endereço de verdade ele não aparece.
  // eslint-disable-next-line no-control-regex
  if (!href || /[\x00-\x1f\x7f]/.test(href) || !isAllowedUri(href)) return false;
  if (!/[&%]|[^\x20-\x7e]/.test(href)) return true;
  const bare = href.replace(/%([0-7][0-9a-f])/gi, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)));
  return !!isAllowedUri(bare.replace(/&#?\w{1,32};?/g, "").replace(INVISIBLE, ""));
};

/** O endereço como vai para o documento, ou `REFUSED`. Já vem com as entidades e as barras resolvidas. */
const address = (href: string, run: Run): string => {
  // `draw:` só existe em figura, e quem confere o resto do endereço é `figure`.
  if (run.image && /^\s*draw:/i.test(href)) return href;
  if (!allowed(href)) {
    run.warnings.add(WARN.link);
    return REFUSED;
  }
  // O que o Markdown leria de outro jeito na volta sai codificado.
  const safe = href.replace(/[\s<>\\`]/g, percent).replace(/&(#?\w+);/g, "&$1%3B");
  return balanced(safe) ? safe : safe.replace(/[()]/g, percent);
};

/** As únicas marcações que não são texto: as que a leitura do documento escreve (markdown.ts). */
const TAGS = ["<br>", "<em>", "</em>", "<strong>", "</strong>", "<del>", "</del>"];

const reader = (run: Run) => {
  const md = new MarkdownIt("default", { html: false, linkify: false, typographer: false });
  md.normalizeLink = (href) => address(href, run);
  md.validateLink = (href) => href !== REFUSED;
  md.normalizeLinkText = (text) => text;

  const count = (n = 1) => {
    if ((run.parts += n) > MAX_PARTS) throw tooMany();
  };
  // A conta é feita enquanto a leitura anda: um texto com partes demais para no meio, antes do trabalho caro.
  class BlockState extends md.block.State {
    override push(...args: Parameters<InstanceType<typeof md.block.State>["push"]>) {
      if (args[2] > 0 || args[0] === "fence" || args[0] === "code_block" || args[0] === "hr") count(args[0] === "td_open" || args[0] === "th_open" ? 2 : 1);
      return super.push(...args);
    }
  }
  md.block.State = BlockState as typeof md.block.State;
  class InlineState extends md.inline.State {
    override push(...args: Parameters<InstanceType<typeof md.inline.State>["push"]>) {
      if (args[0] === "link_open" || args[0] === "image") count();
      return super.push(...args);
    }
  }
  md.inline.State = InlineState as typeof md.inline.State;

  type BlockRule = Parameters<typeof md.block.ruler.at>[1];
  const rule = <T>(ruler: { getRules(chain: string): T[]; __rules__?: { name: string; fn: T }[] }, name: string): T => {
    const found = ruler.__rules__?.find((r) => r.name === name)?.fn;
    if (!found) throw new Error(`markdown-it sem a regra ${name}`);
    return found;
  };
  for (const name of ["blockquote", "list"]) {
    const own = rule<BlockRule>(md.block.ruler as never, name);
    md.block.ruler.at(
      name,
      (state, start, end, silent) => {
        if (silent) return own(state, start, end, silent);
        if (run.depth >= MAX_DEPTH) {
          // Só recusa se aqui começa mesmo outra lista ou citação.
          if (!own(state, start, end, true)) return false;
          throw new MarkdownRefused(`O Markdown tem listas ou citações encaixadas demais: o máximo é ${MAX_DEPTH} níveis.`);
        }
        run.depth++;
        try {
          return own(state, start, end, silent);
        } finally {
          run.depth--;
        }
      },
      { alt: name === "list" ? ["paragraph", "reference", "blockquote"] : ["paragraph", "reference", "blockquote", "list"] },
    );
  }

  type InlineRule = Parameters<typeof md.inline.ruler.at>[1];
  const image = rule<InlineRule>(md.inline.ruler as never, "image");
  md.inline.ruler.at("image", (state, silent) => {
    const before = run.image;
    run.image = true;
    try {
      if (image(state, silent)) return true;
    } finally {
      run.image = before;
    }
    // Um endereço de figura com espaço, por exemplo, não chega a ser imagem: ficaria como texto, e a figura se perderia.
    if (state.src.startsWith("![", state.pos)) {
      const end = md.helpers.parseLinkLabel(state, state.pos + 1, false);
      const src = end < 0 ? undefined : /^\(\s*<?\s*(draw:[^)\n]*)/i.exec(state.src.slice(end + 1, end + 100))?.[1];
      if (src) throw badFigure(src);
    }
    return false;
  });
  // A regra do pacote olha o texto inteiro que resta a cada "&": aqui, só até onde uma entidade pode ir.
  md.inline.ruler.at("entity", (state, silent) => {
    if (state.src.charCodeAt(state.pos) !== 38) return false;
    const found = /^&(?:#x[a-f0-9]{1,6}|#[0-9]{1,7}|[a-z][a-z0-9]{1,31});/i.exec(state.src.slice(state.pos, state.pos + 34))?.[0];
    if (!found) return false;
    const read = md.utils.unescapeAll(found);
    const number = found[1] === "#";
    if (read === found && !number) return false;
    // Número que não é um caractere vira o de substituição, como na regra do pacote.
    if (!silent) state.push("text_special", "", 0).content = read === found ? "\ufffd" : read;
    state.pos += found.length;
    return true;
  });
  md.inline.ruler.before("autolink", "read_tags", (state, silent) => {
    if (state.src.charCodeAt(state.pos) !== 60) return false;
    const near = state.src.slice(state.pos, state.pos + 9);
    const tag = TAGS.find((name) => near.startsWith(name));
    if (!tag) {
      if (!silent && /^<[!/?a-z]/i.test(near)) run.warnings.add(WARN.html);
      return false;
    }
    if (!silent) state.push("read_tag", "", 0).content = tag;
    state.pos += tag.length;
    return true;
  });
  return md;
};

/** O texto puro de um trecho: a legenda da figura e o texto alternativo da imagem. */
const plain = (tokens: readonly Token[] | null): string =>
  (tokens ?? []).map((t) => (t.type === "softbreak" || t.type === "hardbreak" ? " " : t.type === "image" ? plain(t.children) : t.content)).join("");

const badFigure = (src: string) => {
  const shown = src.length > 80 ? `${src.slice(0, 80)}…` : src;
  return new MarkdownRefused(`Figura com endereço fora do formato: ${JSON.stringify(shown)}. Use draw:figura/slide?ids=ID ou draw:figura/selection?ids=ID1,ID2, com ids só de letras sem acento, dígitos, "_" e "-".`);
};

const figure = (src: string, alt: string): JSONContent => {
  const found = FIGURE.exec(src);
  if (!found) throw badFigure(src);
  return { type: "figure", attrs: { source: found[1], ids: found[2] ? found[2].split(",") : [], caption: alt.replace(/\s+/g, " ").trim() } };
};

const paragraph = (content: JSONContent[] = []): JSONContent => (content.length ? { type: "paragraph", content } : { type: "paragraph" });

const MARK_OF: Record<string, string> = { strong: "bold", em: "italic", s: "strike", del: "strike" };
/** A ordem das marcas no schema: a mesma formatação dá sempre o mesmo conteúdo. */
const MARK_ORDER = ["bold", "italic", "strike"] as const;

/** Marcações da leitura sem par ficam como texto. Devolve as que valem. */
const pairedTags = (tokens: readonly Token[]) => {
  const valid = new Set<number>();
  const open: Record<string, number[]> = { strong: [], em: [], del: [] };
  tokens.forEach((t, i) => {
    if (t.type !== "read_tag" || t.content === "<br>") return;
    if (t.content[1] !== "/") return void open[t.content.slice(1, -1)].push(i);
    const start = open[t.content.slice(2, -1)].pop();
    if (start !== undefined) valid.add(start).add(i);
  });
  return valid;
};

type Mark = NonNullable<JSONContent["marks"]>[number];

const sameMarks = (a: Mark[] = [], b: Mark[] = []) => JSON.stringify(a) === JSON.stringify(b);
const common = (a: Mark[] = [], b: Mark[] = []) => a.filter((m) => b.some((n) => JSON.stringify(m) === JSON.stringify(n)));

/**
 * Uma linha como a leitura a escreve de volta: sem espaço no começo e no fim, sem quebra encostada numa figura, e com
 * o espaço entre dois trechos só com a formatação que eles têm em comum.
 */
const tidy = (line: readonly JSONContent[], cell: boolean): JSONContent[] => {
  const parts: JSONContent[] = [];
  for (const node of line) {
    if (node.type !== "text") {
      parts.push(node);
      continue;
    }
    const text = node.text ?? "";
    const inner = text.trim();
    const from = inner ? text.length - text.trimStart().length : text.length;
    for (const [piece, space] of [[text.slice(0, from), true], [inner, false], [inner ? text.slice(from + inner.length) : "", true]] as const)
      if (piece) parts.push({ type: "text", text: piece, marks: node.marks, ...(space ? { space } : {}) });
  }
  const out: JSONContent[] = [];
  const add = (text: string, marks: Mark[]) => {
    const last = out.at(-1);
    if (last?.type === "text" && sameMarks(last.marks, marks)) last.text += text;
    else out.push(marks.length ? { type: "text", text, marks } : { type: "text", text });
  };
  for (let i = 0; i < parts.length; ) {
    const node = parts[i];
    if (node.type !== "text") {
      // Fora de tabela, duas quebras seguidas voltariam como outro parágrafo.
      if (out.length && (cell || out[out.length - 1].type === "text")) out.push(node);
      i++;
    } else if (!node.space) {
      add(node.text ?? "", node.marks ?? []);
      i++;
    } else {
      let text = "";
      for (; parts[i]?.space; i++) text += parts[i].text;
      const before = out.at(-1);
      const next = parts[i] as JSONContent | undefined;
      if (before?.type === "text" && next?.type === "text") add(text, common(before.marks, next.marks));
    }
  }
  while (out.length && out[out.length - 1].type !== "text") out.pop();
  return out;
};

/** Um trecho em linha: o texto formatado e, soltas no meio dele, as figuras, que são blocos. */
const inline = (tokens: readonly Token[], run: Run, where: "cell" | "heading" | "text"): (JSONContent[] | JSONContent)[] => {
  const out: (JSONContent[] | JSONContent)[] = [];
  let line: JSONContent[] = [];
  const active: Record<string, number> = { bold: 0, italic: 0, strike: 0 };
  let href: string | null = null;
  const paired = pairedTags(tokens);
  const part = () => {
    if (++run.parts > MAX_PARTS) throw tooMany();
  };

  const write = (given: string, marks: Mark[]) => {
    // Numa célula a leitura junta os espaços seguidos.
    const text = where === "cell" ? given.replace(/\s+/g, " ") : given;
    if (!text) return;
    const last = line.at(-1);
    const key = JSON.stringify(marks);
    run.size += text.length;
    if (last?.type === "text" && JSON.stringify(last.marks ?? []) === key) {
      pieces.push(text);
      return;
    }
    flush();
    part();
    if (marks[0]?.type === "link") run.size += String(marks[0].attrs?.href).length;
    line.push(marks.length ? { type: "text", text, marks } : { type: "text", text });
    pieces = [text];
  };
  // Os pedaços de um mesmo texto são juntados de uma vez.
  let pieces: string[] = [];
  const flush = () => {
    const last = line.at(-1);
    if (last?.type === "text" && pieces.length) last.text = pieces.join("");
    pieces = [];
  };
  const linkMark = (to: string): Mark => ({ type: "link", attrs: { href: to } });
  const styles = (): Mark[] => MARK_ORDER.filter((m) => active[m] > 0).map((type) => ({ type }));
  const marks = (to = href): Mark[] => (to === null ? styles() : [linkMark(to), ...styles()]);
  const breakLine = () => {
    flush();
    part();
    line.push({ type: "hardBreak" });
  };
  const end = () => {
    flush();
    const kept = tidy(line, where === "cell");
    if (kept.length) out.push(kept);
    line = [];
  };

  tokens.forEach((t, i) => {
    const name = MARK_OF[t.tag];
    if (t.type === "code_inline") {
      if (href !== null) {
        run.warnings.add(WARN.codeLink);
        return write(t.content, marks());
      }
      if (styles().length) run.warnings.add(WARN.code);
      return write(t.content, [{ type: "code" }]);
    }
    if (t.type === "read_tag") {
      if (t.content === "<br>" && where === "cell") return breakLine();
      if (paired.has(i)) {
        active[MARK_OF[t.content.replace(/[</>]/g, "")]] += t.content[1] === "/" ? -1 : 1;
        return;
      }
      run.warnings.add(WARN.html);
      return write(t.content, marks());
    }
    if (t.type === "image") {
      const src = String(t.attrGet("src") ?? "");
      const alt = plain(t.children);
      if (/^\s*draw:/i.test(src)) {
        const made = figure(src, alt);
        part();
        end();
        out.push(made);
        return;
      }
      run.warnings.add(WARN.image);
      return write(alt.trim() ? alt : src, marks(src));
    }
    if (name && t.nesting) {
      active[name] += t.nesting;
      return;
    }
    if (t.type === "link_open") {
      href = String(t.attrGet("href") ?? "");
      return;
    }
    if (t.type === "link_close") {
      href = null;
      return;
    }
    if (t.type === "softbreak") return write(" ", marks());
    if (t.type === "hardbreak") return where === "heading" ? write(" ", marks()) : breakLine();
    write(t.content.replace(/[\n\r]/g, " "), marks());
  });
  end();
  return out;
};

const isLine = (piece: JSONContent[] | JSONContent): piece is JSONContent[] => Array.isArray(piece);

/** As linhas do Markdown de onde um bloco veio: a primeira e a que vem depois da última. */
export type Lines = [from: number, to: number];

/** Para a troca de trechos, que precisa saber onde no Markdown cada coisa está (quoted.ts). */
interface Traced {
  trace: Trace;
  md: InstanceType<typeof MarkdownIt>;
}

/** Os blocos de `tokens` a partir de `at.i`, até o que fecha o bloco de fora. */
const blocks = (tokens: readonly Token[], at: { i: number }, run: Run, lines?: Lines[], traced?: Traced): JSONContent[] => {
  const out: JSONContent[] = [];
  let own: Lines = [0, 0];
  /** As linhas de cada bloco que o último token deu. */
  const note = () => {
    while (lines && lines.length < out.length) lines.push([...own]);
  };
  const inner = () => blocks(tokens, at, run, undefined, traced);
  /** Anota onde está cada parte do texto em linha que acaba de ser lido. */
  const place = (pieces: (JSONContent[] | JSONContent)[], token: Token, map: [number, number] | null, hashes = false) => {
    traced?.trace.inline(pieces, token, traced.md, pairedTags(token.children ?? []), map, hashes);
    return pieces;
  };
  while (at.i < tokens.length) {
    const t = tokens[at.i++];
    if (t.map) own = [t.map[0], t.map[1]];
    if (t.nesting < 0) return out;
    const had = out.length;
    switch (t.type) {
      case "paragraph_open":
        for (const piece of place(inline(tokens[at.i].children ?? [], run, "text"), tokens[at.i], own)) out.push(isLine(piece) ? paragraph(piece) : piece);
        at.i += 2;
        break;
      case "heading_open": {
        const depth = Number(t.tag.slice(1));
        if (t.markup === "-" && tokens[at.i].content === "&nbsp;") {
          // É a régua no começo de um item de lista de dentro: a leitura marca a linha vazia antes dela com &nbsp;.
          out.push({ type: "horizontalRule" });
          traced?.trace.rule(out[out.length - 1], own[1] - 1);
          at.i += 2;
          break;
        }
        if (depth > 4) run.warnings.add(WARN.heading);
        const pieces = place(inline(tokens[at.i].children ?? [], run, "heading"), tokens[at.i], own, t.markup.startsWith("#"));
        const line = pieces.filter(isLine).flat();
        // Um título vazio não aparece na leitura.
        if (line.length) out.push({ type: "heading", attrs: { level: Math.min(4, depth) }, content: line });
        out.push(...pieces.filter((p): p is JSONContent => !isLine(p)));
        at.i += 2;
        break;
      }
      case "bullet_list_open":
      case "ordered_list_open": {
        const items = inner();
        const type = t.type === "bullet_list_open" ? "bulletList" : "orderedList";
        // Duas listas do mesmo tipo, uma logo depois da outra, a leitura escreve como uma só.
        const before = out.at(-1);
        if (before?.type === type) {
          for (const item of items) before.content?.push(item);
          if (lines) lines[lines.length - 1][1] = own[1];
        } else out.push(type === "bulletList" ? { type, content: items } : { type, attrs: { start: Number(t.attrGet("start")) || 1 }, content: items });
        break;
      }
      case "list_item_open": {
        const content = inner();
        // O item do editor sempre começa por um parágrafo.
        if (content[0]?.type !== "paragraph") content.unshift(paragraph());
        // Logo depois de um parágrafo do item, a leitura escreve a lista sem linha vazia, e ali só o 1 abre uma lista.
        content.forEach((node, i) => {
          if (node.type === "orderedList" && content[i - 1]?.type === "paragraph") node.attrs = { start: 1 };
        });
        out.push({ type: "listItem", content });
        break;
      }
      case "blockquote_open": {
        const content = inner();
        out.push({ type: "blockquote", content: content.length ? content : [paragraph()] });
        break;
      }
      case "fence":
      case "code_block": {
        const text = t.content.replace(/\n$/, "");
        const language = languageOf(t.info.trim().split(/\s/)[0]);
        out.push({ type: "codeBlock", attrs: { language }, ...(text ? { content: [{ type: "text", text }] } : {}) });
        traced?.trace.code(out[out.length - 1], own[0] + (t.type === "fence" ? 1 : 0));
        break;
      }
      case "hr":
        out.push({ type: "horizontalRule" });
        traced?.trace.rule(out[out.length - 1], own[0]);
        break;
      case "table_open":
        out.push({ type: "table", content: inner() });
        break;
      case "thead_open":
      case "tbody_open":
        out.push(...inner());
        break;
      case "tr_open":
        traced?.trace.table(own[0]);
        out.push({ type: "tableRow", content: inner() });
        break;
      case "th_open":
      case "td_open": {
        const align = /text-align:(\w+)/.exec(String(t.attrGet("style") ?? ""))?.[1] ?? null;
        const content = place(inline(tokens[at.i].children ?? [], run, "cell"), tokens[at.i], null).map((piece) => (isLine(piece) ? paragraph(piece) : piece));
        at.i += 2;
        out.push({ type: t.type === "th_open" ? "tableHeader" : "tableCell", attrs: { align }, content: content.length ? content : [paragraph()] });
        traced?.trace.cell(out[out.length - 1]);
        break;
      }
      default:
        throw new Error(`token inesperado: ${t.type}`);
    }
    if (traced) for (let k = had; k < out.length; k++) traced.trace.block(out[k], own[0]);
    note();
  }
  return out;
};

/** Um leitor de Markdown, que serve para vários textos: os blocos do documento e o que mudou na conversão. */
export const markdownParser = () => {
  const run: Run = { parts: 0, size: 0, depth: 0, image: false, warnings: new Set() };
  const md = reader(run);
  /** `blocks` vem vazio quando não há texto. `size` é o mínimo de bytes que eles ocupam, com cada endereço repetido; `lines`, as linhas de cada um. */
  return (markdown: string, trace?: Trace): { blocks: JSONContent[]; lines: Lines[]; size: number; warnings: string[] } => {
    Object.assign(run, { parts: 0, size: 0, depth: 0, image: false, warnings: new Set() });
    // A leitura tem um teto próprio para endereço repetido por referência e, passado dele, deixa o resto como texto sem
    // dizer. Aqui não há conversão pela metade: o tamanho do resultado é conferido depois, e a chamada é recusada.
    const env = Object.defineProperty({}, "referenceBudget", { get: () => Infinity, set: () => {} });
    const tokens = md.parse(markdown, env);
    const lines: Lines[] = [];
    trace?.open(markdown);
    const made = blocks(tokens, { i: 0 }, run, lines, trace ? { trace, md } : undefined);
    return { blocks: made, lines, size: run.size, warnings: [...run.warnings] };
  };
};
