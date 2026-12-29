// O que foi posto à mão num nó, grupo ou ligação do diagrama (link, cadeado, cor, espessura, fonte…) não está no código, e
// redesenhar pelo código o apagaria. A conversa (#561) redesenha para mudar outra coisa, então isto o repõe, numa conta de três
// pontas por campo: o desenho de agora, o que o código de agora desenharia e o que o código novo desenha. O campo que difere
// do código foi posto à mão, e fica, a menos que a mudança pedida seja nele. Sem canvas: roda no Node.

import { toModel, toSceneElement } from "../engine/draw.ts";
import { validLink } from "../engine/safe.ts";
import { groupOrder } from "./cite.ts";
import { INK, PAPER } from "./colors.ts";
import { compileDiagram, type ModelElement } from "./compile.ts";
import { decompile, metaOf, readDoc, type SceneElement } from "./decompile.ts";
import { drawParsed, type DrawTarget } from "./drawParsed.ts";
import { codeFromScene, parseCode } from "./index.ts";
import { pairGroups } from "./merge.ts";
import type { Diagram, DiagramStyle, Problem } from "./model.ts";
import { TABLE_ID } from "./table.ts";

type El = SceneElement & Record<string, unknown>;

/** O que a mão muda sem o layout mudar. O tracejado de uma ligação está no código. */
export const FIELDS = ["link", "locked", "opacity", "strokeColor", "backgroundColor", "fillStyle", "strokeWidth", "roughness", "roundness", "startArrowhead", "endArrowhead", "groupIds"];
export const TEXT_FIELDS = ["fontFamily", "fontSize", "textAlign"];

// Falta, nulo, `false` e lista vazia dizem a mesma coisa nestes campos.
const plain = (v: unknown) => JSON.stringify(v === undefined || v === false || (Array.isArray(v) && !v.length) ? null : v);
const same = (a: unknown, b: unknown) => a === b || plain(a) === plain(b);
const num = (v: unknown) => (typeof v === "number" ? v : 0);

/** A que parte do diagrama um elemento desenhado pelo código corresponde. */
export const partOf = (el: El): string | null => {
  const m = metaOf(el);
  switch (m?.k) {
    case "node": case "nlabel": case "ncaption": case "icon": case "life":
      return `n ${m.id} ${m.k}`;
    case "nside":
      return `n ${m.id} ${m.part}`;
    // Tabela (#440): o campo e a marca de chave pela ordem, a célula pela linha e a coluna, o traço pelo id.
    case "nfield": case "nkey":
      return `n ${m.id} ${m.k}:${m.i}`;
    case "cell":
      return `n ${m.id} cell:${m.r}:${m.c}`;
    case "nrule":
      return `n ${m.id} nrule:${el.id.startsWith("dsl-r-") && m.id === TABLE_ID ? el.id : ""}`;
    // Grade (#441): o quadro, e cada nome e cada traço pela ordem.
    case "board":
      return "b board board";
    case "bname": case "brule":
      return `b board ${m.k}:${m.of}:${m.i}`;
    case "group": case "gpill": case "gname":
      return `g ${m.gid} ${m.k}`;
    case "edge": case "msg":
      return `e ${m.i} line`;
    case "epill": case "elabel":
      return `e ${m.edge.replace("dsl-e-", "")} ${m.k}`;
    case "title":
      return "title";
    default:
      return null;
  }
};

