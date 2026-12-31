// O "Aplicar" do painel de código, sem navegador: o que o servidor roda para a API e o MCP.
// Usa a linguagem como ela é (`../dsl`); aqui só fica o que no editor é trabalho do canvas
// (completar os elementos, posicionar e casar com o que já está no desenho).

import { generateNKeysBetween } from "fractional-indexing";

import { codeFromScene, compileDiagram, decompile, isAnnotation, parseCode, printDsl, type ModelFile, type Problem, type SceneElement } from "../dsl/index.ts";
import { keepNotes } from "../dsl/drawParsed.ts";
import { budgetOf, framesOf, overBudget, type Frame } from "../dsl/frames.ts";
import type { DiagramKind } from "../dsl/model.ts";
import { applyOps, parseOps, type Preview } from "../dsl/ops.ts";
import { toSceneElement } from "../engine/draw.ts";
import { keepInScene, type KeepOptions } from "./keep.ts";

type Obj = Record<string, unknown>;
type El = Obj & SceneElement & { x: number; y: number; width: number; height: number; version: number };

export type Applied =
  | { ok: false; errors: Problem[]; warnings: Problem[] }
  | {
      ok: true;
      /** O código guardado no desenho (Mermaid e PlantUML saem convertidos). */
      code: string;
      warnings: Problem[];
      /** Só o que muda: o diagrama novo e o que saiu dele, marcado como apagado. */
      elements: Obj[];
      files: ModelFile[];
    };

/** Distância entre um diagrama novo e o que já existe no desenho. */
const GAP = 80;

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const nonce = () => Math.floor(Math.random() * 2 ** 31);

const bounds = (elements: readonly Obj[]): [number, number, number, number] => {
  let [x1, y1, x2, y2] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const el of elements) {
    const points = Array.isArray(el.points) ? (el.points as unknown[][]) : [[0, 0], [num(el.width), num(el.height)]];
    for (const p of points) {
      const [x, y] = [num(el.x) + num(p[0]), num(el.y) + num(p[1])];
      [x1, y1, x2, y2] = [Math.min(x1, x), Math.min(y1, y), Math.max(x2, x), Math.max(y2, y)];
    }
  }
  return [x1, y1, x2, y2];
};

/** Índices de ordem acima dos que existem. Índice estranho num arquivo de fora: vale a ordem da lista. */
const orderAbove = (elements: readonly Obj[], n: number): (string | null)[] => {
  let top: string | null = null;
  for (const el of elements) if (typeof el.index === "string" && (top === null || el.index > top)) top = el.index;
  try {
    return generateNKeysBetween(top, null, n);
  } catch {
    return Array.from({ length: n }, () => null);
  }
};

/** Campos que todo elemento gravado tem e o compilador da linguagem não precisa dizer. */
const complete = (el: Obj): Obj => ({
  frameId: null,
  link: null,
  locked: false,
  isDeleted: false,
  boundElements: null,
  roundness: null,
  seed: nonce(),
  ...(el.type === "text" ? { containerId: null } : {}),
  ...(el.type === "arrow" ? { lastCommittedPoint: null } : {}),
  ...el,
});

export const codeOf = (elements: readonly unknown[]): string => codeFromScene(elements as SceneElement[]) ?? "";

export const applyCode = async (source: string, stored: readonly unknown[], keep: KeepOptions = {}): Promise<Applied> => {
  const started = Date.now();
  const code = source.replace(/\r\n?/g, "\n");
  const { diagram, errors, warnings, converted } = parseCode(code);
  if (errors.length) return { ok: false, errors, warnings };
  const kept = converted ? printDsl(diagram) : code;
  const compiled = await compileDiagram(diagram, kept);

  const current = stored as El[];
  const old = new Map(current.map((el) => [el.id, el]));
  const found = decompile(current);
  const gone = new Set(found?.owned ?? []);
  const hand = keepInScene(current, found, diagram, compiled.elements, started, keep);
  const incoming = keepNotes(current, hand.elements).map((el) => complete(toSceneElement(el)) as El);
  const ids = new Set(incoming.map((el) => el.id));
  const live = current.filter((el) => !el.isDeleted);
  const before = live.filter((el) => gone.has(el.id));

  // O diagrama fica onde o anterior começava; sem anterior, à direita do que já existe.
  let [dx, dy] = [0, 0];
  if (incoming.length) {
    const [minX, minY] = bounds(incoming);
    // Os nós ficam onde estavam: um título ou uma nota a mais não os empurra.
    const core = before.filter((el) => !isAnnotation(el));
    if (core.length) {
      const [x, y] = bounds(core);
      const [ix, iy] = bounds(incoming.filter((el) => !isAnnotation(el)));
      [dx, dy] = [x - ix, y - iy];
    } else if (live.length) {
      const [, y, x] = bounds(live);
      [dx, dy] = [x + GAP - minX, y - minY];
    }
  }

  const order = orderAbove(current.filter((el) => !ids.has(el.id)), incoming.length);
  const updated = Date.now();
  const placed = incoming.map((el, i) => {
    const previous = old.get(el.id);
    // Setas feitas à mão que continuam presas a um nó seguem na lista dele.
    const bound = Array.isArray(previous?.boundElements) ? (previous.boundElements as { id: string }[]) : [];
    const drawnByHand = bound.filter((b) => !gone.has(b.id) && !ids.has(b.id));
    return {
      ...el,
      x: el.x + dx,
      y: el.y + dy,
      index: order[i],
      boundElements: drawnByHand.length ? [...((el.boundElements as unknown[] | null) ?? []), ...drawnByHand] : el.boundElements,
      // O que entra tem que ganhar da cópia que já existe.
      version: num(previous?.version) + 1,
      versionNonce: nonce(),
      updated,
    };
  });
  const removed = before
    .filter((el) => !ids.has(el.id))
    .map((el) => ({ ...el, isDeleted: true, version: num(el.version) + 1, versionNonce: nonce(), updated }));
  return { ok: true, code: kept, warnings: [...warnings, ...(compiled.warnings ?? []), ...hand.warnings], elements: [...removed, ...placed], files: compiled.files };
};

