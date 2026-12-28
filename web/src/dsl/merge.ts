// A conversa muda um desenho que outras pessoas também mudam (#561). Aqui ficam as duas contas de três pontas, sobre o
// modelo do diagrama: pôr no desenho de agora as operações que a IA fez para o de antes, e tirar dele o que uma mudança
// da conversa fez. Nenhuma passa por cima do que alguém mudou no meio. Sem imports de runtime: roda no Node.

import type { Diagram, DiagramEdge, DiagramGroup, DiagramNode } from "./model.ts";
import { applyOps, parseOps, type Op, type Preview } from "./ops.ts";

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** Cada grupo pelo caminho de nomes, porque as chaves (`g1`, `g2`…) mudam quando entra um grupo antes; repetidos levam um número. */
const groupPaths = (d: Diagram): Map<string, string> => {
  const byKey = new Map(d.groups.map((g) => [g.key, g]));
  const seen = new Map<string, number>();
  const out = new Map<string, string>();
  for (const g of d.groups) {
    const names: string[] = [];
    for (let at: DiagramGroup | undefined = g, n = 0; at && n < 50; at = at.parent === null ? undefined : byKey.get(at.parent), n++) names.unshift(at.name);
    const path = JSON.stringify(names);
    const nth = seen.get(path) ?? 0;
    seen.set(path, nth + 1);
    out.set(g.key, `${path}#${nth}`);
  }
  return out;
};

const members = (d: Diagram, key: string) => d.nodes.filter((n) => n.group === key).map((n) => n.id);

/** Grupo de `a` → o mesmo grupo em `b`: pelo caminho de nomes; o que mudou de nome, por ter os mesmos nós. */
export const pairGroups = (a: Diagram, b: Diagram): Map<string, string> => {
  const paths = new Map([...groupPaths(b)].map(([key, path]) => [path, key]));
  const out = new Map<string, string>();
  const taken = new Set<string>();
  for (const [key, path] of groupPaths(a)) {
    const other = paths.get(path);
    if (other === undefined) continue;
    out.set(key, other);
    taken.add(other);
  }
  for (const g of a.groups) {
    if (out.has(g.key)) continue;
    const mine = new Set(members(a, g.key));
    let best: { key: string; n: number } | undefined;
    for (const o of b.groups) {
      const n = taken.has(o.key) ? 0 : members(b, o.key).filter((id) => mine.has(id)).length;
      if (n > (best?.n ?? 0)) best = { key: o.key, n };
    }
    if (!best) continue;
    out.set(g.key, best.key);
    taken.add(best.key);
  }
  return out;
};

export type Rebased = { ok: true; diagram: Diagram; preview: Preview } | { ok: false; why: "changed" | "refused" };

/**
 * O nó novo que ficou no meio de um caminho (`a > novo > b`) é escrito antes do destino: o layout segue a ordem do código, e no
 * fim dela ele ficaria depois do `b`, com a seta voltando. Só mexe na ordem do que acabou de entrar.
 */
export const orderInPath = (d: Diagram, added: readonly string[]): Diagram => {
  const fresh = new Set(added);
  const byId = new Map(d.nodes.map((n) => [n.id, n]));
  const nodes = d.nodes.map((n) => {
    if (!fresh.has(n.id)) return n;
    const near = (ids: string[]) => ids.flatMap((id) => (fresh.has(id) ? [] : (byId.get(id) ?? [])));
    // A ordem é escrita dentro do grupo: o destino precisa estar no mesmo.
    const next = near(d.edges.filter((e) => e.from === n.id).map((e) => e.to)).filter((x) => x.group === n.group);
    const from = near(d.edges.filter((e) => e.to === n.id).map((e) => e.from));
    const to = next.filter((x) => from.some((f) => f.order < x.order)).sort((a, b) => a.order - b.order)[0];
    return to ? { ...n, order: to.order - 0.5 } : n;
  });
  return { ...d, nodes };
};

const between = (d: Diagram, from: string, to: string) => d.edges.filter((e) => e.from === from && e.to === to);
const touching = (d: Diagram, id: string) => d.edges.filter((e) => e.from === id || e.to === id);

/**
 * Aplica ao desenho de agora (`now`) as operações que a IA fez olhando para `asked`. Se o que uma operação muda ou tira
 * foi mudado por alguém nesse meio-tempo, nada é aplicado (`changed`): a pessoa pede de novo, sobre o desenho novo.
 */