/** Os elementos de agora, por parte do código de agora. */
export const partsNow = (elements: readonly SceneElement[], now: Diagram, found = decompile(elements)): ReadonlyMap<string, El> => {
  const out = new Map<string, El>();
  if (!found) return out;
  // Um campo apagado à mão sai da conta: a ordem é a do código de agora.
  const fields = new Map<string, number[]>();
  for (const el of elements as readonly El[]) {
    const [m, node] = [metaOf(el), found.nodeOf.get(el.id)];
    if (el.isDeleted || m?.k !== "nfield" || node === undefined || !String(el.text ?? "").trim()) continue;
    fields.set(node, [...(fields.get(node) ?? []), m.i]);
  }
  for (const list of fields.values()) list.sort((a, b) => a - b);
  const keys = new Map(groupOrder(found.diagram).map((key, i) => [key, now.groups[i]?.key]));
  for (const el of elements as readonly El[]) {
    if (el.isDeleted) continue;
    const m = metaOf(el);
    const [node, edge] = [found.nodeOf.get(el.id), found.edgeOf.get(el.id)];
    let part: string | null = null;
    if (edge !== undefined) part = el.type === "arrow" ? `e ${edge} line` : m ? `e ${edge} ${m.k}` : null;
    else if (node !== undefined && (m?.k === "nfield" || m?.k === "nkey")) part = `n ${node} ${m.k}:${fields.get(node)?.indexOf(m.i) ?? -1}`;
    else if (node !== undefined && m?.k === "nrule") part = `n ${node} nrule:`;
    else if (node !== undefined) part = m ? `n ${node} ${m.k === "nside" ? m.part : m.k}` : null;
    else if (m && "gid" in m && (m.k === "group" || m.k === "gpill" || m.k === "gname")) part = `g ${keys.get(m.gid)} ${m.k}`;
    else part = partOf(el);
    if (part !== null && !out.has(part)) out.set(part, el);
  }
  return out;
};

/** Parte do código novo → a mesma parte no de agora. */
const wasPart = (now: Diagram, next: Diagram) => {
  const groups = new Map([...pairGroups(now, next)].map(([a, b]) => [b, a]));
  const edges = new Map<number, number>();
  const used = new Set<number>();
  const pass = (test: (a: Diagram["edges"][number], b: Diagram["edges"][number]) => boolean) =>
    next.edges.forEach((e, i) => {
      if (edges.has(i)) return;
      const at = now.edges.findIndex((o, j) => !used.has(j) && o.from === e.from && o.to === e.to && test(o, e));
      if (at < 0) return;
      edges.set(i, at);
      used.add(at);
    });
  pass((a, b) => a.label === b.label && a.async === b.async);
  pass(() => true);
  // Na tabela, uma linha ou um campo a mais empurra os outros: cada um se acha pelo nome, e entre iguais pela ordem.
  const nth = (names: readonly string[], i: number, before: readonly string[]) => {
    let left = names.slice(0, i).filter((n) => n === names[i]).length;
    return before.findIndex((n) => n === names[i] && left-- === 0);
  };
  const fieldNames = (d: Diagram, id: string) => (d.nodes.find((n) => n.id === id)?.fields ?? []).map((f) => f.name);
  return (part: string): string | null => {
    const [kind, id, what] = part.split(" ");
    const [piece, a, b] = what?.split(":") ?? [];
    if (piece === "nfield" || piece === "nkey") {
      const at = nth(fieldNames(next, id), Number(a), fieldNames(now, id));
      return at < 0 ? null : `n ${id} ${piece}:${at}`;
    }
    if (piece === "cell") {
      if (!now.table || !next.table) return null;
      const r = Number(a) && nth(next.table.rows.map((x) => x[0]), Number(a) - 1, now.table.rows.map((x) => x[0])) + 1;
      const c = nth(next.table.columns, Number(b), now.table.columns);
      return (Number(a) && !r) || c < 0 ? null : `n ${id} cell:${r}:${c}`;
    }
    // Na grade, o nome segue a coluna ou a linha dele quando entra outra antes.
    if (piece === "bname" && a !== "axis") {
      const names = (d: Diagram) => (a === "column" ? d.board?.columns : d.board?.rows);
      const [old, list] = [names(now), names(next)];
      if (!Array.isArray(old) || !Array.isArray(list)) return null;
      const at = old.indexOf(list[Number(b)]);
      if (at >= 0) return `b board bname:${a}:${at}`;
      // Um nome trocado: se só os nomes novos e só os antigos ficaram sem par, eles se casam pela ordem, e a cor fica.
      const [fresh, gone] = [list.flatMap((n, i) => (old.includes(n) ? [] : [i])), old.flatMap((n, i) => (list.includes(n) ? [] : [i]))];
      return fresh.length === gone.length ? `b board bname:${a}:${gone[fresh.indexOf(Number(b))]}` : null;
    }
    if (kind === "g") return groups.has(id) ? `g ${groups.get(id)} ${what}` : null;
    if (kind === "e") return edges.has(Number(id)) ? `e ${edges.get(Number(id))} ${what}` : null;
    return part;
  };
};

