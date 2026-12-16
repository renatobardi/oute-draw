// Mapa vivo (issue #26): o que o painel lê do desenho e dos comentários do coletor
// (docs/mapa-vivo.md). Sem imports de runtime além da linguagem: os testes rodam isto no Node.
import { decompile, metaOf, type SceneElement } from "../dsl/decompile.ts";

export interface MapItem {
  label: string;
  elementId: string;
}

export interface MapGroup {
  key: string;
  name: string;
  elementId: string;
  groups: MapGroup[];
  items: MapItem[];
}

const LXC = /^LXC\s/i;

/** O mapa do desenho, a partir do grupo do host. `null`: nenhum grupo com um `LXC …` dentro. */
export const readMap = (elements: readonly SceneElement[]): MapGroup | null => {
  // O editor chama isto ao desenhar a tela, e os metadados podem vir de um convidado ou de um
  // arquivo: o que não dá para ler não é mapa vivo, e o desenho continua abrindo.
  try {
    return mapOf(elements);
  } catch {
    return null;
  }
};

const mapOf = (elements: readonly SceneElement[]): MapGroup | null => {
  const found = decompile(elements);
  if (!found) return null;
  const { groups, nodes } = found.diagram;
  const host = groups.find((g) => g.parent === null && groups.some((c) => c.parent === g.key && LXC.test(c.name)));
  if (!host) return null;

  const boxes = new Map<string, string>();
  const tiles = new Map<string, string>();
  for (const el of elements) {
    if (el.isDeleted) continue;
    const m = metaOf(el);
    if (m?.k === "group" && !boxes.has(m.gid)) boxes.set(m.gid, el.id);
    if (m?.k === "node" && !tiles.has(m.id)) tiles.set(m.id, el.id);
  }
  // `seen` corta um ciclo de pais, que só um arquivo de fora traria.
  const seen = new Set<string>();
  const build = (g: (typeof groups)[number]): MapGroup => {
    seen.add(g.key);
    return {
      key: g.key,
      name: g.name,
      elementId: boxes.get(g.key)!,
      groups: groups.filter((c) => c.parent === g.key && !seen.has(c.key)).sort((a, b) => a.order - b.order).map(build),
      items: nodes
        .filter((n) => n.group === g.key)
        .sort((a, b) => a.order - b.order)
        .map((n) => ({ label: n.label, elementId: tiles.get(n.id) ?? "" })),
    };
  };
  return build(host);
};

/** O caminho do host até o grupo `key`. Sem ele no mapa (saiu numa coleta), só o host. */
export const drillTo = (root: MapGroup, key: string | null): MapGroup[] => {
  const walk = (g: MapGroup): MapGroup[] | null => {
    if (g.key === key) return [g];
    for (const child of g.groups) {
      const rest = walk(child);
      if (rest) return [g, ...rest];
    }
    return null;
  };
  return walk(root) ?? [root];
};

// Os tipos de `Mudanca` em `internal/inventario/estado.go`.
const KINDS = [
  "lxc criado", "lxc removido", "lxc estado", "lxc recriado",
  "container criado", "container removido", "container estado", "container portas",
  "vhost criado", "vhost removido", "vhost presença", "vhost LXC",
] as const;

export interface Change {
  kind: (typeof KINDS)[number];
  target: string;
  before: string;
  after: string;
}

export interface HistoryEntry {
  id: string;
  at: Date;
  author: string;
  changes: Change[];
  /** Mudanças que não couberam no comentário. */
  omitted: number;
}

interface CommentLike {
  id: string;
  threadId?: string | null;
  authorId?: string | null;
  authorName: string;
  body: string;
}

const HEAD = /^Mudanças desde a coleta anterior \((\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}) UTC\):$/;
const MORE = /^- … e mais (\d+)$/;

const value = (s: string) => (s === "—" ? "" : s);

const readChange = (line: string): Change | null => {
  const kind = KINDS.find((k) => line.startsWith(`- ${k}: `));
  if (!kind) return null;
  const rest = line.slice(kind.length + 4);
  const open = rest.indexOf(" (");
  const arrow = rest.indexOf(" → ", open);
  if (open < 0 || arrow < 0 || !rest.endsWith(")")) return { kind, target: rest, before: "", after: "" };
  return { kind, target: rest.slice(0, open), before: value(rest.slice(open + 2, arrow)), after: value(rest.slice(arrow + 3, -1)) };
};

/** As coletas com mudança, da mais nova para a mais antiga, lidas dos comentários do coletor. */
export const historyOf = (comments: readonly CommentLike[]): HistoryEntry[] => {
  const out: HistoryEntry[] = [];
  for (const c of comments) {
    // Sem `authorId` é convidado de link, sem login e com o nome que escolher: não é o coletor.
    if (c.threadId || !c.authorId) continue;
    const [first, ...lines] = c.body.split("\n");
    const head = HEAD.exec(first);
    if (!head) continue;
    const at = new Date(`${head[1]}T${head[2]}:00Z`);
    if (Number.isNaN(at.getTime())) continue;
    const changes = lines.map(readChange).filter((x): x is Change => x !== null);
    if (!changes.length) continue;
    const more = MORE.exec(lines.at(-1) ?? "");
    out.push({ id: c.id, at, author: c.authorName, changes, omitted: more ? Number(more[1]) : 0 });
  }
  // O cabeçalho só tem o minuto, e a lista vem na ordem de criação: invertida, o empate fica certo.
  return out.reverse().sort((a, b) => b.at.getTime() - a.at.getTime());
};
