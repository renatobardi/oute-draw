// Porta de entrada da linguagem de diagrama para o app.

import { PAPER, ROLE_COLORS } from "./colors.ts";
import type { DslDocument } from "./compile.ts";
import { ROLE_IDS, decompile, metaOf, readDoc, type Decompiled, type SceneElement } from "./decompile.ts";
import { isMermaidFlowchart, parseMermaid } from "./mermaid.ts";
import { isMermaidEr, parseMermaidEr } from "./mermaid-er.ts";
import { isPlantUml, parsePlantUml } from "./plantuml.ts";
import { isMermaidSequence, isPlantUmlSequence, parseMermaidSequence, parsePlantUmlSequence } from "./sequence-import.ts";
import { emptyDiagram, type DiagramKind, type DiagramStyle, type Direction, type PaletteName, type ParseResult, type Role, type View } from "./model.ts";
import { parseDsl } from "./parser.ts";
import { printDsl } from "./print.ts";
import { ASPECTS, resolveStyle, restyle, type ResolvedStyle, type Restyled } from "./restyle.ts";
import { STYLE_KEYS, styleWord } from "./vocab.ts";

export { compileDiagram, type Compiled, type ModelElement, type ModelFile } from "./compile.ts";
export { decompile, isAnnotation, type Decompiled, type SceneElement } from "./decompile.ts";
export type { Diagram, DiagramKind, Direction, ParseResult, Problem, View } from "./model.ts";
export { drawParsed, type DrawTarget } from "./drawParsed.ts";
export { applyOps, parseOps, type Op, type Preview, type PreviewItem } from "./ops.ts";
export { type ResolvedStyle } from "./restyle.ts";
export { STYLE_PRESETS, type StylePreset } from "./presets.ts";
export type { PaletteName } from "./model.ts";
export { CONTRAST_PALETTE, OUTE_STYLE, ROLES, applyPalette, applyTeamStyle, aspectsOf, setTeamStyleSource, teamStyle, type PaletteColor, type TeamStyle } from "./team.ts";
export { printDsl } from "./print.ts";
export { loadBrands, loadClouds, registerTeamIcons, setTeamPng, teamIcon, type TeamIcon } from "./packs.ts";

// Primeira linha de outros tipos de diagrama Mermaid, que não entram por aqui (o `sequenceDiagram` entra, em `sequence-import.ts`, e o `erDiagram`, em `mermaid-er.ts`).
const OTHER_MERMAID = /^(classDiagram|stateDiagram(-v2)?|gantt|journey|mindmap|timeline|gitGraph|quadrantChart|C4Context)(?![\p{L}\p{N}_-])/u;

/** Lê o código, na linguagem do Draw, em Mermaid (flowchart) ou em PlantUML; os dois últimos saem convertidos. */
export const parseCode = (source: string): ParseResult & { converted: boolean } => {
  if (isPlantUml(source)) return { ...(isPlantUmlSequence(source) ? parsePlantUmlSequence(source) : parsePlantUml(source)), converted: true };
  if (isMermaidSequence(source)) return { ...parseMermaidSequence(source), converted: true };
  if (isMermaidEr(source)) return { ...parseMermaidEr(source), converted: true };
  const lines = source.split("\n");
  const first = lines.findIndex((l) => l.trim() && !l.trim().startsWith("%%"));
  const other = OTHER_MERMAID.exec(lines[first]?.trim() ?? "");
  if (other) {
    const message = `Do Mermaid, só flowchart, graph e sequenceDiagram entram aqui; "${other[1]}" não.`;
    return { diagram: emptyDiagram(), errors: [{ line: first + 1, column: 1, message }], warnings: [], converted: true };
  }
  const mermaid = isMermaidFlowchart(source);
  return { ...(mermaid ? parseMermaid(source) : parseDsl(source)), converted: mermaid };
};

/**
 * O código que corresponde ao desenho: o que a pessoa escreveu, enquanto o desenho disser a mesma
 * coisa; senão a forma canônica (os comentários se perdem). `null`: não há diagrama no desenho.
 */
export const codeFromScene = (elements: readonly SceneElement[]): string | null => {
  const found = decompile(elements);
  return found && codeFromFound(found);
};

/** `codeFromScene` de um desenho já lido. */
export const codeFromFound = (found: Decompiled): string => {
  const printed = printDsl(found.diagram);
  if (found.source) {
    const { diagram, errors } = parseDsl(found.source);
    if (!errors.length && printDsl({ ...diagram, lang: found.diagram.lang }) === printed) return found.source;
  }
  return printed;
};

