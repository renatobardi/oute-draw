// Diagrama → código, na forma canônica. É o que o painel mostra quando o desenho mudou.

import type { Diagram, DiagramNode } from "./model.ts";
import { KEYWORDS, STYLE_KEYS, fold, iconWord, roleWord, shapeWord, styleWord } from "./vocab.ts";

/** As palavras que, sozinhas na primeira linha, ligam um modo. */
const MODES: string[] = [KEYWORDS.pt.sequence, KEYWORDS.en.sequence, KEYWORDS.pt.swimlane, KEYWORDS.en.swimlane];

const quote = (s: string) => `"${s.replace(/\s+/g, " ").replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;

/** Rótulo de conexão sem aspas quando a leitura de volta não muda nada. */
const edgeLabel = (s: string) => {
  const flat = s.replace(/\s+/g, " ").trim();
  return flat.startsWith('"') || flat.includes(" //") ? quote(flat) : flat;
};

export const printDsl = (d: Diagram): string => {
  const words = KEYWORDS[d.lang];
  const blocks: string[] = [];
  if (d.kind) blocks.push(words[d.kind]);

  const styles = STYLE_KEYS.flatMap((k) => {
    const v = d.style[k.key];
    return v ? [`${k[d.lang]}: ${styleWord(k, v, d.lang)}`] : [];
  });
  if (styles.length) blocks.push(`${words.style} ${styles.join(", ")}`);
  if (d.title) blocks.push(`${words.title}: ${edgeLabel(d.title)}`);

  const node = (n: DiagramNode) => {
    const attrs = [
      ...(n.icon ? [`${words.icon}: ${iconWord(n.icon, d.lang)}`] : []),
      ...(n.shape ? [`${words.shape}: ${shapeWord(n.shape, d.lang)}`] : []),
      ...(n.caption ? [`${words.caption}: ${quote(n.caption)}`] : []),
      ...(n.role ? [`${words.role}: ${roleWord(n.role, d.lang)}`] : []),
    ];
    // Um nó chamado `sequencia` ou `raia` e mais nada, sozinho na linha, seria lido como o modo (#382, #439): o rótulo escrito evita.
    const bare = n.label === n.id && !attrs.length && MODES.includes(fold(n.id));
    const label = n.label === n.id && !bare ? "" : ` ${quote(n.label)}`;
    return `${n.id}${label}${attrs.length ? ` [${attrs.join(", ")}]` : ""}`;
  };

  const inside = (parent: string | null, indent: string): { order: number; lines: string[]; group: boolean }[] =>
    [
      ...d.nodes.filter((n) => n.group === parent).map((n) => ({ order: n.order, group: false, lines: [indent + node(n)] })),
      ...d.groups
        .filter((g) => g.parent === parent)
        .map((g) => ({
          order: g.order,
          group: true,
          lines: [
            `${indent}${words.group} ${quote(g.name)}${g.role ? ` ${words.role}: ${roleWord(g.role, d.lang)}` : ""} {`,
            ...inside(g.key, `${indent}  `).flatMap((i) => i.lines),
            `${indent}}`,
          ],
        })),
    ].sort((a, b) => a.order - b.order);

  // Nós soltos seguidos ficam juntos; cada grupo é um bloco.
  let loose: string[] = [];
  const flush = () => {
    if (loose.length) blocks.push(loose.join("\n"));
    loose = [];
  };
  for (const item of inside(null, "")) {
    if (!item.group) loose.push(...item.lines);
    else {
      flush();
      blocks.push(item.lines.join("\n"));
    }
  }
  flush();

  if (d.edges.length) {
    blocks.push(d.edges.map((e) => `${e.from} ${e.async ? "-->" : ">"} ${e.to}${e.label ? ` : ${edgeLabel(e.label)}` : ""}`).join("\n"));
  }
  const groupName = (key: string) => quote(d.groups.find((g) => g.key === key)?.name ?? "");
  const extras = [
    ...(d.highlights ?? []).map((h) => {
      const refs = [...h.nodes, ...h.groups.map(groupName)].join(", ");
      // Um grupo sozinho e sem rótulo leva os dois-pontos: sem eles, a linha é a de um nó chamado "destaque".
      const bare = !h.nodes.length && h.groups.length === 1 ? ":" : "";
      return `${words.highlight} ${refs}${h.label ? `: ${edgeLabel(h.label)}` : bare}`;
    }),
    ...(d.notes ?? []).map((n) => `${words.note}${n.node !== undefined ? ` ${n.node}` : n.group !== undefined ? ` ${groupName(n.group)}` : ""}: ${edgeLabel(n.text)}`),
  ];
  if (extras.length) blocks.push(extras.join("\n"));
  return blocks.join("\n\n") + (blocks.length ? "\n" : "");
};
