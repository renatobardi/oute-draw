// Edição do diagrama por operações (issue #148): a IA devolve o que muda, por id, e este módulo confere
// e aplica sobre o modelo. O que a operação não cita não é tocado: mesmo id, rótulo, papel, ícone,
// legenda, grupo e ligações. Sem imports de runtime: roda no Node, no navegador e no interpretador do servidor.

import { DSL_LIMITS, type Diagram, type DiagramEdge, type DiagramGroup, type DiagramNode, type Role, type Shape } from "./model.ts";
import { iconFrom, roleFrom, shapeFrom } from "./vocab.ts";

/** Quantas operações um pedido pode trazer. */
export const MAX_OPS = 50;
/** Tamanho máximo de um rótulo, nome ou legenda vindo da IA. */
const MAX_TEXT = 200;
/** Id novo de nó ou grupo: o que o parser aceita, sem hífen nem acento. */
const NEW_ID = /^[a-z][a-z0-9_]{0,39}$/;

export type Op =
  | { op: "add_node"; id: string; label?: string; icon?: string; shape?: Shape | "box"; caption?: string; role?: Role; group?: string | null }
  | { op: "update_node"; id: string; label?: string; icon?: string | null; shape?: Shape | "box" | null; caption?: string | null; role?: Role | null; group?: string | null }
  | { op: "remove_node"; id: string }
  | { op: "add_edge"; from: string; to: string; async?: boolean; label?: string; index?: number }
  | { op: "update_edge"; from: string; to: string; async?: boolean; label?: string | null; index?: number }
  | { op: "remove_edge"; from: string; to: string; index?: number }
  | { op: "add_group"; id: string; name: string; role?: Role; parent?: string | null }
  | { op: "update_group"; id: string; name?: string; role?: Role | null; parent?: string | null }
  | { op: "remove_group"; id: string };

/** Um item do que a prévia mostra: o que é e como se chama na tela. */
export interface PreviewItem {
  kind: "node" | "edge" | "group";
  /** Id do nó ou do grupo; `de → para` na ligação. */
  id: string;
  /** O que a pessoa lê: rótulo do nó, nome do grupo, `A → B` da ligação. */
  text: string;
  /** Só em "mudou": o que mudou, em português. */
  what?: string[];
}

export interface Preview {
  added: PreviewItem[];
  changed: PreviewItem[];
  removed: PreviewItem[];
}

export type Applied = { ok: true; diagram: Diagram; preview: Preview } | { ok: false; errors: string[] };

const clone = (d: Diagram): Diagram => ({
  ...d,
  style: { ...d.style },
  nodes: d.nodes.map((n) => ({ ...n })),
  groups: d.groups.map((g) => ({ ...g })),
  edges: d.edges.map((e) => ({ ...e })),
  ...(d.notes ? { notes: d.notes.map((n) => ({ ...n })) } : {}),
  ...(d.highlights ? { highlights: d.highlights.map((h) => ({ ...h, nodes: [...h.nodes], groups: [...h.groups] })) } : {}),
});

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

const FIELDS: Record<Op["op"], readonly string[]> = {
  add_node: ["id", "label", "icon", "shape", "caption", "role", "group"],
  update_node: ["id", "label", "icon", "shape", "caption", "role", "group"],
  remove_node: ["id"],
  add_edge: ["from", "to", "async", "label", "index"],
  update_edge: ["from", "to", "async", "label", "index"],
  remove_edge: ["from", "to", "index"],
  add_group: ["id", "name", "role", "parent"],
  update_group: ["id", "name", "role", "parent"],
  remove_group: ["id"],
};

/**
 * Lê as operações que a IA devolveu (já em JSON). Forma errada, operação desconhecida, campo que a
 * operação não tem e valor de tipo errado são recusados, cada um com a posição da operação na lista.
 */