const COLOR_FIELDS = ["strokeColor", "backgroundColor"];
/** O que o estilo da cor governa: troca junto com ela (o modo "forte" engrossa o traço da caixa). */
const STYLE_FIELDS = [...COLOR_FIELDS, "strokeWidth", "fillStyle"];

/** Os que o código pinta igual: mesmo campo, mesmo tipo de peça, mesmo papel e mesma cor. */
const likeKey = (f: string, part: string, code: El) => `${f} ${part.split(" ").at(-1)!.split(":")[0]} ${String(code.customData?.role)} ${plain(code[f])}`;

/**
 * O que difere do código porque o estilo do time mudou (paleta ou modo da cor), e não porque alguém pintou: nenhuma forma de nó
 * ou de grupo tem mais a cor que o código de agora desenharia, as cores de código diferentes (ao menos duas; com uma só não dá
 * para saber) aparecem na tela como cores diferentes, e os que o código pinta igual mostram entre si o mesmo. O que destoa deles continua sendo da mão.
 */
const staleStyle = (here: ReadonlyMap<string, El>, plainOf: ReadonlyMap<string | null, El>) => {
  /** Por grupo de iguais: quantas vezes cada valor aparece na tela. Contado uma vez, para o desenho grande não travar a aba. */
  const groups = new Map<string, Map<string, number>>();
  /** Por campo de cor, nas formas: cada cor na tela e as cores de código das formas que a mostram. */
  const looks = new Map(COLOR_FIELDS.map((f) => [f, new Map<string, Set<string>>()]));
  let matches = false;
  for (const [part, mine] of here) {
    const code = plainOf.get(part);
    if (!code || code.type !== mine.type) continue;
    for (const f of STYLE_FIELDS) {
      const key = likeKey(f, part, code);
      const counts = groups.get(key) ?? new Map<string, number>();
      groups.set(key, counts.set(plain(mine[f]), (counts.get(plain(mine[f])) ?? 0) + 1));
      // Papel e transparente são os mesmos em qualquer estilo: não provam nada.
      if (!COLOR_FIELDS.includes(f) || !/^(n \S+ node|g \S+ group)$/.test(part) || code[f] === PAPER || code[f] === "transparent") continue;
      const bases = looks.get(f)!.get(plain(mine[f])) ?? new Set<string>();
      looks.get(f)!.set(plain(mine[f]), bases.add(plain(code[f])));
      if (same(mine[f], code[f])) matches = true;
    }
  }
  // A troca de estilo mantém os papéis distinguíveis; pintar tudo, não. Vale o campo com duas cores de código ou mais em que
  // nenhuma cor da tela serve a duas delas.
  const apart = [...looks.values()].some((shown) => new Set([...shown.values()].flatMap((b) => [...b])).size > 1 && [...shown.values()].every((b) => b.size === 1));
  const drifted = !matches && apart;
  // O valor do estilo antigo em cada grupo: o único, ou o que aparece mais vezes, sem empate.
  const old = new Map([...groups].map(([key, counts]) => {
    const [first, second] = [...counts].sort((a, b) => b[1] - a[1]);
    return [key, !second || first[1] > second[1] ? first[0] : null] as const;
  }));
  return (f: string, part: string, mine: unknown, code: El): boolean => {
    if (!drifted || !STYLE_FIELDS.includes(f)) return false;
    const key = likeKey(f, part, code);
    return !groups.get(key)?.has(plain(code[f])) && old.get(key) === plain(mine);
  };
};

