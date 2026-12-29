// Anotações do diagrama (#369): título, notas e destaques. Entram depois do layout, em volta do que ele fez:
// nenhum nó, grupo ou conexão sai do lugar por causa delas.

import { LINE, PILL_TEXT, groupPill, textWidth, type Box, type Layout } from "./layout.ts";
import type { Diagram, Problem } from "./model.ts";

export const TITLE_TEXT = 24;
export const NOTE_TEXT = 12;
/** Largura máxima do texto de uma nota antes de quebrar. */
const NOTE_WIDTH = 180;
const NOTE_PAD = 10;
/** Folga entre um destaque e o que ele cerca. */
const MARK_PAD = 14;
/** Até onde uma nota procura lugar em volta do alvo. */
const REACH = 260;

export interface PlacedNote {
  box: Box;
  lines: string[];
  /** A linha até o alvo; sem alvo, não há. */
  leader?: [[number, number], [number, number]];
}
export interface PlacedMark {
  box: Box;
  pill?: Box;
}
export interface Annotations {
  title?: Box;
  notes: PlacedNote[];
  marks: PlacedMark[];
  warnings: Problem[];
}

const grow = (b: Box, by: number): Box => ({ x: b.x - by, y: b.y - by, width: b.width + 2 * by, height: b.height + 2 * by });
const hits = (a: Box, b: Box) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
const union = (boxes: readonly Box[]): Box => {
  let [x1, y1, x2, y2] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const b of boxes) [x1, y1, x2, y2] = [Math.min(x1, b.x), Math.min(y1, b.y), Math.max(x2, b.x + b.width), Math.max(y2, b.y + b.height)];
  return { x: x1, y: y1, width: x2 - x1, height: y2 - y1 };
};
const middle = (b: Box): [number, number] => [b.x + b.width / 2, b.y + b.height / 2];

/** Quebra um texto em linhas que cabem na nota; palavra maior que a linha é cortada. */
export const wrap = (text: string): string[] => {
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(/\s+/).filter(Boolean)) {
    if (line && textWidth(`${line} ${word}`, NOTE_TEXT) <= NOTE_WIDTH) {
      line = `${line} ${word}`;
      continue;
    }
    if (line) lines.push(line);
    line = "";
    for (const c of word) {
      if (line && textWidth(line + c, NOTE_TEXT) > NOTE_WIDTH) {
        lines.push(line);
        line = "";
      }
      line += c;
    }
  }
  if (line) lines.push(line);
  return lines;
};

/** O ponto da borda de `b` mais perto de `p`. */
const edgeOf = (b: Box, p: [number, number]): [number, number] => [Math.max(b.x, Math.min(b.x + b.width, p[0])), Math.max(b.y, Math.min(b.y + b.height, p[1]))];