export const parseOps = (raw: unknown): { ok: true; ops: Op[] } | { ok: false; errors: string[] } => {
  const list = isObject(raw) && Array.isArray(raw.ops) ? raw.ops : Array.isArray(raw) ? raw : null;
  if (list === null) return { ok: false, errors: ['A resposta precisa ser um objeto {"ops": [...]}.'] };
  if (list.length === 0) return { ok: false, errors: ["A lista de operações está vazia."] };
  if (list.length > MAX_OPS) return { ok: false, errors: [`Operações demais (máximo de ${MAX_OPS}).`] };
  const errors: string[] = [];
  const ops: Op[] = [];
  list.forEach((item, i) => {
    const at = `Operação ${i + 1}`;
    if (!isObject(item) || typeof item.op !== "string" || !Object.hasOwn(FIELDS, item.op)) {
      errors.push(`${at}: "op" precisa ser um de ${Object.keys(FIELDS).join(", ")}.`);
      return;
    }
    const name = item.op as Op["op"];
    const extra = Object.keys(item).filter((k) => k !== "op" && !FIELDS[name].includes(k));
    if (extra.length) {
      errors.push(`${at} (${name}): campo desconhecido ${extra.map((k) => `"${k}"`).join(", ")}.`);
      return;
    }
    const bad = problem(name, item);
    if (bad) errors.push(`${at} (${name}): ${bad}`);
    else ops.push(item as unknown as Op);
  });
  return errors.length ? { ok: false, errors } : { ok: true, ops };
};

const isText = (v: unknown) => typeof v === "string" && v.trim() !== "" && v.length <= MAX_TEXT && !/[\r\n]/.test(v);
/** Posição de uma conexão na lista, a partir de 1. */
const isPosition = (v: unknown) => typeof v === "number" && Number.isInteger(v) && v >= 1 && v <= DSL_LIMITS.edges;
const isRef = (v: unknown) => typeof v === "string" && v !== "" && v.length <= 80;

/** O que há de errado nos campos de uma operação, ou `undefined`. Só a forma: o que existe no diagrama é conferido ao aplicar. */
const problem = (name: Op["op"], o: Record<string, unknown>): string | undefined => {
  const need = (key: string, ok: boolean) => (ok ? undefined : `"${key}" falta ou está errado.`);
  const maybe = (key: string, test: (v: unknown) => boolean, nullable = false) => {
    if (!(key in o) || o[key] === undefined) return undefined;
    if (o[key] === null) return nullable ? undefined : `"${key}" não pode ser nulo.`;
    return test(o[key]) ? undefined : `"${key}" está errado.`;
  };
  const role = (v: unknown) => typeof v === "string" && roleFrom(v) !== undefined;
  const icon = (v: unknown) => typeof v === "string" && iconFrom(v) !== undefined;
  const shape = (v: unknown) => typeof v === "string" && shapeFrom(v) !== undefined;
  const checks: (string | undefined)[] = [];
  switch (name) {
    case "add_node":
      checks.push(need("id", typeof o.id === "string" && NEW_ID.test(o.id)), maybe("label", isText), maybe("icon", icon), maybe("shape", shape), maybe("caption", isText), maybe("role", role), maybe("group", isRef, true));
      break;
    case "update_node":
      checks.push(need("id", isRef(o.id)), maybe("label", isText), maybe("icon", icon, true), maybe("shape", shape, true), maybe("caption", isText, true), maybe("role", role, true), maybe("group", isRef, true));
      if (Object.keys(o).length < 3) checks.push("não muda nada.");
      break;
    case "remove_node":
    case "remove_group":
      checks.push(need("id", isRef(o.id)));
      break;
    case "add_edge":
      checks.push(need("from", isRef(o.from)), need("to", isRef(o.to)), maybe("async", (v) => typeof v === "boolean"), maybe("label", isText), maybe("index", isPosition));
      break;
    case "update_edge":
      checks.push(need("from", isRef(o.from)), need("to", isRef(o.to)), maybe("async", (v) => typeof v === "boolean"), maybe("label", isText, true), maybe("index", isPosition));
      if (!("async" in o) && !("label" in o)) checks.push("não muda nada.");
      break;
    case "remove_edge":
      checks.push(need("from", isRef(o.from)), need("to", isRef(o.to)), maybe("index", isPosition));
      break;
    case "add_group":
      checks.push(need("id", typeof o.id === "string" && NEW_ID.test(o.id)), need("name", isText(o.name)), maybe("role", role), maybe("parent", isRef, true));
      break;
    case "update_group":
      checks.push(need("id", isRef(o.id)), maybe("name", isText), maybe("role", role, true), maybe("parent", isRef, true));
      if (Object.keys(o).length < 3) checks.push("não muda nada.");
      break;
  }
  return checks.find((c) => c !== undefined);
};

/** Raia (#439): na primeira versão, a edição por operações não vale nela. */
export const SWIMLANE_NO_OPS = "edit_scene ainda não vale para a raia: use update_scene ou apply_diff com o código.";

/** Tabela (#440): idem. */
export const TABLE_NO_OPS = "edit_scene ainda não vale para a tabela: use update_scene ou apply_diff com o código.";