/**
 * O mesmo código com outras chaves de `estilo`: troca só os valores escritos, e o que não estava
 * escrito entra no bloco que já existe ou numa linha nova. Mermaid e PlantUML saem convertidos. Código com erro
 * volta como veio.
 */
export const withStyle = (source: string, patch: DiagramStyle, ownLine = false): string => {
  let code = source.replace(/\r\n?/g, "\n");
  const { diagram, errors, converted, styleAt = {} } = parseCode(code);
  if (errors.length) return source;
  if (converted) return printDsl({ ...diagram, style: { ...diagram.style, ...patch } });

  const found: { at: [number, number]; value: string }[] = [];
  const missing: string[] = [];
  for (const key of STYLE_KEYS) {
    const wanted = patch[key.key];
    if (!wanted) continue;
    const value = styleWord(key, wanted, diagram.lang);
    const at = styleAt[key.key];
    if (at) found.push({ at, value });
    // A vista plana é a de sempre: não escrita, não precisa de linha.
    else if (key.key === "view" && wanted === "flat") continue;
    else missing.push(`${key[diagram.lang]}: ${value}`);
  }
  // O acréscimo vai logo depois do último valor escrito, antes de os trechos mudarem de lugar.
  const last = Math.max(-1, ...Object.values(styleAt).map((at) => at![1]));
  const join = !ownLine && last >= 0;
  if (missing.length && join) found.push({ at: [last, last], value: `, ${missing.join(", ")}` });
  // De trás para a frente, para as posições continuarem valendo.
  for (const { at, value } of found.sort((a, b) => b.at[0] - a.at[0] || b.at[1] - a.at[1])) code = code.slice(0, at[0]) + value + code.slice(at[1]);
  if (missing.length && !join) code = `${diagram.lang === "pt" ? "estilo" : "style"} ${missing.join(", ")}\n${code}`;
  return code;
};

/** A direção, quando ainda não estava escrita, ganha a própria linha no topo. */
export const withDirection = (source: string, direction: Direction): string => withStyle(source, { direction }, true);

/** O estilo em vigor no diagrama do desenho. `null`: não há diagrama feito por código. */
export const styleFromScene = (elements: readonly SceneElement[]): (ResolvedStyle & { palette?: PaletteName; view?: View; kind?: DiagramKind; hand?: boolean; mixed?: boolean }) | null => {
  if (!elements.some((el) => !el.isDeleted && ["node", "group", "board"].includes(metaOf(el)?.k ?? ""))) return handStyle(elements);
  const doc = readDoc(elements)?.doc;
  const style = doc?.style;
  // Apagado o quadro da grade, o que sobra são cartões soltos: um diagrama comum, como o código os lê.
  const board = doc?.kind === "grid" && !elements.some((el) => !el.isDeleted && metaOf(el)?.k === "board");
  return { ...resolveStyle(style), ...(!board && (doc?.kind === "sequence" || doc?.kind === "swimlane" || doc?.kind === "table" || doc?.kind === "grid") ? { kind: doc.kind } : {}), ...(style?.view === "isometric" ? { view: "isometric" as const } : {}), ...(style?.palette === "oute" || style?.palette === "contraste" ? { palette: style.palette } : {}) };
};

/**
 * Desenho sem diagrama do código, mas com formas que têm papel (#415): só a Cor vale, e não há documento que a
 * guarde. Ela se lê da própria pintura, então vale igual para quem reabre e para quem colabora. Só há cor marcada
 * quando todas as formas têm a pintura dela; com pintura misturada (`mixed`) nenhuma opção fica marcada, e as três
 * valem no clique.
 */
const handStyle = (elements: readonly SceneElement[]): (ResolvedStyle & { hand: true; mixed?: true }) | null => {
  const shapes = elements.filter((el) => !el.isDeleted && ["rectangle", "diamond", "ellipse"].includes(el.type) && ROLE_IDS.includes(el.customData?.role as Role));
  if (!shapes.length) return null;
  const fill = (el: SceneElement) => (el as { backgroundColor?: unknown }).backgroundColor;
  const role = (el: SceneElement) => ROLE_COLORS[el.customData!.role as Role];
  const looks = {
    pastel: (el: SceneElement) => el.strokeColor === role(el).stroke && fill(el) === role(el).soft,
    strong: (el: SceneElement) => el.strokeColor === fill(el),
    outline: (el: SceneElement) => el.strokeColor === role(el).stroke && fill(el) === PAPER,
  } as const;
  const color = (["pastel", "strong", "outline"] as const).find((c) => shapes.every(looks[c]));
  return { ...resolveStyle({ color }), hand: true, ...(color ? {} : { mixed: true as const }) };
};