export const rebaseOps = (asked: Diagram, now: Diagram, raw: unknown): Rebased => {
  const read = parseOps(raw);
  if (!read.ok) return { ok: false, why: "refused" };
  const changed: Rebased = { ok: false, why: "changed" };
  const still = same(asked, now);
  let ops = read.ops;
  if (!still) {
    if (asked.kind !== now.kind) return changed;
    const made = new Set(ops.flatMap((o) => (o.op === "add_node" ? [`n ${o.id}`] : o.op === "add_group" ? [`g ${o.id}`] : [])));
    // Só o mesmo caminho de nomes: um grupo que alguém renomeou não é adivinhado.
    const paths = new Map([...groupPaths(now)].map(([key, path]) => [path, key]));
    const old = groupPaths(asked);
    let lost = false;
    const key = <T extends string | null | undefined>(k: T): T => {
      if (k === null || k === undefined || made.has(`g ${k}`)) return k;
      const found = paths.get(old.get(k) ?? "");
      if (found === undefined) lost = true;
      return (found ?? k) as T;
    };
    const node = (d: Diagram, id: string) => d.nodes.find((n) => n.id === id);
    const place = (d: Diagram, n: DiagramNode) => (n.group === null ? null : groupPaths(d).get(n.group));
    for (const o of ops) {
      if (o.op === "add_edge" || o.op === "update_edge" || o.op === "remove_edge") {
        // Posição na lista só vale na lista em que foi escolhida.
        if (o.index !== undefined && !same(asked.edges, now.edges)) return changed;
        if (o.op !== "add_edge" && !same(between(asked, o.from, o.to), between(now, o.from, o.to))) return changed;
      } else if (o.op === "update_node" && !made.has(`n ${o.id}`)) {
        const [a, b] = [node(asked, o.id), node(now, o.id)];
        if (!a || !b) return changed;
        for (const f of ["label", "icon", "shape", "caption", "role"] as const) if (f in o && !same(a[f], b[f])) return changed;
        if ("group" in o && place(asked, a) !== place(now, b)) return changed;
      } else if (o.op === "remove_node" && !made.has(`n ${o.id}`)) {
        const [a, b] = [node(asked, o.id), node(now, o.id)];
        // Tirar o nó leva as conexões dele: as que alguém ligou depois não foram vistas pela IA.
        if (!a || !b || !same({ ...a, group: 0, order: 0 }, { ...b, group: 0, order: 0 }) || !same(touching(asked, o.id), touching(now, o.id))) return changed;
      } else if ((o.op === "update_group" || o.op === "remove_group") && !made.has(`g ${o.id}`)) {
        const a = asked.groups.find((g) => g.key === o.id);
        const b = now.groups.find((g) => g.key === key(o.id));
        if (!a || !b || lost || !same(a.role, b.role)) return changed;
        if (o.op === "remove_group" && !same(members(asked, a.key).sort(), members(now, b.key).sort())) return changed;
      }
    }
    ops = ops.map((o): Op => {
      if ((o.op === "add_node" || o.op === "update_node") && "group" in o) return { ...o, group: key(o.group) };
      if (o.op === "add_group" && "parent" in o) return { ...o, parent: key(o.parent) };
      if (o.op === "update_group") return { ...o, id: key(o.id), ...("parent" in o ? { parent: key(o.parent) } : {}) };
      if (o.op === "remove_group") return { ...o, id: key(o.id) };
      return o;
    });
    if (lost) return changed;
  }
  const done = applyOps(now, ops);
  if (done.ok) {
    const added = done.preview.added.flatMap((i) => (i.kind === "node" ? [i.id] : []));
    return { ok: true, diagram: done.diagram.kind ? done.diagram : orderInPath(done.diagram, added), preview: done.preview };
  }
  return { ok: false, why: still ? "refused" : "changed" };
};

/** Cada conexão com um nome que não depende da posição: as pontas e qual delas é, entre as de pontas iguais. */
const edgeKeys = (edges: readonly DiagramEdge[]): Map<string, DiagramEdge> => {
  const seen = new Map<string, number>();
  return new Map(
    edges.map((e) => {
      const ends = `${e.from} ${e.to}`;
      const nth = seen.get(ends) ?? 0;
      seen.set(ends, nth + 1);
      return [`${ends} ${nth}`, e];
    }),
  );
};

const NODE_FIELDS = ["label", "icon", "shape", "caption", "role"] as const;

/** Põe em `to[field]` o valor de `value`; ausente some do objeto. */
const put = <T extends object, K extends keyof T>(to: T, field: K, value: T[K]) => {
  if (value === undefined) delete to[field];
  else to[field] = value;
};

/**
 * Tira de `now` o que mudou de `before` para `after`, e só isso: o que entrou sai, o que saiu volta, e cada campo volta
 * ao valor de antes se ainda está como a mudança o deixou. O que outra pessoa fez no meio fica.
 */