/** Grade (#441): idem. */
export const GRID_NO_OPS = "edit_scene ainda não vale para a grade: use update_scene ou apply_diff com o código.";

const edgeName = (e: { from: string; to: string }) => `${e.from} → ${e.to}`;

/** Grupo a que `key` pertence, ele mesmo e os de cima: para impedir que um grupo caia dentro de si. */
const lineage = (groups: readonly DiagramGroup[], key: string | null): Set<string> => {
  const out = new Set<string>();
  for (let at = key; at !== null && !out.has(at); at = groups.find((g) => g.key === at)?.parent ?? null) out.add(at);
  return out;
};

const depthOf = (groups: readonly DiagramGroup[], key: string | null) => lineage(groups, key).size;

/**
 * Aplica as operações, na ordem, sobre uma cópia do diagrama. A primeira que não vale recusa tudo:
 * nada é aplicado pela metade. `ok: true` traz o diagrama novo e a prévia (o que entra, muda e sai).
 */
export const applyOps = (diagram: Diagram, ops: readonly Op[]): Applied => {
  if (diagram.kind === "swimlane") return { ok: false, errors: [SWIMLANE_NO_OPS] };
  if (diagram.kind === "table") return { ok: false, errors: [TABLE_NO_OPS] };
  if (diagram.kind === "grid") return { ok: false, errors: [GRID_NO_OPS] };
  const d = clone(diagram);
  const errors: string[] = [];
  const added: PreviewItem[] = [];
  const removed: PreviewItem[] = [];
  const touched = new Map<string, { item: PreviewItem; what: Set<string> }>();
  const node = (id: string) => d.nodes.find((n) => n.id === id);
  const group = (key: string) => d.groups.find((g) => g.key === key);
  let order = Math.max(-1, ...d.nodes.map((n) => n.order), ...d.groups.map((g) => g.order)) + 1;
  const created = new Set<string>();

  const change = (kind: PreviewItem["kind"], id: string, text: string, what: string) => {
    if (created.has(`${kind} ${id}`)) return;
    const found = touched.get(`${kind} ${id}`) ?? { item: { kind, id, text }, what: new Set<string>() };
    found.what.add(what);
    touched.set(`${kind} ${id}`, found);
  };

  const target = (at: string, key: string | null | undefined): string | null | undefined => {
    if (key === undefined || key === null) return key;
    if (!group(key)) {
      errors.push(`${at}: o grupo "${key}" não existe.`);
      return undefined;
    }
    return key;
  };

  ops.forEach((o, i) => {
    const at = `Operação ${i + 1} (${o.op})`;
    const before = errors.length;
    switch (o.op) {
      case "add_node": {
        if (node(o.id)) errors.push(`${at}: o nó "${o.id}" já existe.`);
        const parent = target(at, o.group ?? null);
        if (errors.length > before) break;
        const n: DiagramNode = { id: o.id, label: o.label ?? o.id, group: parent ?? null, order: order++ };
        if (o.icon) n.icon = iconFrom(o.icon);
        const form = o.shape === undefined ? undefined : shapeFrom(o.shape);
        if (form && form !== "box") n.shape = form;
        if (n.icon && n.shape) {
          errors.push(`${at}: o nó "${o.id}" tem forma ou ícone, não os dois.`);
          break;
        }
        if (o.caption) n.caption = o.caption.trim();
        if (o.role) n.role = roleFrom(o.role);
        d.nodes.push(n);
        created.add(`node ${n.id}`);
        added.push({ kind: "node", id: n.id, text: n.label });
        break;
      }
      case "update_node": {
        const n = node(o.id);
        if (!n) {
          errors.push(`${at}: o nó "${o.id}" não existe.`);
          break;
        }
        const parent = "group" in o ? target(at, o.group) : n.group;
        if (errors.length > before) break;
        if (o.label !== undefined && o.label !== n.label) {
          change("node", n.id, n.label, `rótulo: "${n.label}" → "${o.label}"`);
          n.label = o.label;
        }
        if ("icon" in o && o.icon !== undefined) {
          const icon = o.icon === null ? undefined : iconFrom(o.icon);
          if (icon !== n.icon) change("node", n.id, n.label, icon ? `ícone: ${icon}` : "sem ícone");
          if (icon) n.icon = icon;
          else delete n.icon;
        }
        if ("shape" in o && o.shape !== undefined) {
          const found = o.shape === null ? undefined : shapeFrom(o.shape);
          const form = found === "box" ? undefined : found;
          if (form !== n.shape) change("node", n.id, n.label, form ? `forma: ${form === "decision" ? "decisão (losango)" : "terminal (elipse)"}` : "forma: caixa");
          if (form) n.shape = form;
          else delete n.shape;
        }
        if (n.icon && n.shape) {
          errors.push(`${at}: o nó "${o.id}" tem forma ou ícone, não os dois: tire um com null.`);
          break;
        }
        if ("caption" in o && o.caption !== undefined) {
          const caption = o.caption === null ? undefined : o.caption.trim();
          if (caption !== n.caption) change("node", n.id, n.label, caption ? `legenda: "${caption}"` : "sem legenda");
          if (caption) n.caption = caption;
          else delete n.caption;
        }
        if ("role" in o && o.role !== undefined) {
          const role = o.role === null ? undefined : roleFrom(o.role);
          if (role !== n.role) change("node", n.id, n.label, role ? `papel: ${role}` : "sem papel próprio");
          if (role) n.role = role;
          else delete n.role;
        }
        if (parent !== undefined && parent !== n.group) {
          change("node", n.id, n.label, parent === null ? "sai do grupo" : `vai para o grupo "${group(parent)!.name}"`);
          n.group = parent;
        }
        break;
      }
      case "remove_node": {
        const n = node(o.id);
        if (!n) {
          errors.push(`${at}: o nó "${o.id}" não existe.`);
          break;
        }
        d.nodes = d.nodes.filter((x) => x !== n);
        removed.push({ kind: "node", id: n.id, text: n.label });
        // As ligações do nó saem com ele; a prévia as mostra.
        for (const e of d.edges.filter((x) => x.from === n.id || x.to === n.id)) removed.push({ kind: "edge", id: edgeName(e), text: edgeName(e) });
        d.edges = d.edges.filter((x) => x.from !== n.id && x.to !== n.id);
        break;
      }
      case "add_edge": {
        for (const end of [o.from, o.to]) if (!node(end)) errors.push(`${at}: o nó "${end}" não existe.`);
        if (errors.length > before) break;
        const e: DiagramEdge = { from: o.from, to: o.to, async: o.async === true };
        if (o.label) e.label = o.label.trim();
        // Sem posição, a conexão entra no fim; com ela, ocupa o lugar e empurra as seguintes (na sequência, é a ordem das mensagens).
        if (o.index !== undefined && o.index > d.edges.length + 1) {
          errors.push(`${at}: "index" ${o.index} passa do fim: há ${d.edges.length} ligações, e a nova pode ir até a posição ${d.edges.length + 1}.`);
          break;
        }
        d.edges.splice(o.index === undefined ? d.edges.length : o.index - 1, 0, e);
        added.push({ kind: "edge", id: edgeName(e), text: `${node(e.from)!.label} → ${node(e.to)!.label}` });
        break;
      }
      case "update_edge":
      case "remove_edge": {
        // Com "index" a operação diz qual: a posição, a partir de 1, na lista de ligações (na sequência, a ordem das mensagens).
        const at1 = o.index === undefined ? undefined : d.edges[o.index - 1];
        if (o.index !== undefined && !(at1 && at1.from === o.from && at1.to === o.to)) {
          errors.push(`${at}: a posição ${o.index} ${at1 ? `é a ligação de "${at1.from}" para "${at1.to}"` : `não existe (há ${d.edges.length} ligações)`}, e não a de "${o.from}" para "${o.to}".`);
          break;
        }
        const found = at1 ? [at1] : d.edges.filter((e) => e.from === o.from && e.to === o.to);
        if (found.length === 0) {
          errors.push(`${at}: não há ligação de "${o.from}" para "${o.to}".`);
          break;
        }
        if (found.length > 1) {
          errors.push(`${at}: há ${found.length} ligações de "${o.from}" para "${o.to}"; diga qual com "index" (a posição, a partir de 1).`);
          break;
        }
        const e = found[0];
        const text = `${node(e.from)?.label ?? e.from} → ${node(e.to)?.label ?? e.to}`;
        if (o.op === "remove_edge") {
          d.edges = d.edges.filter((x) => x !== e);
          removed.push({ kind: "edge", id: edgeName(e), text });
          break;
        }
        if (o.async !== undefined && o.async !== e.async) {
          change("edge", edgeName(e), text, o.async ? "passa a tracejada (assíncrona)" : "passa a contínua");
          e.async = o.async;
        }
        if ("label" in o && o.label !== undefined) {
          const label = o.label === null ? undefined : o.label.trim();
          if (label !== e.label) change("edge", edgeName(e), text, label ? `rótulo: "${label}"` : "sem rótulo");
          if (label) e.label = label;
          else delete e.label;
        }
        break;
      }
      case "add_group": {
        if (d.kind === "sequence") {
          errors.push(`${at}: a sequência não tem grupos.`);
          break;
        }
        if (group(o.id)) errors.push(`${at}: o grupo "${o.id}" já existe.`);
        const parent = target(at, o.parent ?? null);
        if (errors.length > before) break;
        if (depthOf(d.groups, parent ?? null) >= DSL_LIMITS.depth) {
          errors.push(`${at}: grupos aninhados demais (máximo de ${DSL_LIMITS.depth}).`);
          break;
        }
        const g: DiagramGroup = { key: o.id, name: o.name.trim(), parent: parent ?? null, order: order++ };
        if (o.role) g.role = roleFrom(o.role);
        d.groups.push(g);
        created.add(`group ${g.key}`);
        added.push({ kind: "group", id: g.key, text: g.name });
        break;
      }
      case "update_group": {
        const g = group(o.id);
        if (!g) {
          errors.push(`${at}: o grupo "${o.id}" não existe.`);
          break;
        }
        const parent = "parent" in o ? target(at, o.parent) : g.parent;
        if (errors.length > before) break;
        if (parent !== undefined && parent !== null && lineage(d.groups, parent).has(g.key)) {
          errors.push(`${at}: o grupo "${g.key}" não pode ficar dentro de si mesmo.`);
          break;
        }
        if (o.name !== undefined && o.name.trim() !== g.name) {
          change("group", g.key, g.name, `nome: "${g.name}" → "${o.name.trim()}"`);
          g.name = o.name.trim();
        }
        if ("role" in o && o.role !== undefined) {
          const role = o.role === null ? undefined : roleFrom(o.role);
          if (role !== g.role) change("group", g.key, g.name, role ? `papel: ${role}` : "sem papel próprio");
          if (role) g.role = role;
          else delete g.role;
        }
        if (parent !== undefined && parent !== g.parent) {
          change("group", g.key, g.name, parent === null ? "sai do grupo" : `vai para o grupo "${group(parent)!.name}"`);
          g.parent = parent;
        }
        break;
      }
      case "remove_group": {
        const g = group(o.id);
        if (!g) {
          errors.push(`${at}: o grupo "${o.id}" não existe.`);
          break;
        }
        // O grupo sai; o que havia dentro sobe um nível, em vez de sumir.
        for (const n of d.nodes.filter((x) => x.group === g.key)) {
          n.group = g.parent;
          change("node", n.id, n.label, g.parent === null ? "sai do grupo" : `vai para o grupo "${group(g.parent)!.name}"`);
        }
        for (const x of d.groups.filter((y) => y.parent === g.key)) x.parent = g.parent;
        d.groups = d.groups.filter((x) => x !== g);
        removed.push({ kind: "group", id: g.key, text: g.name });
        break;
      }
    }
  });

  if (d.nodes.length > DSL_LIMITS.nodes) errors.push(`Nós demais (máximo de ${DSL_LIMITS.nodes}).`);
  if (d.edges.length > DSL_LIMITS.edges) errors.push(`Conexões demais (máximo de ${DSL_LIMITS.edges}).`);
  if (errors.length) return { ok: false, errors };

  // O que entrou e saiu na mesma lista de operações não aparece na prévia.
  const gone = new Set(removed.map((r) => `${r.kind} ${r.id}`));
  const kept = (items: PreviewItem[], other: PreviewItem[]) => items.filter((a) => !other.some((b) => a.kind === b.kind && a.id === b.id));
  const preview: Preview = {
    added: added.filter((a) => !gone.has(`${a.kind} ${a.id}`)),
    removed: kept(removed, added),
    changed: [...touched.values()]
      .filter(({ item }) => !gone.has(`${item.kind} ${item.id}`))
      .map(({ item, what }) => ({ ...item, what: [...what] })),
  };
  // Nota e destaque de um nó ou grupo que saiu saem com ele.
  if (d.notes) d.notes = d.notes.filter((n) => (n.node === undefined || node(n.node)) && (n.group === undefined || group(n.group)));
  if (d.highlights) {
    for (const h of d.highlights) [h.nodes, h.groups] = [h.nodes.filter((id) => node(id)), h.groups.filter((k) => group(k))];
    d.highlights = d.highlights.filter((h) => h.nodes.length || h.groups.length);
  }
  return { ok: true, diagram: d, preview };
};