export type Checked = { ok: false; errors: Problem[] } | { ok: true; frames: Frame[]; overBudget: string[]; kind?: DiagramKind };

/** Lê o código sem desenhar: erros com linha e coluna, e o tamanho de cada quadro (a IA, #147). */
export const checkCode = (source: string): Checked => {
  const { diagram, errors } = parseCode(source.replace(/\r\n?/g, "\n"));
  if (errors.length) return { ok: false, errors };
  const frames = framesOf(diagram);
  return { ok: true, frames, overBudget: overBudget(frames, budgetOf(diagram)), ...(diagram.kind ? { kind: diagram.kind } : {}) };
};

/** O que a IA enxerga do diagrama para citar por id: nós, grupos (com a chave) e ligações. */
export type Outline =
  | { ok: false; errors: Problem[] }
  | {
      ok: true;
      kind?: DiagramKind;
      nodes: ({ id: string; label: string; group: string | null } & Partial<Record<"caption" | "role" | "icon" | "shape", string>>)[];
      groups: { key: string; name: string; parent: string | null; role?: string }[];
      /** Na sequência, na ordem das mensagens: a posição de uma é a ordem dela na lista, a partir de 1. */
      edges: { from: string; to: string; async: boolean; label?: string }[];
      /** O texto de cada nota: a de um nó ou grupo sai com ele. */
      notes: string[];
    };

export const outlineCode = (source: string): Outline => {
  const { diagram, errors } = parseCode(source.replace(/\r\n?/g, "\n"));
  if (errors.length) return { ok: false, errors };
  return {
    ok: true,
    ...(diagram.kind ? { kind: diagram.kind } : {}),
    nodes: diagram.nodes.map((n) => ({ id: n.id, label: n.label, group: n.group, caption: n.caption, role: n.role, icon: n.icon, shape: n.shape })),
    groups: diagram.groups.map((g) => ({ key: g.key, name: g.name, parent: g.parent, role: g.role })),
    edges: diagram.edges.map((e) => ({ from: e.from, to: e.to, async: e.async, ...(e.label ? { label: e.label } : {}) })),
    notes: (diagram.notes ?? []).map((n) => n.text),
  };
};

export type Edited = { ok: false; errors: string[] } | { ok: true; code: string; preview: Preview };

/**
 * Aplica ao código as operações que a IA devolveu (JSON em texto) e devolve o código novo e a prévia.
 * Quadro que passa do orçamento da IA e piorou com a edição é recusado; quadro que já estava acima e não
 * cresceu, não. Nada é aplicado pela metade. O agente externo (`budget = false`) não tem o orçamento da IA do
 * app: valem os tetos da linguagem (nós, conexões, tamanho do código), conferidos em `applyOps` e ao ler o código novo.
 */
export const editCode = (source: string, opsJson: string, budget = true): Edited => {
  const read = parseCode(source.replace(/\r\n?/g, "\n"));
  if (read.errors.length) return { ok: false, errors: read.errors.map((p) => `${p.line}:${p.column}: ${p.message}`) };
  let raw: unknown;
  try {
    raw = JSON.parse(opsJson);
  } catch {
    return { ok: false, errors: ["A resposta não é JSON."] };
  }
  const ops = parseOps(raw);
  if (!ops.ok) return ops;
  const applied = applyOps(read.diagram, ops.ops);
  if (!applied.ok) return applied;

  if (!budget) return { ok: true, code: printDsl(applied.diagram), preview: applied.preview };

  const before = new Map(framesOf(read.diagram).map((f) => [f.name, f]));
  const limit = budgetOf(applied.diagram);
  const worse = framesOf(applied.diagram).filter((f) => {
    const was = before.get(f.name);
    return (f.nodes > limit.nodes || f.edges > limit.edges) && (!was || f.nodes > was.nodes || f.edges > was.edges);
  });
  if (worse.length) return { ok: false, errors: overBudget(worse, limit) };
  return { ok: true, code: printDsl(applied.diagram), preview: applied.preview };
};