export const revertDiagram = (before: Diagram, after: Diagram, now: Diagram): Diagram => {
  const out: Diagram = { ...now, style: { ...now.style }, nodes: now.nodes.map((n) => ({ ...n })), groups: now.groups.map((g) => ({ ...g })), edges: now.edges.map((e) => ({ ...e })) };
  const forward = pairGroups(before, after);
  const toNow = pairGroups(after, now);
  /** Grupo de antes → grupo no desenho que sai daqui. */
  const back = new Map<string, string>();
  for (const [a, b] of forward) if (toNow.has(b)) back.set(a, toNow.get(b)!);

  // Os grupos que a mudança tirou voltam; os de fora primeiro, para o de dentro achar o seu.
  for (const g of before.groups) {
    if (forward.has(g.key)) continue;
    let fresh = `v${g.key}`;
    while (out.groups.some((x) => x.key === fresh)) fresh = `v${fresh}`;
    out.groups.push({ ...g, key: fresh, parent: g.parent === null ? null : (back.get(g.parent) ?? null) });
    back.set(g.key, fresh);
  }
  const home = (key: string | null) => (key === null ? null : (back.get(key) ?? null));
  for (const g of before.groups) {
    const b = after.groups.find((x) => x.key === forward.get(g.key));
    const c = out.groups.find((x) => x.key === back.get(g.key));
    if (!b || !c) continue;
    if (c.name === b.name) c.name = g.name;
    if (same(c.role, b.role)) put(c, "role", g.role);
    if (c.parent === (b.parent === null ? null : toNow.get(b.parent))) c.parent = home(g.parent);
  }

  const was = new Map(before.nodes.map((n) => [n.id, n]));
  const did = new Map(after.nodes.map((n) => [n.id, n]));
  out.nodes = out.nodes.filter((n) => !did.has(n.id) || was.has(n.id));
  for (const n of before.nodes) if (!did.has(n.id) && !out.nodes.some((x) => x.id === n.id)) out.nodes.push({ ...n, group: home(n.group) });
  for (const n of out.nodes) {
    const [a, b] = [was.get(n.id), did.get(n.id)];
    if (!a || !b) continue;
    for (const f of NODE_FIELDS) if (!same(a[f], b[f]) && same(n[f], b[f])) put(n, f, a[f] as never);
    if (n.group === (b.group === null ? null : (toNow.get(b.group) ?? null))) n.group = home(a.group);
  }

  // Os grupos que a mudança criou saem; o que outra pessoa pôs neles sobe um nível.
  const kept = new Set(forward.values());
  for (const g of after.groups) {
    const gone = out.groups.find((x) => x.key === toNow.get(g.key));
    if (kept.has(g.key) || !gone) continue;
    for (const n of out.nodes) if (n.group === gone.key) n.group = gone.parent;
    for (const x of out.groups) if (x.parent === gone.key) x.parent = gone.parent;
    out.groups = out.groups.filter((x) => x !== gone);
  }

  const [e0, e1, e2] = [edgeKeys(before.edges), edgeKeys(after.edges), edgeKeys(out.edges)];
  const dropped = new Set<DiagramEdge>();
  for (const key of e1.keys()) if (!e0.has(key) && e2.has(key)) dropped.add(e2.get(key)!);
  for (const [key, a] of e0) {
    const [b, c] = [e1.get(key), e2.get(key)];
    if (!b || !c) continue;
    if (a.async !== b.async && c.async === b.async) c.async = a.async;
    if (!same(a.label, b.label) && same(c.label, b.label)) put(c, "label", a.label);
  }
  out.edges = out.edges.filter((e) => !dropped.has(e));
  [...e0].forEach(([key, a], i) => {
    if (!e1.has(key) && !e2.has(key)) out.edges.splice(Math.min(i, out.edges.length), 0, { ...a });
  });
  const alive = new Set(out.nodes.map((n) => n.id));
  out.edges = out.edges.filter((e) => alive.has(e.from) && alive.has(e.to));

  // Nota e destaque só saem junto com o alvo: voltam os que a mudança levou.
  const has = (key: string | undefined) => key === undefined || out.groups.some((g) => g.key === key);
  const notes = [...(now.notes ?? [])];
  for (const n of before.notes ?? []) {
    const moved = n.group === undefined ? n : { ...n, group: home(n.group) ?? undefined };
    if (!(after.notes ?? []).some((x) => x.text === n.text) && !notes.some((x) => x.text === n.text)) notes.push(moved);
  }
  const marks = (now.highlights ?? []).map((h) => ({ ...h }));
  (before.highlights ?? []).forEach((h) => {
    const kept = { ...h, groups: h.groups.map((g) => forward.get(g)) };
    if ((after.highlights ?? []).some((x) => same(x, kept))) return;
    const mapped = { ...h, groups: h.groups.flatMap((g) => home(g) ?? []) };
    const mine = marks.find((x) => same(x.label, h.label) && x.nodes.every((id) => h.nodes.includes(id)));
    if (mine) [mine.nodes, mine.groups] = [[...new Set([...mine.nodes, ...h.nodes])], [...new Set([...mine.groups, ...mapped.groups])]];
    else marks.push(mapped);
  });
  out.notes = notes.filter((n) => (n.node === undefined || alive.has(n.node)) && has(n.group));
  out.highlights = marks.map((h) => ({ ...h, nodes: h.nodes.filter((id) => alive.has(id)), groups: h.groups.filter(has) })).filter((h) => h.nodes.length || h.groups.length);
  if (!out.notes.length) delete out.notes;
  if (!out.highlights.length) delete out.highlights;
  return out;
};