export const annotate = (d: Diagram, layout: Layout): Annotations => {
  const nodes = d.nodes.map((n) => ({ id: n.id, box: layout.nodes[n.id] }));
  const pills = d.groups.map((g) => layout.pills?.[g.key] ?? groupPill(layout.groups[g.key], g.name));
  const labels = layout.edges.flatMap((e) => (e.label ? [e.label] : []));
  // Cada trecho de conexão como uma caixa fina: os do layout são retos.
  const lines = layout.edges.flatMap((e) => e.points.slice(1).map((p, i) => grow(union([e.points[i], p].map(([x, y]) => ({ x, y, width: 0, height: 0 }))), 2)));
  const groups = d.groups.map((g) => layout.groups[g.key]);
  const grid = layout.grid ? [layout.grid.box] : layout.board ? [layout.board.outer] : [];
  const everything = [...grid, ...nodes.map((n) => n.box), ...groups, ...pills, ...labels, ...lines];
  const out: Annotations = { notes: [], marks: [], warnings: [] };
  if (!everything.length) return out;

  const inGroup = new Map<string, Set<string>>();
  for (const n of d.nodes) {
    for (let k: string | null = n.group; k; k = d.groups.find((g) => g.key === k)?.parent ?? null) (inGroup.get(k) ?? inGroup.set(k, new Set()).get(k)!).add(n.id);
  }

  for (const h of d.highlights ?? []) {
    const box = grow(union([...h.nodes.map((id) => layout.nodes[id]), ...h.groups.map((k) => layout.groups[k])]), MARK_PAD);
    // A etiqueta fica na borda de baixo: a de cima é a dos nomes de grupo.
    const pill = h.label ? { x: box.x + 16, y: box.y + box.height - 10, width: textWidth(h.label, PILL_TEXT, true) + 20, height: 20 } : undefined;
    out.marks.push({ box, pill });
    const asked = new Set([...h.nodes, ...h.groups.flatMap((k) => [...(inGroup.get(k) ?? [])])]);
    const extra = nodes.filter((n) => !asked.has(n.id) && hits(box, n.box)).map((n) => n.id);
    if (extra.length) out.warnings.push({ line: h.line ?? 1, column: 1, message: `O destaque também cerca: ${extra.slice(0, 5).join(", ")}${extra.length > 5 ? "…" : ""}. O layout é automático; destaque nós vizinhos ou um grupo.` });
  }

  // Do que uma nota desvia sempre, e do que ela só evita se puder.
  const solid = [...grid, ...nodes.map((n) => n.box), ...pills, ...labels, ...out.marks.flatMap((m) => (m.pill ? [m.pill] : []))];
  const soft = [...lines, ...out.marks.map((m) => m.box)];
  const all = [...everything, ...out.marks.flatMap((m) => [m.box, ...(m.pill ? [m.pill] : [])])];
  const loose: { i: number; size: { width: number; height: number } }[] = [];
  const placed: Box[] = [];

  (d.notes ?? []).forEach((note, i) => {
    const text = wrap(note.text);
    const size = {
      width: Math.max(...text.map((l) => textWidth(l, NOTE_TEXT))) + 2 * NOTE_PAD,
      height: Math.round(text.length * NOTE_TEXT * LINE * 10) / 10 + 2 * NOTE_PAD,
    };
    out.notes[i] = { box: { x: 0, y: 0, ...size }, lines: text };
    const target = note.node !== undefined ? layout.nodes[note.node] : note.group !== undefined ? layout.groups[note.group] : undefined;
    if (!target) return void loose.push({ i, size });
    const around = grow(target, REACH + Math.max(size.width, size.height));
    const near = [...solid, ...placed].filter((b) => hits(around, b));
    const avoid = soft.filter((b) => hits(around, b));
    // Um grupo que não é o do alvo não ganha a nota de outro; a borda de nenhum é cortada.
    const walls = groups.filter((g) => hits(around, g));
    const inside = (b: Box, g: Box) => b.x >= g.x && b.y >= g.y && b.x + b.width <= g.x + g.width && b.y + b.height <= g.y + g.height;
    const cuts = (b: Box) => walls.some((g) => hits(b, g) && !(inside(b, g) && inside(target, g)));
    const [cx, cy] = middle(target);
    let spare: Box | null = null;
    let found: Box | null = null;
    for (let gap = 16; gap <= REACH && !found; gap += 20) {
      for (const shift of [0, 0.5, -0.5]) {
        const dx = shift * (target.width + size.width);
        const dy = shift * (target.height + size.height);
        for (const [x, y] of [
          [cx - size.width / 2 + dx, target.y + target.height + gap],
          [cx - size.width / 2 + dx, target.y - gap - size.height],
          [target.x + target.width + gap, cy - size.height / 2 + dy],
          [target.x - gap - size.width, cy - size.height / 2 + dy],
        ]) {
          const at = { x, y, ...size };
          const roomy = grow(at, 8);
          if (found || near.some((b) => hits(roomy, b)) || cuts(roomy)) continue;
          if (avoid.some((b) => hits(at, b))) spare ??= at;
          else found = at;
        }
      }
    }
    const box = found ?? spare;
    if (!box) return void loose.push({ i, size });
    placed.push(box);
    out.notes[i].box = box;
  });

  // Sem alvo, ou sem lugar perto dele: numa fileira embaixo de tudo.
  if (loose.length) {
    const under = union([...all, ...placed]);
    let x = under.x;
    let y = under.y + under.height + 32;
    let tall = 0;
    for (const { i, size } of loose) {
      if (x > under.x && x + size.width > under.x + Math.max(under.width, 600)) {
        x = under.x;
        y += tall + 16;
        tall = 0;
      }
      out.notes[i].box = { x, y, ...size };
      placed.push(out.notes[i].box);
      x += size.width + 16;
      tall = Math.max(tall, size.height);
    }
  }
  (d.notes ?? []).forEach((note, i) => {
    const target = note.node !== undefined ? layout.nodes[note.node] : note.group !== undefined ? layout.groups[note.group] : undefined;
    if (!target) return;
    const { box } = out.notes[i];
    const a = edgeOf(box, middle(target));
    out.notes[i].leader = [a, edgeOf(target, a)];
  });

  if (d.title) {
    const top = union([...all, ...placed]);
    const height = Math.round(TITLE_TEXT * LINE * 10) / 10;
    out.title = { x: top.x, y: top.y - 24 - height, width: textWidth(d.title, TITLE_TEXT), height };
  }
  return out;
};