/** O que o painel pede: chaves de estilo, ou outro papel para os elementos dados. */
export interface StyleChange {
  style?: Partial<ResolvedStyle> & { palette?: PaletteName };
  role?: { ids: readonly string[]; role: Role };
}

/** O nó, grupo ou conexão a que um elemento pertence; o feito à mão responde por si. */
const ownerOf = (el: SceneElement) => {
  const m = metaOf(el);
  if (m?.k === "node" || m?.k === "nlabel" || m?.k === "ncaption" || m?.k === "icon" || m?.k === "nfield" || m?.k === "nkey" || m?.k === "nrule" || m?.k === "cell" || m?.k === "nside") return `n ${m.id}`;
  if (m?.k === "group" || m?.k === "gpill" || m?.k === "gname") return `g ${m.gid}`;
  return el.id;
};

/** Os elementos escolhidos e as partes deles: o resto do nó ou grupo e o texto preso. */
const scopeOf = (elements: readonly SceneElement[], ids: readonly string[]) => {
  const picked = new Set(ids);
  const owners = new Set(elements.filter((el) => picked.has(el.id) && !el.isDeleted).map(ownerOf));
  const scope = new Set(elements.filter((el) => !el.isDeleted && owners.has(ownerOf(el))).map((el) => el.id));
  for (const el of elements) if (typeof el.containerId === "string" && scope.has(el.containerId)) scope.add(el.id);
  return scope;
};

/**
 * O que muda nos elementos quando o estilo ou o papel mudam. Posições de nós e grupos ficam como
 * estão. O estilo novo vai também para o documento do diagrama, e o código o acompanha.
 */
export const restyleScene = (elements: readonly SceneElement[], change: StyleChange): Restyled => {
  const holder = readDoc(elements);
  const scope = change.role ? scopeOf(elements, change.role.ids) : undefined;
  // O papel vai no escolhido e no quadrado ou caixa dele, de onde sai a cor.
  const picked = new Set(change.role?.ids);
  const takes = (el: SceneElement) => !el.isDeleted && (picked.has(el.id) || (scope!.has(el.id) && ["node", "group", "board"].includes(metaOf(el)?.k ?? "")));
  const roles = new Map<string, Record<string, unknown>>();
  const scene = elements.map((el) => {
    if (!change.role || !takes(el)) return el;
    const customData = { ...el.customData, role: change.role.role };
    roles.set(el.id, { customData });
    return { ...el, customData };
  });

  const style = { ...holder?.doc.style, ...change.style };
  // Trocar a paleta (ou sair dela) repinta as cores, mesmo sem a chave `color` no pedido.
  const aspects = ASPECTS.filter((a) => change.style?.[a] !== undefined || (a === "color" && change.style && "palette" in change.style));
  // Trocar o papel repinta só o escolhido; o resto do quadro fica como está.
  const out = change.role ? restyle(scene, style, ["color"], scope, elements) : restyle(scene, style, aspects, undefined, elements);
  for (const [id, patch] of roles) out.patches.set(id, { ...patch, ...out.patches.get(id) });

  // Sem documento (parte de um diagrama colada de outro desenho), o primeiro nó ou grupo passa a guardar o estilo.
  const el = holder?.el ?? elements.find((e) => !e.isDeleted && ["node", "group", "board"].includes(metaOf(e)?.k ?? ""));
  if (el && (change.style || holder)) {
    const meta = el.customData!.dsl as Record<string, unknown>;
    const source = holder && change.style ? withStyle(holder.doc.source, change.style) : holder?.doc.source;
    const { byHand, ...doc }: Partial<DslDocument> = holder ? { ...holder.doc, style, source } : { lang: "pt", style, source: "" };
    // O desenho pode vir de fora: só um objeto é lido como as notas.
    const notes = new Map(byHand && typeof byHand === "object" ? Object.entries(byHand) : []);
    for (const [id, note] of out.notes) {
      if (note) notes.set(id, note);
      else notes.delete(id);
    }
    if (notes.size) Object.assign(doc, { byHand: Object.fromEntries(notes) });
    if (JSON.stringify(doc) !== JSON.stringify(holder?.doc)) {
      const before = out.patches.get(el.id);
      const customData = (before?.customData ?? el.customData) as Record<string, unknown>;
      out.patches.set(el.id, { ...before, customData: { ...customData, dsl: { ...meta, doc } } });
    }
  }
  return out;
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

/** Há no campo do painel texto que não foi aplicado ao desenho? É o que gerar de novo com a IA apagaria. */
export const hasUnappliedEdit = (scene: string, saved?: CodeDraft): boolean => {
  const open = openDraft(scene, saved);
  return open.text !== open.base;
};