/** Peças desenhadas pelo código, por parte. */
export type Parts = ReadonlyMap<string | null, El>;

export const byPart = (drawn: readonly El[]): Parts => new Map(drawn.map((el) => [partOf(el), el] as const));

/** Cores que valem em qualquer estilo: não dizem de qual o desenho é. */
const NEUTRAL = new Set<unknown>([PAPER, INK, "transparent"]);

/** Dos desenhos do código de agora, um por estilo, o que tem mais cores de nó e de grupo iguais às da tela (`here`, de `partsNow`). Empate: o último. */
export const closestBase = (here: ReadonlyMap<string, El>, bases: readonly Parts[]): number => {
  if (bases.length < 2) return 0;
  const hits = bases.map((base) => {
    let n = 0;
    for (const [part, code] of base) {
      if (part === null || !/^(n \S+ node|g \S+ group)$/.test(part)) continue;
      const mine = here.get(part);
      for (const f of COLOR_FIELDS) if (mine && !NEUTRAL.has(code[f]) && same(mine[f], code[f])) n++;
    }
    return n;
  });
  return hits.lastIndexOf(Math.max(...hits));
};

export interface Looks {
  /** O desenho de agora, de `partsNow`. */
  here: ReadonlyMap<string, El>;
  /** O que o código de agora desenha, no estilo em que o desenho está. */
  base: Parts;
  /** O que o código novo desenha nesse mesmo estilo: é ele que diz que campo o código muda. Sem isto, `drawn` já está nele. */
  asked?: Parts;
  /** O código de agora nos outros estilos que o desenho pode ter: a cor de um deles também não é da mão. */
  also?: readonly Parts[];
}

/**
 * `drawn`, o que o código novo desenha, com o que a mão tinha posto. `base` é o que o código de agora desenha.
 */
export const keepHand = (elements: readonly SceneElement[], now: Diagram, base: readonly ModelElement[], next: Diagram, drawn: readonly ModelElement[]): ModelElement[] =>
  keepLooks({ here: partsNow(elements, now), base: byPart(base.map((el) => toSceneElement(el) as El)) }, now, next, drawn);

/** A conta de `keepHand`, com as peças já lidas. */
export const keepLooks = ({ here, base: plainOf, asked: askedOf, also = [] }: Looks, now: Diagram, next: Diagram, drawn: readonly ModelElement[]): ModelElement[] => {
  const was = wasPart(now, next);
  const stale = staleStyle(here, plainOf);
  return drawn.map((model) => {
    const el = toSceneElement(model) as El;
    const part = partOf(el);
    const old = part === null ? null : was(part);
    const [mine, code] = [here.get(old ?? ""), plainOf.get(old ?? "")];
    const asked = askedOf ? askedOf.get(part) : el;
    if (!mine || !code || !asked || mine.type !== el.type) return model;
    const patch: Record<string, unknown> = {};
    // Uma seta virada à mão já está virada no código: a ponta dela não é um enfeite.
    const turned = !!mine.startArrowhead && !mine.endArrowhead;
    for (const f of [...FIELDS, ...(el.type === "text" ? TEXT_FIELDS : [])]) {
      if (turned && f.endsWith("Arrowhead")) continue;
      if (same(mine[f], code[f]) || !same(code[f], asked[f])) continue;
      // O desenho pode ter vindo de um arquivo ou de um convidado: só endereço aceito é gravado de novo.
      if (f === "link" && !validLink(mine.link)) continue;
      if (f === "groupIds" && !Array.isArray(mine.groupIds)) continue;
      if (COLOR_FIELDS.includes(f) && !NEUTRAL.has(mine[f]) && also.some((o) => same(mine[f], o.get(old)?.[f]))) continue;
      if (!stale(f, old!, mine[f], code)) patch[f] = mine[f] ?? null;
    }
    // Os grupos da mão vêm por fora do da própria parte, que tem o nome dela no código novo.
    if (patch.groupIds) patch.groupIds = [...((el.groupIds as string[] | undefined) ?? []), ...(mine.groupIds as string[]).filter((g) => !((code.groupIds as string[] | undefined) ?? []).includes(g))];
    if ("fontSize" in patch || "fontFamily" in patch) {
      // Outra letra, outra caixa: a medida é a de agora (proporcional, se o texto mudou), no mesmo centro.
      const by = same(mine.text, el.text) ? 1 : num(asked.width) / (num(code.width) || 1);
      const [w, h] = [num(mine.width) * by, num(mine.height)];
      Object.assign(patch, { width: w, height: h, x: num(el.x) + (el.textAlign === "left" && / (nfield|cell):/.test(part!) ? 0 : (num(el.width) - w) / 2), y: num(el.y) + (num(el.height) - h) / 2 });
    }
    return Object.keys(patch).length ? (toModel({ ...el, ...patch }) as ModelElement) : model;
  });
};

/** Vezes que a conta é refeita se o código do desenho muda enquanto o layout roda. */
const TRIES = 3;

/**
 * O código novo com a paleta escolhida no painel (#583), que mora no desenho e não no código. O Alto contraste não usa a `cor`
 * do código: se o código novo diz outra, vale o código, e a paleta sai.
 */
export const withPalette = (next: Diagram, now: Diagram | undefined, palette: DiagramStyle["palette"]): Diagram =>
  !palette || (palette === "contraste" && next.style.color && next.style.color !== now?.style.color) ? next : { ...next, style: { ...next.style, palette } };

/**
 * `drawParsed` de "Aplicar" (#578): o que a mão tinha posto no diagrama de agora fica no novo. A conta pede o que o código de
 * agora desenharia, então são dois layouts; um só quando o código não mudou ou não há diagrama. Se ele não se desenha, o
 * novo entra como sai do código.
 */
export const drawKeepingHand = async (
  engine: DrawTarget,
  diagram: Diagram,
  kept: string,
  prepare: (icons: (string | undefined)[]) => Promise<void> = async () => {},
  proceed: () => boolean = () => true,
  warn: (warnings: Problem[]) => void = () => {},
): Promise<boolean> => {
  for (let i = 1; ; i++) {
    const now = codeFromScene(engine.elements());
    const read = now === null ? null : parseCode(now);
    const here = read && !read.errors.length ? read.diagram : null;
    // A paleta escolhida no painel mora no desenho, não no código: sem ela, a cor dela pareceria posta à mão.
    const palette = now === null ? undefined : readDoc(engine.elements())?.doc.style.palette;
    const wanted = withPalette(diagram, read?.diagram, palette);
    if (here && palette) here.style.palette = palette;
    let base: readonly ModelElement[] | undefined;
    if (here && now !== kept) {
      try {
        await prepare(here.nodes.map((n) => n.icon));
        base = (await compileDiagram(here, now!)).elements;
      } catch {
        return drawParsed(engine, wanted, kept, prepare, proceed, warn);
      }
    }
    // Na última vez entra de todo jeito, como "Aplicar" sempre fez.
    const still = () => i === TRIES || codeFromScene(engine.elements()) === now;
    const target: DrawTarget = {
      elements: () => engine.elements(),
      applyDiagram: (fresh, files, remove) => {
        const drawn = fresh as readonly ModelElement[];
        engine.applyDiagram(here ? keepHand(engine.elements(), here, base ?? drawn, wanted, drawn) : drawn, files, remove);
      },
    };
    if (await drawParsed(target, wanted, kept, prepare, () => proceed() && still(), warn)) return true;
    if (!proceed()) return false;
  }
};
